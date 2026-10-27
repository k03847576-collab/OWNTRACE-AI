-- Run manually against a reviewed disposable local/staging database only.
-- These read-only checks do not grant access or modify data.

SELECT tablename, rowsecurity, forcerowsecurity
FROM pg_tables
WHERE schemaname = 'owntrace'
ORDER BY tablename;

SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'owntrace'
ORDER BY tablename, policyname;

SELECT grantee, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'owntrace'
ORDER BY grantee, table_name, privilege_type;

-- Confirm the intended runtime role is not a superuser, table owner, or RLS bypass role.
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolinherit
FROM pg_roles
WHERE rolname = 'owntrace_runtime';

SELECT tableowner, tablename
FROM pg_tables
WHERE schemaname = 'owntrace'
ORDER BY tablename;
