-- OWN_TRACE AI Supabase staging preflight.
--
-- READ-ONLY: every executable statement in this file is SELECT-only. Run it
-- manually only with an administrator-approved connection to the intended
-- owner-approved disposable non-production staging project. The default
-- Supabase branch label `main / PRODUCTION` alone does not determine target
-- eligibility. Before running, the owner must confirm there are no production
-- dependencies or data/configuration requiring preservation. Do not include
-- connection strings, credentials, or row data in the review output.

-- Target/session identity and the migration identity's visible capabilities.
SELECT
  current_database() AS database_name,
  current_user AS current_role,
  session_user AS session_role,
  version() AS server_version;

SELECT
  r.rolname,
  r.rolcanlogin,
  r.rolsuper,
  r.rolcreatedb,
  r.rolcreaterole,
  r.rolreplication,
  r.rolbypassrls,
  r.rolinherit
FROM pg_roles AS r
WHERE r.rolname IN ('owntrace_function_owner', 'owntrace_runtime')
   OR r.rolname = current_user
ORDER BY r.rolname;

SELECT
  parent.rolname AS granted_role,
  member.rolname AS member_role,
  membership.admin_option
FROM pg_auth_members AS membership
JOIN pg_roles AS parent ON parent.oid = membership.roleid
JOIN pg_roles AS member ON member.oid = membership.member
WHERE parent.rolname IN ('owntrace_function_owner', 'owntrace_runtime')
   OR member.rolname IN ('owntrace_function_owner', 'owntrace_runtime')
   OR member.rolname = current_user
ORDER BY parent.rolname, member.rolname;

SELECT
  has_database_privilege(current_user, current_database(), 'CONNECT') AS can_connect,
  has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_in_database,
  has_schema_privilege(current_user, 'public', 'CREATE') AS can_create_in_public;

-- Ability to assume the non-login function owner. PostgreSQL 16+ separates
-- MEMBER and SET; older supported versions treat MEMBER as the SET capability.
SELECT
  EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner') AS function_owner_exists,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner')
    THEN pg_has_role(current_user, 'owntrace_function_owner', 'MEMBER')
    ELSE false END AS migration_identity_is_member,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner')
    THEN pg_has_role(current_user, 'owntrace_function_owner', 'USAGE')
    ELSE false END AS function_owner_privileges_are_inherited,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner') THEN false
    WHEN current_setting('server_version_num')::integer >= 160000
      THEN pg_has_role(current_user, 'owntrace_function_owner', 'SET')
    ELSE pg_has_role(current_user, 'owntrace_function_owner', 'MEMBER')
  END AS migration_identity_can_set_function_owner;

-- Existing OWN_TRACE schema and object names only; this never reads application rows.
SELECT
  n.nspname AS schema_name,
  pg_get_userbyid(n.nspowner) AS schema_owner,
  n.nspacl AS schema_acl
FROM pg_namespace AS n
WHERE n.nspname = 'owntrace';

SELECT
  c.relkind,
  c.relname AS object_name,
  pg_get_userbyid(c.relowner) AS object_owner,
  c.relpersistence,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'owntrace'
ORDER BY c.relkind, c.relname;

SELECT
  t.typname AS type_name,
  t.typtype AS type_kind,
  pg_get_userbyid(t.typowner) AS type_owner
FROM pg_type AS t
JOIN pg_namespace AS n ON n.oid = t.typnamespace
WHERE n.nspname = 'owntrace'
  AND t.typtype IN ('b', 'c', 'd', 'e', 'r')
ORDER BY t.typtype, t.typname;

SELECT
  c.relname AS table_name,
  tg.tgname AS trigger_name,
  pg_get_triggerdef(tg.oid, true) AS trigger_definition
FROM pg_trigger AS tg
JOIN pg_class AS c ON c.oid = tg.tgrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'owntrace'
  AND NOT tg.tgisinternal
ORDER BY c.relname, tg.tgname;

SELECT
  p.oid::regprocedure::text AS function_signature,
  pg_get_userbyid(p.proowner) AS function_owner,
  p.prosecdef AS security_definer,
  p.proconfig AS function_configuration,
  p.proacl AS function_acl
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'owntrace'
ORDER BY p.oid::regprocedure::text;

SELECT
  policyname,
  tablename,
  permissive,
  roles,
  cmd
FROM pg_policies
WHERE schemaname = 'owntrace'
ORDER BY tablename, policyname;

-- Existing migration marker object. A non-null result is a conflict for this
-- clean-bootstrap proposal and is a STOP condition. The marker is migration
-- metadata, not application data.
SELECT to_regclass('owntrace.schema_migrations') AS migration_table;

-- If and only if the previous statement returns a table name, stop the clean
-- bootstrap review and run this separately to identify its migration records:
-- SELECT version, applied_at, checksum
-- FROM owntrace.schema_migrations
-- ORDER BY applied_at, version;

-- Extension placement and UUID-function resolution. The second query resolves
-- metadata only; it does not generate or store a UUID.
SELECT
  e.extname,
  e.extversion,
  n.nspname AS extension_schema
FROM pg_extension AS e
JOIN pg_namespace AS n ON n.oid = e.extnamespace
WHERE e.extname = 'pgcrypto';

SELECT to_regprocedure('gen_random_uuid()') AS gen_random_uuid_resolution;

-- Existing grants/default privileges relevant to a function-only runtime model.
SELECT
  table_schema,
  table_name,
  grantee,
  privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'owntrace'
  AND grantee IN ('PUBLIC', 'owntrace_runtime')
ORDER BY table_name, grantee, privilege_type;

SELECT
  n.nspname AS schema_name,
  d.defaclrole::regrole::text AS default_privilege_owner,
  d.defaclobjtype AS object_type,
  d.defaclacl AS privileges
FROM pg_default_acl AS d
LEFT JOIN pg_namespace AS n ON n.oid = d.defaclnamespace
WHERE n.nspname = 'owntrace'
   OR n.nspname IS NULL
ORDER BY schema_name NULLS FIRST, default_privilege_owner, object_type;

-- Storage metadata only. This never lists or downloads stored objects.
SELECT
  id AS bucket_id,
  public AS is_public,
  file_size_limit,
  allowed_mime_types
FROM storage.buckets
WHERE id = 'owntrace-private-v1';

SELECT
  policyname,
  permissive,
  roles,
  cmd
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
ORDER BY policyname;

