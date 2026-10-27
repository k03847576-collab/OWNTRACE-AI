-- DRAFT ONLY — NOT APPROVED FOR EXECUTION.
--
-- Proposed follow-up to database/supabase/0001_staging_core_read_api.sql.
-- This file is source-only. It must not be run until its SQL, checksum,
-- Supabase role model, private Storage design, repository implementation, and
-- staging test plan have each received separate approval.
--
-- Scope:
--   * preserve JSON external IDs as text; never cast them to UUID;
--   * add user-owned assets and the confirmed report.assetId relationship;
--   * add private media metadata only -- never buckets, objects, uploads, or
--     public URLs;
--   * make narrowly-scoped server-only functions available to the restricted
--     runtime role, without granting it direct table DML.
--
-- Deliberately out of scope: JSON import execution, Storage provisioning,
-- object upload/copy, messages, claims, match confirmations, notifications,
-- private ownership evidence, and enabling PostgreSQL application mode.

BEGIN;

-- A migration run is serialized before inspecting or changing any object.
-- This does not lock application rows and is released automatically on
-- COMMIT or ROLLBACK.
SELECT pg_catalog.pg_advisory_xact_lock(
  pg_catalog.hashtextextended('owntrace:staging:0002:identity-assets-media', 0)
);

DO $$
DECLARE
  function_owner pg_catalog.pg_roles%ROWTYPE;
  runtime_role pg_catalog.pg_roles%ROWTYPE;
BEGIN
  IF to_regnamespace('owntrace') IS NULL
     OR to_regclass('owntrace.schema_migrations') IS NULL THEN
    RAISE EXCEPTION 'OWN_TRACE staging bootstrap is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM owntrace.schema_migrations
    WHERE version = 'supabase-staging-0001-core-read-api'
  ) THEN
    RAISE EXCEPTION 'required staging bootstrap marker is missing';
  END IF;

  IF EXISTS (SELECT 1 FROM owntrace.schema_migrations WHERE version = 'supabase-staging-0002-identity-assets-report-media') THEN
    RAISE EXCEPTION 'staging follow-up 0002 is already recorded; stop and review';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace AS namespace_row
    JOIN pg_catalog.pg_roles AS owner_role ON owner_role.oid = namespace_row.nspowner
    WHERE namespace_row.nspname = 'owntrace'
      AND owner_role.rolname = 'owntrace_function_owner'
  ) THEN
    RAISE EXCEPTION 'owntrace schema is not owned by owntrace_function_owner';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('assets'), ('media_objects'), ('asset_images'), ('report_images'),
      ('image_disclosure_grants'), ('import_runs'), ('legacy_id_map'), ('import_row_results')
    ) AS proposed_object(name)
    WHERE to_regclass(pg_catalog.format('owntrace.%I', proposed_object.name)) IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'a proposed 0002 object already exists; stop and review';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns AS column_row
    WHERE column_row.table_schema = 'owntrace'
      AND (
        (column_row.table_name IN ('organizations', 'users', 'reports') AND column_row.column_name = 'legacy_id')
        OR (column_row.table_name = 'reports' AND column_row.column_name IN ('asset_id', 'private_identifier_hash'))
      )
  ) THEN
    RAISE EXCEPTION 'a proposed 0002 column already exists; stop and review';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS index_row
    JOIN pg_catalog.pg_namespace AS namespace_row ON namespace_row.oid = index_row.relnamespace
    WHERE namespace_row.nspname = 'owntrace'
      AND index_row.relkind = 'i'
      AND index_row.relname IN (
        'organizations_legacy_id_unique', 'users_legacy_id_unique',
        'reports_legacy_id_unique', 'assets_owner_created_idx',
        'reports_asset_idx', 'report_images_report_order_idx',
        'image_grants_lookup_idx'
      )
  ) THEN
    RAISE EXCEPTION 'a proposed 0002 index already exists; stop and review';
  END IF;

  IF to_regprocedure('owntrace.staging_list_assets()') IS NOT NULL
     OR to_regprocedure('owntrace.staging_create_asset(text,text,text,text,text,text,text)') IS NOT NULL
     OR to_regprocedure('owntrace.staging_get_asset_image_for_proxy(text)') IS NOT NULL
     OR to_regprocedure('owntrace.staging_get_report_image_for_proxy(uuid)') IS NOT NULL
     OR to_regprocedure('owntrace.assert_report_asset_owner()') IS NOT NULL
     OR to_regprocedure('owntrace.prevent_asset_owner_change()') IS NOT NULL
     OR to_regprocedure('owntrace.reject_legacy_id_map_update()') IS NOT NULL
     OR to_regprocedure('owntrace.reject_import_run_identity_update()') IS NOT NULL THEN
    RAISE EXCEPTION 'a proposed 0002 function already exists; stop and review';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS trigger_row
    JOIN pg_catalog.pg_class AS relation_row ON relation_row.oid = trigger_row.tgrelid
    JOIN pg_catalog.pg_namespace AS namespace_row ON namespace_row.oid = relation_row.relnamespace
    WHERE namespace_row.nspname = 'owntrace'
      AND NOT trigger_row.tgisinternal
      AND trigger_row.tgname IN (
        'reports_asset_owner_guard', 'assets_owner_transfer_guard',
        'legacy_id_map_immutable_guard', 'import_runs_identity_immutable_guard'
      )
  ) THEN
    RAISE EXCEPTION 'a proposed 0002 trigger already exists; stop and review';
  END IF;

  IF to_regprocedure('owntrace.staging_context_user_id()') IS NULL
     OR to_regprocedure('owntrace.staging_runtime_login_is_allowed()') IS NULL
     OR to_regprocedure('owntrace.staging_user_by_database_id(uuid)') IS NULL
     OR to_regprocedure('owntrace.staging_session_user(text,integer)') IS NULL
     OR to_regprocedure('owntrace.staging_user_by_email(text)') IS NULL
     OR to_regprocedure('owntrace.staging_list_reports(text)') IS NULL
     OR to_regprocedure('owntrace.staging_get_report(text)') IS NULL THEN
    RAISE EXCEPTION 'required staging bootstrap function is missing';
  END IF;

  SELECT * INTO function_owner FROM pg_catalog.pg_roles WHERE rolname = 'owntrace_function_owner';
  SELECT * INTO runtime_role FROM pg_catalog.pg_roles WHERE rolname = 'owntrace_runtime';
  IF function_owner.oid IS NULL OR runtime_role.oid IS NULL THEN
    RAISE EXCEPTION 'required OWN_TRACE capability role is missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc AS procedure_row
    JOIN pg_catalog.pg_namespace AS namespace_row ON namespace_row.oid = procedure_row.pronamespace
    WHERE namespace_row.nspname = 'owntrace'
      AND procedure_row.proname IN (
        'staging_context_user_id', 'staging_runtime_login_is_allowed',
        'staging_user_by_database_id', 'staging_session_user',
        'staging_user_by_email', 'staging_list_reports', 'staging_get_report'
      )
      AND procedure_row.proowner <> function_owner.oid
  ) THEN
    RAISE EXCEPTION 'a required bootstrap function is not owned by owntrace_function_owner';
  END IF;

  IF function_owner.rolcanlogin OR function_owner.rolsuper OR function_owner.rolcreatedb
     OR function_owner.rolcreaterole OR function_owner.rolreplication
     OR function_owner.rolbypassrls OR function_owner.rolinherit THEN
    RAISE EXCEPTION 'owntrace_function_owner does not have the reviewed restrictive flags';
  END IF;
  IF runtime_role.rolcanlogin OR runtime_role.rolsuper OR runtime_role.rolcreatedb
     OR runtime_role.rolcreaterole OR runtime_role.rolreplication
     OR runtime_role.rolbypassrls OR runtime_role.rolinherit THEN
    RAISE EXCEPTION 'owntrace_runtime does not have the reviewed restrictive flags';
  END IF;

  -- SET ROLE is governed by session_user, not an earlier SET ROLE target.
  IF NOT pg_catalog.pg_has_role(session_user, 'owntrace_function_owner', 'SET') THEN
    RAISE EXCEPTION 'migration identity cannot SET ROLE owntrace_function_owner';
  END IF;

  -- The bootstrap intentionally avoided UUID defaults. This draft requires
  -- the already preflighted PostgreSQL 17 core UUID generator only inside
  -- reviewed server-side functions; JSON IDs remain text in legacy_id.
  IF to_regprocedure('pg_catalog.gen_random_uuid()') IS NULL THEN
    RAISE EXCEPTION 'pg_catalog.gen_random_uuid() is unavailable';
  END IF;
END
$$;

SET LOCAL ROLE owntrace_function_owner;

-- Existing bootstrap IDs are database UUIDs. Existing JSON IDs are opaque
-- strings, so retain them separately and uniquely rather than attempting a
-- UUID conversion. Null is allowed for synthetic bootstrap rows created
-- before an approved JSON import.
ALTER TABLE owntrace.organizations ADD COLUMN legacy_id text;
ALTER TABLE owntrace.users ADD COLUMN legacy_id text;
ALTER TABLE owntrace.reports ADD COLUMN legacy_id text;
CREATE UNIQUE INDEX organizations_legacy_id_unique
  ON owntrace.organizations (legacy_id) WHERE legacy_id IS NOT NULL;
CREATE UNIQUE INDEX users_legacy_id_unique
  ON owntrace.users (legacy_id) WHERE legacy_id IS NOT NULL;
CREATE UNIQUE INDEX reports_legacy_id_unique
  ON owntrace.reports (legacy_id) WHERE legacy_id IS NOT NULL;

-- Import accounting is metadata only. It has no runtime-role privileges and
-- does not authorize an importer. A separate approved executor must record
-- row results and never write secrets into summary or error fields.
CREATE TABLE owntrace.import_runs (
  id uuid PRIMARY KEY,
  source_name text NOT NULL,
  source_checksum text NOT NULL,
  target_environment text NOT NULL CHECK (target_environment IN ('staging')),
  started_at timestamptz NOT NULL,
  completed_at timestamptz,
  status text NOT NULL CHECK (status IN ('planned', 'running', 'completed', 'failed')),
  include_demo boolean NOT NULL DEFAULT false,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (completed_at IS NULL OR completed_at >= started_at),
  CHECK (
    (status = 'completed' AND completed_at IS NOT NULL)
    OR (status <> 'completed' AND completed_at IS NULL)
  ),
  UNIQUE (source_checksum, target_environment)
);

CREATE TABLE owntrace.legacy_id_map (
  source_collection text NOT NULL,
  legacy_id text NOT NULL,
  target_table text NOT NULL,
  target_id uuid NOT NULL,
  import_run_id uuid NOT NULL REFERENCES owntrace.import_runs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_collection, legacy_id),
  UNIQUE (target_table, target_id)
);

CREATE TABLE owntrace.import_row_results (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  import_run_id uuid NOT NULL REFERENCES owntrace.import_runs(id) ON DELETE CASCADE,
  source_collection text NOT NULL,
  legacy_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('planned', 'imported', 'skipped', 'failed')),
  error_code text,
  timestamps_inferred boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (import_run_id, source_collection, legacy_id)
);

-- A retry resumes the same import run identified by source_checksum and
-- target_environment. Mapping rows are insert-only: an executor must compare
-- an existing row and fail on any mismatch rather than overwrite it.
CREATE FUNCTION owntrace.reject_legacy_id_map_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'legacy ID mappings are immutable; stop and review the import conflict'
    USING ERRCODE = '23505';
END
$$;

CREATE TRIGGER legacy_id_map_immutable_guard
BEFORE UPDATE ON owntrace.legacy_id_map
FOR EACH ROW EXECUTE FUNCTION owntrace.reject_legacy_id_map_update();

-- The source identity is immutable. The approved importer may resume only
-- planned/failed work, and a completed import can never be reopened.
CREATE FUNCTION owntrace.reject_import_run_identity_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.source_name IS DISTINCT FROM OLD.source_name
     OR NEW.source_checksum IS DISTINCT FROM OLD.source_checksum
     OR NEW.target_environment IS DISTINCT FROM OLD.target_environment
     OR NEW.include_demo IS DISTINCT FROM OLD.include_demo
     OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'import-run identity is immutable' USING ERRCODE = '23505';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (
       (OLD.status = 'planned' AND NEW.status IN ('running', 'failed'))
       OR (OLD.status = 'running' AND NEW.status IN ('completed', 'failed'))
       OR (OLD.status = 'failed' AND NEW.status = 'running')
     ) THEN
    RAISE EXCEPTION 'invalid import-run status transition' USING ERRCODE = '23514';
  END IF;

  IF (NEW.status = 'completed' AND NEW.completed_at IS NULL)
     OR (NEW.status <> 'completed' AND NEW.completed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid import-run completion timestamp' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER import_runs_identity_immutable_guard
BEFORE UPDATE ON owntrace.import_runs
FOR EACH ROW EXECUTE FUNCTION owntrace.reject_import_run_identity_update();

-- Matches the active JSON asset shape. The private identifier is already
-- hashed by Express before persistence; no raw identifier column exists.
-- No UUID default is used: server-side functions generate database IDs, while
-- a future import supplies controlled IDs and records legacy mappings.
CREATE TABLE owntrace.assets (
  id uuid PRIMARY KEY,
  legacy_id text,
  owner_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE RESTRICT,
  item text NOT NULL CHECK (char_length(item) >= 2),
  category text NOT NULL,
  brand text,
  color text,
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  private_identifier_hash text CHECK (
    private_identifier_hash IS NULL
    OR private_identifier_hash ~ '^[0-9a-f]{64}$'
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (legacy_id)
);
CREATE INDEX assets_owner_created_idx ON owntrace.assets (owner_id, created_at DESC);

-- JSON mode has no asset-owner transfer workflow. Reject every owner change
-- so a future direct SQL write cannot invalidate a report-to-asset link. A
-- future transfer design must be separately reviewed and atomically revalidate
-- or detach all linked reports before changing ownership.
CREATE FUNCTION owntrace.prevent_asset_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'asset ownership is immutable; use an approved transfer workflow'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER assets_owner_transfer_guard
BEFORE UPDATE OF owner_id ON owntrace.assets
FOR EACH ROW EXECUTE FUNCTION owntrace.prevent_asset_owner_change();

-- A report may reference one asset only when both share the same owner. This
-- is the exact relationship validated by createReport() in JSON mode.
ALTER TABLE owntrace.reports
  ADD COLUMN asset_id uuid REFERENCES owntrace.assets(id) ON DELETE RESTRICT,
  ADD COLUMN private_identifier_hash text CHECK (
    private_identifier_hash IS NULL
    OR private_identifier_hash ~ '^[0-9a-f]{64}$'
  );
CREATE INDEX reports_asset_idx ON owntrace.reports (asset_id) WHERE asset_id IS NOT NULL;

CREATE FUNCTION owntrace.assert_report_asset_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.asset_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM owntrace.assets AS asset
    WHERE asset.id = NEW.asset_id
      AND asset.owner_id = NEW.owner_id
  ) THEN
    RAISE EXCEPTION 'report asset must belong to the report owner' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER reports_asset_owner_guard
BEFORE INSERT OR UPDATE OF asset_id, owner_id ON owntrace.reports
FOR EACH ROW EXECUTE FUNCTION owntrace.assert_report_asset_owner();

-- A Storage object key is metadata, never a public URL. The table allows the
-- same object representation to be referenced by an asset image or one of up
-- to five ordered report images, without storing source upload paths. A future
-- metadata-attach function must lock the report row before choosing the first
-- free slot in 0..4. It must treat a unique-slot conflict as retryable and
-- return capacity only after verifying that all five slots are occupied.
CREATE TABLE owntrace.media_objects (
  id uuid PRIMARY KEY,
  storage_key text NOT NULL UNIQUE,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owntrace.asset_images (
  asset_id uuid PRIMARY KEY REFERENCES owntrace.assets(id) ON DELETE CASCADE,
  media_object_id uuid NOT NULL UNIQUE REFERENCES owntrace.media_objects(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owntrace.report_images (
  id uuid PRIMARY KEY,
  legacy_id text UNIQUE,
  report_id uuid NOT NULL REFERENCES owntrace.reports(id) ON DELETE CASCADE,
  media_object_id uuid NOT NULL UNIQUE REFERENCES owntrace.media_objects(id) ON DELETE RESTRICT,
  display_order smallint NOT NULL CHECK (display_order BETWEEN 0 AND 4),
  is_private boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (report_id, display_order)
);
CREATE INDEX report_images_report_order_idx ON owntrace.report_images (report_id, display_order);

-- This follows the existing future-private-image access policy. It is only a
-- metadata grant; it does not publish an object or issue a signed URL.
CREATE TABLE owntrace.image_disclosure_grants (
  id uuid PRIMARY KEY,
  report_image_id uuid NOT NULL REFERENCES owntrace.report_images(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  granted_by uuid NOT NULL REFERENCES owntrace.users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  reason text,
  CHECK (expires_at > granted_at)
);
CREATE INDEX image_grants_lookup_idx
  ON owntrace.image_disclosure_grants (report_image_id, user_id, expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE owntrace.import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.legacy_id_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.import_row_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.media_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.asset_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.report_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.image_disclosure_grants ENABLE ROW LEVEL SECURITY;

-- No direct table, sequence, or import-metadata privileges are granted to the
-- runtime capability role. The narrow functions below are server-only and
-- must not be exposed through the Data API.
REVOKE ALL PRIVILEGES ON TABLE owntrace.import_runs, owntrace.legacy_id_map,
  owntrace.import_row_results, owntrace.assets, owntrace.media_objects,
  owntrace.asset_images, owntrace.report_images, owntrace.image_disclosure_grants
  FROM PUBLIC, owntrace_runtime;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE owntrace_function_owner IN SCHEMA owntrace
  REVOKE ALL ON TABLES FROM PUBLIC, owntrace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE owntrace_function_owner IN SCHEMA owntrace
  REVOKE ALL ON SEQUENCES FROM PUBLIC, owntrace_runtime;

-- Replace only the bootstrap read functions so they retain an imported JSON
-- external ID. Their signatures remain unchanged; no browser-visible route is
-- enabled by this draft.
CREATE OR REPLACE FUNCTION owntrace.staging_user_by_database_id(p_user_id uuid)
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  name text,
  email text,
  password_hash text,
  role text,
  "orgId" text,
  "organizationId" uuid,
  "googleSub" text,
  "tokenVersion" integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT
    COALESCE(u.legacy_id, u.id::text),
    u.id,
    u.name,
    u.email,
    u.password_hash,
    u.role,
    COALESCE(o.legacy_id, membership.organization_id::text),
    membership.organization_id,
    u.google_sub,
    u.token_version
  FROM owntrace.users AS u
  LEFT JOIN LATERAL (
    SELECT m.organization_id
    FROM owntrace.memberships AS m
    WHERE m.user_id = u.id
      AND m.role = 'staff'
    ORDER BY m.created_at
    LIMIT 1
  ) AS membership ON true
  LEFT JOIN owntrace.organizations AS o ON o.id = membership.organization_id
  WHERE owntrace.staging_runtime_login_is_allowed()
    AND u.id = p_user_id
$$;

CREATE OR REPLACE FUNCTION owntrace.staging_session_user(p_external_id text, p_token_version integer)
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  name text,
  email text,
  password_hash text,
  role text,
  "orgId" text,
  "organizationId" uuid,
  "googleSub" text,
  "tokenVersion" integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT *
  FROM owntrace.staging_user_by_database_id((
    SELECT u.id
    FROM owntrace.users AS u
    WHERE COALESCE(u.legacy_id, u.id::text) = p_external_id
      AND u.token_version = p_token_version
      AND NULLIF(p_external_id, '') IS NOT NULL
    LIMIT 1
  ))
  WHERE owntrace.staging_runtime_login_is_allowed()
$$;

CREATE OR REPLACE FUNCTION owntrace.staging_list_reports(p_type text DEFAULT NULL)
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  ref text,
  type text,
  item text,
  category text,
  color text,
  description text,
  location text,
  date text,
  custody text,
  status text,
  "ownerDatabaseId" uuid,
  "organizationId" uuid,
  "orgId" text,
  demo boolean,
  "createdAt" timestamptz,
  image text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor_id uuid;
BEGIN
  IF NOT owntrace.staging_runtime_login_is_allowed() THEN
    RAISE EXCEPTION 'restricted runtime login is required' USING ERRCODE = '28000';
  END IF;
  actor_id := owntrace.staging_context_user_id();
  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'verified user context is required' USING ERRCODE = '28000';
  END IF;
  IF p_type IS NOT NULL AND p_type NOT IN ('lost', 'found') THEN
    RAISE EXCEPTION 'invalid report type' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE(r.legacy_id, r.id::text),
    r.id,
    r.reference,
    r.type,
    r.item,
    r.category,
    r.color,
    r.description,
    r.location,
    pg_catalog.to_char(r.report_date, 'YYYY-MM-DD'),
    r.custody,
    r.status,
    r.owner_id,
    r.organization_id,
    COALESCE(o.legacy_id, r.organization_id::text),
    r.is_demo,
    r.created_at,
    ''::text
  FROM owntrace.reports AS r
  JOIN owntrace.users AS actor ON actor.id = actor_id
  LEFT JOIN owntrace.organizations AS o ON o.id = r.organization_id
  WHERE (p_type IS NULL OR r.type = p_type)
    AND (
      actor.role = 'admin'
      OR r.owner_id = actor.id
      OR (
        actor.role = 'staff'
        AND EXISTS (
          SELECT 1
          FROM owntrace.memberships AS membership
          WHERE membership.user_id = actor.id
            AND membership.organization_id = r.organization_id
            AND membership.role = 'staff'
        )
      )
    )
    AND (actor.role <> 'user' OR r.is_demo = false)
  ORDER BY r.created_at DESC;
END
$$;

CREATE OR REPLACE FUNCTION owntrace.staging_get_report(p_report_id text)
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  ref text,
  type text,
  item text,
  category text,
  color text,
  description text,
  location text,
  date text,
  custody text,
  status text,
  "ownerDatabaseId" uuid,
  "organizationId" uuid,
  "orgId" text,
  demo boolean,
  "createdAt" timestamptz,
  image text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT *
  FROM owntrace.staging_list_reports(NULL::text) AS report
  WHERE report.id = p_report_id
    AND NULLIF(p_report_id, '') IS NOT NULL
$$;

-- Safe asset projection: it excludes private_identifier_hash and never
-- reveals a Storage key. An image is represented only by display metadata.
CREATE FUNCTION owntrace.staging_list_assets()
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  item text,
  category text,
  brand text,
  color text,
  description text,
  "createdAt" timestamptz,
  "imageContentType" text,
  "imageSize" bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT
    COALESCE(a.legacy_id, a.id::text),
    a.id,
    a.item,
    a.category,
    a.brand,
    a.color,
    a.description,
    a.created_at,
    media.content_type,
    media.size_bytes
  FROM owntrace.assets AS a
  LEFT JOIN owntrace.asset_images AS asset_image ON asset_image.asset_id = a.id
  LEFT JOIN owntrace.media_objects AS media ON media.id = asset_image.media_object_id
  WHERE owntrace.staging_runtime_login_is_allowed()
    AND a.owner_id = owntrace.staging_context_user_id()
  ORDER BY a.created_at DESC
$$;

-- The external asset ID is server-generated and stored as text. The owner is
-- always derived from transaction-local app.user_id; callers cannot choose it.
-- SECURITY BOUNDARY: app.user_id is trusted only when the server-only Express
-- runtime login sets it after validating the application's JWT. PostgreSQL
-- custom settings are not a substitute for authentication, so this login and
-- these functions must never be exposed through browser code or the Data API.
-- Image attachment is intentionally separate because database transactions
-- cannot atomically commit a Supabase Storage object.
CREATE FUNCTION owntrace.staging_create_asset(
  p_external_id text,
  p_item text,
  p_category text,
  p_brand text,
  p_color text,
  p_description text,
  p_private_identifier_hash text
)
RETURNS TABLE (
  id text,
  "databaseId" uuid,
  item text,
  category text,
  brand text,
  color text,
  description text,
  "createdAt" timestamptz,
  "imageContentType" text,
  "imageSize" bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  actor_id uuid;
  asset_id uuid;
BEGIN
  IF NOT owntrace.staging_runtime_login_is_allowed() THEN
    RAISE EXCEPTION 'restricted runtime login is required' USING ERRCODE = '28000';
  END IF;
  actor_id := owntrace.staging_context_user_id();
  IF actor_id IS NULL OR NOT EXISTS (SELECT 1 FROM owntrace.users AS u WHERE u.id = actor_id) THEN
    RAISE EXCEPTION 'verified user context is required' USING ERRCODE = '28000';
  END IF;
  IF NULLIF(p_external_id, '') IS NULL OR char_length(p_item) < 2 OR p_category IS NULL
     OR (p_description IS NOT NULL AND char_length(p_description) > 1000)
     OR (p_private_identifier_hash IS NOT NULL
         AND p_private_identifier_hash !~ '^[0-9a-f]{64}$') THEN
    RAISE EXCEPTION 'invalid asset data' USING ERRCODE = '22023';
  END IF;

  asset_id := pg_catalog.gen_random_uuid();
  INSERT INTO owntrace.assets (
    id, legacy_id, owner_id, item, category, brand, color, description, private_identifier_hash
  ) VALUES (
    asset_id, p_external_id, actor_id, p_item, p_category, p_brand, p_color, p_description, p_private_identifier_hash
  );

  RETURN QUERY
  SELECT * FROM owntrace.staging_list_assets() AS asset
  WHERE asset."databaseId" = asset_id;
END
$$;

-- Server/proxy-only authorization result. The Express adapter may use this to
-- stream a private object, but it must never return storage_key to a browser.
CREATE FUNCTION owntrace.staging_get_asset_image_for_proxy(p_asset_id text)
RETURNS TABLE (storage_key text, content_type text, size_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT media.storage_key, media.content_type, media.size_bytes
  FROM owntrace.assets AS asset
  JOIN owntrace.users AS actor ON actor.id = owntrace.staging_context_user_id()
  JOIN owntrace.asset_images AS asset_image ON asset_image.asset_id = asset.id
  JOIN owntrace.media_objects AS media ON media.id = asset_image.media_object_id
  WHERE owntrace.staging_runtime_login_is_allowed()
    AND actor.role = 'user'
    AND asset.owner_id = actor.id
    AND COALESCE(asset.legacy_id, asset.id::text) = p_asset_id
$$;

-- Report image media is private by default. This function implements the
-- reviewed future policy (owner, scoped staff, platform admin, or live
-- disclosure grant) for an Express proxy. No report-list function includes a
-- storage key or a media URL.
CREATE FUNCTION owntrace.staging_get_report_image_for_proxy(p_report_image_id uuid)
RETURNS TABLE (storage_key text, content_type text, size_bytes bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT media.storage_key, media.content_type, media.size_bytes
  FROM owntrace.report_images AS image
  JOIN owntrace.reports AS report ON report.id = image.report_id
  JOIN owntrace.users AS actor ON actor.id = owntrace.staging_context_user_id()
  JOIN owntrace.media_objects AS media ON media.id = image.media_object_id
  WHERE owntrace.staging_runtime_login_is_allowed()
    AND image.id = p_report_image_id
    AND image.is_private = true
    AND (
      actor.role = 'admin'
      OR report.owner_id = actor.id
      OR (
        actor.role = 'staff'
        AND EXISTS (
          SELECT 1
          FROM owntrace.memberships AS membership
          WHERE membership.user_id = actor.id
            AND membership.organization_id = report.organization_id
            AND membership.role = 'staff'
        )
      )
      OR EXISTS (
        SELECT 1
        FROM owntrace.image_disclosure_grants AS grant_row
        WHERE grant_row.report_image_id = image.id
          AND grant_row.user_id = actor.id
          AND grant_row.revoked_at IS NULL
          AND grant_row.expires_at > pg_catalog.now()
      )
    )
$$;

REVOKE ALL ON FUNCTION owntrace.staging_list_assets() FROM PUBLIC, owntrace_runtime;
REVOKE ALL ON FUNCTION owntrace.staging_create_asset(text, text, text, text, text, text, text) FROM PUBLIC, owntrace_runtime;
REVOKE ALL ON FUNCTION owntrace.staging_get_asset_image_for_proxy(text) FROM PUBLIC, owntrace_runtime;
REVOKE ALL ON FUNCTION owntrace.staging_get_report_image_for_proxy(uuid) FROM PUBLIC, owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_list_assets() TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_create_asset(text, text, text, text, text, text, text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_get_asset_image_for_proxy(text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_get_report_image_for_proxy(uuid) TO owntrace_runtime;

-- Before execution, replace this draft marker with a reviewed immutable
-- checksum and independently approve the associated repository/storage code.
INSERT INTO owntrace.schema_migrations (version, checksum)
VALUES ('supabase-staging-0002-identity-assets-report-media', 'DRAFT-NOT-APPROVED') ;

COMMIT;

-- Post-apply verification is intentionally documented separately in
-- docs/supabase-staging-0002-assets-media-design.md. Do not append test data
-- or verification SELECTs to this transactional migration.
