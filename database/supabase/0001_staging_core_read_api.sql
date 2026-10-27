-- OWN_TRACE AI separate Supabase staging bootstrap: read-only core API.
--
-- SOURCE-ONLY UNTIL EXPLICITLY APPROVED. This is intentionally separate from
-- database/migrations/0001-0003 because those historical migrations have
-- broader grants and feature-parity gaps. Apply only to a new, disposable
-- staging project after 0000_preflight_readonly.sql has been reviewed.
--
-- Preconditions that must be verified by an authorized administrator:
--   * the project owner has explicitly designated the target as disposable
--     non-production staging and confirmed no production dependencies or data
--     or configuration must be preserved; a default `main / PRODUCTION` branch
--     label alone does not determine eligibility;
--   * owntrace_function_owner and owntrace_runtime already exist;
--   * both roles are restrictive NOLOGIN capability roles;
--   * the migration identity may SET ROLE owntrace_function_owner;
--   * the owntrace schema does not exist;
--   * the owntrace schema is not exposed through the Supabase Data API.
--
-- This bootstrap deliberately does not create a login, password, extension,
-- Storage bucket, policy, application fixture, or import. UUID values are
-- supplied by controlled synthetic staging fixtures later, avoiding an
-- unreviewed pgcrypto placement assumption in this first milestone.

BEGIN;

DO $$
DECLARE
  function_owner pg_roles%ROWTYPE;
  runtime_role pg_roles%ROWTYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'owntrace') THEN
    RAISE EXCEPTION 'owntrace schema already exists; stop and review the staging target';
  END IF;

  SELECT * INTO function_owner FROM pg_roles WHERE rolname = 'owntrace_function_owner';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'missing required owntrace_function_owner role';
  END IF;
  IF function_owner.rolcanlogin OR function_owner.rolsuper OR function_owner.rolcreatedb
     OR function_owner.rolcreaterole OR function_owner.rolreplication
     OR function_owner.rolbypassrls OR function_owner.rolinherit THEN
    RAISE EXCEPTION 'owntrace_function_owner does not have the reviewed restrictive flags';
  END IF;

  SELECT * INTO runtime_role FROM pg_roles WHERE rolname = 'owntrace_runtime';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'missing required owntrace_runtime role';
  END IF;
  IF runtime_role.rolcanlogin OR runtime_role.rolsuper OR runtime_role.rolcreatedb
     OR runtime_role.rolcreaterole OR runtime_role.rolreplication
     OR runtime_role.rolbypassrls OR runtime_role.rolinherit THEN
    RAISE EXCEPTION 'owntrace_runtime does not have the reviewed restrictive flags';
  END IF;

  IF current_user <> 'owntrace_function_owner'
     AND NOT (
       CASE
         WHEN pg_catalog.current_setting('server_version_num')::integer >= 160000
           THEN pg_catalog.pg_has_role(current_user, 'owntrace_function_owner', 'SET')
         ELSE pg_catalog.pg_has_role(current_user, 'owntrace_function_owner', 'MEMBER')
       END
     ) THEN
    RAISE EXCEPTION 'migration identity cannot assume owntrace_function_owner';
  END IF;
END
$$;

CREATE SCHEMA owntrace AUTHORIZATION owntrace_function_owner;
SET LOCAL ROLE owntrace_function_owner;

REVOKE ALL ON SCHEMA owntrace FROM PUBLIC;
GRANT USAGE ON SCHEMA owntrace TO owntrace_runtime;

CREATE TABLE owntrace.schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now(),
  checksum text NOT NULL
);

CREATE TABLE owntrace.organizations (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  type text NOT NULL CHECK (char_length(type) BETWEEN 2 AND 60),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owntrace.users (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  password_hash text,
  google_sub text UNIQUE,
  token_version integer NOT NULL DEFAULT 0 CHECK (token_version >= 0),
  role text NOT NULL CHECK (role IN ('user', 'staff', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_lower_unique ON owntrace.users (lower(email));

CREATE TABLE owntrace.memberships (
  user_id uuid NOT NULL REFERENCES owntrace.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES owntrace.organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('staff', 'manager')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, organization_id)
);

CREATE TABLE owntrace.reports (
  id uuid PRIMARY KEY,
  reference text NOT NULL UNIQUE CHECK (char_length(reference) BETWEEN 4 AND 80),
  type text NOT NULL CHECK (type IN ('lost', 'found')),
  owner_id uuid NOT NULL REFERENCES owntrace.users(id),
  organization_id uuid REFERENCES owntrace.organizations(id),
  item text NOT NULL CHECK (char_length(item) BETWEEN 2 AND 120),
  category text NOT NULL CHECK (char_length(category) BETWEEN 2 AND 40),
  color text,
  description text NOT NULL CHECK (char_length(description) BETWEEN 8 AND 1500),
  location text NOT NULL CHECK (char_length(location) BETWEEN 2 AND 180),
  report_date date NOT NULL,
  custody text,
  status text NOT NULL CHECK (status IN (
    'Submitted', 'Under Review', 'Potential Match', 'Verification Required',
    'Approved for Collection', 'Recovered', 'Rejected', 'Closed', 'Disputed'
  )),
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_owner_created_idx ON owntrace.reports (owner_id, created_at DESC);
CREATE INDEX reports_org_created_idx ON owntrace.reports (organization_id, created_at DESC);
CREATE INDEX reports_type_status_idx ON owntrace.reports (type, status);

-- RLS is deliberately enabled with no runtime policies. The runtime capability
-- role has no table privileges, so it can only reach data through reviewed
-- security-definer functions below. The table/function owner bypass is limited
-- to those functions and must not be granted to the application login.
ALTER TABLE owntrace.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE owntrace.reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE owntrace_function_owner IN SCHEMA owntrace
  REVOKE ALL ON TABLES FROM PUBLIC, owntrace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE owntrace_function_owner IN SCHEMA owntrace
  REVOKE ALL ON SEQUENCES FROM PUBLIC, owntrace_runtime;

-- The Express repository sets app.user_id transaction-locally only after it
-- has validated the application's existing JWT. The database functions never
-- accept a client-supplied owner or role as authorization authority.
CREATE FUNCTION owntrace.staging_context_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT NULLIF(pg_catalog.current_setting('app.user_id', true), '')::uuid
$$;

-- Security-definer functions run as their owner, so they must validate the
-- original session login rather than current_user. This makes the staging
-- probe fail if it is accidentally configured with the migration/function
-- owner instead of the restricted runtime login.
CREATE FUNCTION owntrace.staging_runtime_login_is_allowed()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    session_user <> 'owntrace_function_owner'
    AND pg_catalog.pg_has_role(session_user, 'owntrace_runtime', 'USAGE')
$$;

CREATE FUNCTION owntrace.staging_user_by_database_id(p_user_id uuid)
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
SET search_path = ''
AS $$
  SELECT
    u.id::text,
    u.id,
    u.name,
    u.email,
    u.password_hash,
    u.role,
    m.organization_id::text,
    m.organization_id,
    u.google_sub,
    u.token_version
  FROM owntrace.users AS u
  LEFT JOIN LATERAL (
    SELECT membership.organization_id
    FROM owntrace.memberships AS membership
    WHERE membership.user_id = u.id
      AND membership.role = 'staff'
    ORDER BY membership.created_at
    LIMIT 1
  ) AS m ON true
  WHERE owntrace.staging_runtime_login_is_allowed()
    AND u.id = p_user_id
$$;

CREATE FUNCTION owntrace.staging_session_user(p_external_id text, p_token_version integer)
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
SET search_path = ''
AS $$
  SELECT *
  FROM owntrace.staging_user_by_database_id((
    SELECT u.id
    FROM owntrace.users AS u
    WHERE u.id::text = p_external_id
      AND u.token_version = p_token_version
      AND char_length(p_external_id) BETWEEN 36 AND 64
    LIMIT 1
  ))
  WHERE owntrace.staging_runtime_login_is_allowed()
$$;

CREATE FUNCTION owntrace.staging_user_by_email(p_email text)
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
SET search_path = ''
AS $$
  SELECT *
  FROM owntrace.staging_user_by_database_id((
    SELECT u.id
    FROM owntrace.users AS u
    WHERE lower(u.email) = lower(p_email)
      AND char_length(p_email) BETWEEN 3 AND 254
    LIMIT 1
  ))
  WHERE owntrace.staging_runtime_login_is_allowed()
$$;

CREATE FUNCTION owntrace.staging_list_reports(p_type text DEFAULT NULL)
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
SET search_path = ''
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
    r.id::text,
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
    r.organization_id::text,
    r.is_demo,
    r.created_at,
    ''::text
  FROM owntrace.reports AS r
  JOIN owntrace.users AS actor ON actor.id = actor_id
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

CREATE FUNCTION owntrace.staging_get_report(p_report_id text)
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
SET search_path = ''
AS $$
  SELECT *
  FROM owntrace.staging_list_reports(NULL::text) AS report
  WHERE report.id = p_report_id
    AND char_length(p_report_id) BETWEEN 36 AND 64
$$;

REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA owntrace FROM PUBLIC, owntrace_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE owntrace_function_owner IN SCHEMA owntrace
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_session_user(text, integer) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_user_by_email(text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_list_reports(text) TO owntrace_runtime;
GRANT EXECUTE ON FUNCTION owntrace.staging_get_report(text) TO owntrace_runtime;

INSERT INTO owntrace.schema_migrations (version, checksum)
VALUES ('supabase-staging-0001-core-read-api', 'source-review-required') ;

COMMIT;
