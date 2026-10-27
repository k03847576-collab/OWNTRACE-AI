-- OWN_TRACE AI PostgreSQL/Supabase preparation migration.
-- REVIEW ONLY: this repository does not apply migrations automatically.
-- Run only as a dedicated migration owner in a disposable local or staging DB.

BEGIN;

CREATE SCHEMA IF NOT EXISTS owntrace;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA owntrace;

CREATE TABLE IF NOT EXISTS owntrace.schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now(),
  checksum text NOT NULL
);

-- Runtime access is granted to this non-owner role only. A deployment operator
-- must provision a login/connection role that is a member of it; do not run the
-- Express service as the migration owner.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_runtime') THEN
    CREATE ROLE owntrace_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS owntrace.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  type text NOT NULL CHECK (char_length(type) BETWEEN 2 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS owntrace.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  email text NOT NULL,
  password_hash text,
  google_sub text UNIQUE,
  token_version integer NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  role text NOT NULL CHECK (role IN ('user', 'staff', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false,
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON owntrace.users (lower(email));

CREATE TABLE IF NOT EXISTS owntrace.memberships (
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES owntrace.organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('staff', 'manager')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, organization_id)
);

CREATE TABLE IF NOT EXISTS owntrace.assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  owner_id uuid NOT NULL REFERENCES owntrace.users(id),
  item text NOT NULL CHECK (char_length(item) BETWEEN 2 AND 120),
  category text NOT NULL CHECK (char_length(category) BETWEEN 2 AND 40),
  brand text,
  color text,
  description text,
  private_identifier_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS assets_owner_created_idx ON owntrace.assets (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owntrace.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  reference text NOT NULL UNIQUE,
  type text NOT NULL CHECK (type IN ('lost', 'found')),
  owner_id uuid NOT NULL REFERENCES owntrace.users(id),
  organization_id uuid REFERENCES owntrace.organizations(id),
  asset_id uuid REFERENCES owntrace.assets(id),
  item text NOT NULL CHECK (char_length(item) BETWEEN 2 AND 120),
  category text NOT NULL CHECK (char_length(category) BETWEEN 2 AND 40),
  color text,
  description text NOT NULL CHECK (char_length(description) BETWEEN 8 AND 1500),
  location text NOT NULL CHECK (char_length(location) BETWEEN 2 AND 180),
  report_date date NOT NULL,
  custody text,
  status text NOT NULL DEFAULT 'Submitted' CHECK (status IN (
    'Submitted', 'Under Review', 'Potential Match', 'Verification Required',
    'Approved for Collection', 'Recovered', 'Rejected', 'Closed', 'Disputed'
  )),
  is_demo boolean NOT NULL DEFAULT false,
  private_identifier_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  timestamps_inferred boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS reports_type_status_idx ON owntrace.reports (type, status);
CREATE INDEX IF NOT EXISTS reports_org_status_idx ON owntrace.reports (organization_id, status);
CREATE INDEX IF NOT EXISTS reports_owner_created_idx ON owntrace.reports (owner_id, created_at DESC);

CREATE OR REPLACE FUNCTION owntrace.assert_report_asset_owner()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE asset_owner uuid;
BEGIN
  IF NEW.asset_id IS NULL THEN RETURN NEW; END IF;
  SELECT owner_id INTO asset_owner FROM owntrace.assets WHERE id = NEW.asset_id;
  IF asset_owner IS NULL OR asset_owner <> NEW.owner_id THEN
    RAISE EXCEPTION 'report asset must belong to the report owner';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER reports_asset_owner_guard
BEFORE INSERT OR UPDATE OF asset_id, owner_id ON owntrace.reports
FOR EACH ROW EXECUTE FUNCTION owntrace.assert_report_asset_owner();

CREATE TABLE IF NOT EXISTS owntrace.report_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  report_id uuid NOT NULL REFERENCES owntrace.reports(id) ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  is_private boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_images_report_idx ON owntrace.report_images (report_id);

CREATE TABLE IF NOT EXISTS owntrace.image_disclosure_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_image_id uuid NOT NULL REFERENCES owntrace.report_images(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  granted_by uuid NOT NULL REFERENCES owntrace.users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  reason text,
  CHECK (expires_at > granted_at)
);
CREATE INDEX IF NOT EXISTS image_grants_lookup_idx ON owntrace.image_disclosure_grants (report_image_id, user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS owntrace.match_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  lost_report_id uuid NOT NULL REFERENCES owntrace.reports(id) ON DELETE CASCADE,
  found_report_id uuid NOT NULL REFERENCES owntrace.reports(id) ON DELETE CASCADE,
  score smallint NOT NULL CHECK (score BETWEEN 0 AND 100),
  explanation jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'Suggested' CHECK (status IN ('Suggested', 'Dismissed', 'Reviewed', 'Claimed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (lost_report_id <> found_report_id),
  UNIQUE (lost_report_id, found_report_id)
);

CREATE TABLE IF NOT EXISTS owntrace.claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  match_id uuid REFERENCES owntrace.match_candidates(id) ON DELETE SET NULL,
  lost_report_id uuid NOT NULL REFERENCES owntrace.reports(id),
  found_report_id uuid NOT NULL REFERENCES owntrace.reports(id),
  user_id uuid NOT NULL REFERENCES owntrace.users(id),
  private_note text,
  status text NOT NULL DEFAULT 'Pending human review' CHECK (status IN (
    'Pending human review', 'Additional Evidence Requested', 'Approved for Collection', 'Rejected', 'Disputed'
  )),
  reviewer_id uuid REFERENCES owntrace.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  reviewed_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false,
  CHECK (lost_report_id <> found_report_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_claim_once_idx ON owntrace.claims (user_id, lost_report_id, found_report_id)
WHERE status IN ('Pending human review', 'Additional Evidence Requested');

CREATE OR REPLACE FUNCTION owntrace.enforce_claim_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF OLD.status = NEW.status THEN RETURN NEW; END IF;
  IF OLD.status = 'Pending human review' AND NEW.status IN ('Additional Evidence Requested', 'Approved for Collection', 'Rejected', 'Disputed') THEN RETURN NEW; END IF;
  IF OLD.status = 'Additional Evidence Requested' AND NEW.status IN ('Approved for Collection', 'Rejected', 'Disputed') THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'invalid ownership claim state transition from % to %', OLD.status, NEW.status;
END $$;
CREATE OR REPLACE TRIGGER claims_transition_guard
BEFORE UPDATE OF status ON owntrace.claims
FOR EACH ROW EXECUTE FUNCTION owntrace.enforce_claim_transition();

CREATE TABLE IF NOT EXISTS owntrace.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON owntrace.notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owntrace.handover_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  report_id uuid NOT NULL REFERENCES owntrace.reports(id),
  authority text NOT NULL,
  contact text,
  receipt_reference text,
  notes text,
  staff_id uuid NOT NULL REFERENCES owntrace.users(id),
  deposited_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS owntrace.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id text UNIQUE,
  actor_id uuid REFERENCES owntrace.users(id),
  action text NOT NULL,
  record_type text NOT NULL,
  record_legacy_id text,
  report_id uuid REFERENCES owntrace.reports(id),
  claim_id uuid REFERENCES owntrace.claims(id),
  organization_id uuid REFERENCES owntrace.organizations(id),
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_created_at timestamptz,
  timestamps_inferred boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS audit_logs_org_created_idx ON owntrace.audit_logs (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_report_created_idx ON owntrace.audit_logs (report_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owntrace.password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  created_by uuid REFERENCES owntrace.users(id),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS owntrace.oauth_exchanges (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  flow text NOT NULL CHECK (flow IN ('signin', 'link')),
  google_sub text NOT NULL,
  return_to text NOT NULL DEFAULT '/dashboard',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS owntrace.import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name text NOT NULL,
  source_checksum text NOT NULL,
  target_environment text NOT NULL CHECK (target_environment IN ('local', 'staging')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  status text NOT NULL CHECK (status IN ('planned', 'running', 'completed', 'failed')),
  include_demo boolean NOT NULL DEFAULT false,
  summary jsonb NOT NULL DEFAULT '{}',
  UNIQUE (source_checksum, target_environment)
);

CREATE TABLE IF NOT EXISTS owntrace.legacy_id_map (
  source_collection text NOT NULL,
  legacy_id text NOT NULL,
  target_table text NOT NULL,
  target_id uuid NOT NULL,
  import_run_id uuid NOT NULL REFERENCES owntrace.import_runs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_collection, legacy_id),
  UNIQUE (target_table, target_id)
);

CREATE TABLE IF NOT EXISTS owntrace.import_row_results (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_run_id uuid NOT NULL REFERENCES owntrace.import_runs(id) ON DELETE CASCADE,
  source_collection text NOT NULL,
  legacy_id text,
  status text NOT NULL CHECK (status IN ('planned', 'imported', 'skipped', 'failed')),
  error_code text,
  timestamps_inferred boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA owntrace TO owntrace_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA owntrace TO owntrace_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA owntrace TO owntrace_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA owntrace GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO owntrace_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA owntrace GRANT USAGE, SELECT ON SEQUENCES TO owntrace_runtime;

INSERT INTO owntrace.schema_migrations (version, checksum)
VALUES ('0001_owntrace_core', 'review-before-apply')
ON CONFLICT (version) DO NOTHING;

COMMIT;
