-- PostgreSQL migration starting point for replacing the classroom JSON store.
-- This schema is not automatically applied by the demo application.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  type text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  email text NOT NULL UNIQUE, password_hash text,
  google_sub text UNIQUE, token_version integer NOT NULL DEFAULT 0,
  role text NOT NULL CHECK (role IN ('user','staff','admin')),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE password_resets (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id), expires_at timestamptz NOT NULL, consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE oauth_exchanges (
  code_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  flow text NOT NULL CHECK (flow IN ('signin','link')), google_sub text NOT NULL,
  expires_at timestamptz NOT NULL, consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('staff','manager')),
  PRIMARY KEY(user_id, organization_id)
);
CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id),
  item text NOT NULL, category text NOT NULL, brand text, color text,
  private_identifier_hash text, description text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reference text NOT NULL UNIQUE,
  type text NOT NULL CHECK (type IN ('lost','found')), owner_id uuid NOT NULL REFERENCES users(id),
  organization_id uuid REFERENCES organizations(id), asset_id uuid REFERENCES assets(id),
  item text NOT NULL, category text NOT NULL, color text, description text NOT NULL,
  location text NOT NULL, occurred_at timestamptz NOT NULL, custody text,
  status text NOT NULL DEFAULT 'Submitted', created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_type_status_idx ON reports(type,status);
CREATE INDEX reports_org_status_idx ON reports(organization_id,status);
CREATE INDEX reports_owner_created_idx ON reports(owner_id,created_at DESC);
CREATE TABLE report_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), report_id uuid NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  storage_key text NOT NULL, is_private boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE match_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lost_report_id uuid NOT NULL REFERENCES reports(id),
  found_report_id uuid NOT NULL REFERENCES reports(id), score smallint NOT NULL CHECK(score BETWEEN 0 AND 100),
  explanation jsonb NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'Suggested',
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(lost_report_id,found_report_id)
);
CREATE TABLE ownership_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), match_id uuid NOT NULL REFERENCES match_candidates(id),
  user_id uuid NOT NULL REFERENCES users(id), private_note text,
  status text NOT NULL DEFAULT 'Pending human review', reviewer_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz
);
CREATE TABLE custody_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), report_id uuid NOT NULL REFERENCES reports(id),
  authority text NOT NULL, contact text, receipt_reference text, notes text,
  staff_id uuid NOT NULL REFERENCES users(id), deposited_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
  title text NOT NULL, body text NOT NULL, read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid REFERENCES users(id),
  action text NOT NULL, record_type text NOT NULL, record_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
