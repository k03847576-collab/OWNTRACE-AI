# Supabase staging role-provisioning proposal

Status: source-only administrator template. It does not authorize a Supabase
connection, SQL execution, role creation, password creation, bootstrap, or an
application persistence-mode change.

## Scope and safety boundary

This proposal is only for the disposable `OWNTRACE-staging` project after a
fresh administrator-approved read-only preflight. The existing application
stays in JSON mode. It neither creates a password nor puts a connection string
in source control.

The SQL below must be reviewed with the actual target identity names before
execution. The placeholders are PostgreSQL identifiers, not values to be sent
from the browser:

- `"__OWNTRACE_MIGRATION_LOGIN__"`: the reviewed identity used only for OWN_TRACE
  migrations.
- `"__OWNTRACE_RUNTIME_LOGIN__"`: a separate server-only login provisioned by a
  Supabase administrator for the Session Pooler.

Do not replace a placeholder with `postgres`, a Supabase API role, the function
owner, or an application-user identity. Do not create or alter an existing role
without first reviewing its attributes and memberships.

## Required administrator actions before the template

1. Confirm the current database is `postgres`, the target is disposable staging,
   and `owntrace` is absent.
2. Confirm the administrator can create roles, grant memberships, and grant
   `CREATE` on the `postgres` database. If not, stop instead of using a broader
   application credential.
3. Create the distinct runtime login through the administrator-approved
   Supabase/PostgreSQL mechanism. Generate its password in a password manager;
   do not place it in this file, Git, browser code, or a shell command.
4. Confirm the runtime login is not a superuser, does not bypass RLS, cannot
   create roles/databases, and owns neither OWN_TRACE schema objects nor tables.
5. Copy the Session Pooler connection details only from the project Dashboard's
   **Connect** dialog when a later, separately approved connection test is due.
   The current application configuration requires session mode on port 5432 and
   a custom-role username of the form `role.project-ref`.

## Read-only preflight evidence

Run `database/supabase/0000_preflight_readonly.sql` separately first. Before
any role mutation, the administrator must also review the chosen runtime login
without exposing its password:

```sql
SELECT
  rolname,
  rolcanlogin,
  rolsuper,
  rolcreatedb,
  rolcreaterole,
  rolreplication,
  rolbypassrls,
  rolinherit
FROM pg_roles
WHERE rolname IN (
  'owntrace_function_owner',
  'owntrace_runtime',
  '__OWNTRACE_MIGRATION_LOGIN__',
  '__OWNTRACE_RUNTIME_LOGIN__'
)
ORDER BY rolname;
```

On PostgreSQL 16 or later, also review the membership options for both chosen
logins. A migration login needs `SET TRUE` to become the function owner; the
runtime login needs `INHERIT TRUE` so its narrowly granted `EXECUTE` privileges
are effective without the application issuing `SET ROLE`.

```sql
SELECT
  parent.rolname AS granted_role,
  member.rolname AS member_role,
  membership.inherit_option,
  membership.set_option,
  membership.admin_option
FROM pg_auth_members AS membership
JOIN pg_roles AS parent ON parent.oid = membership.roleid
JOIN pg_roles AS member ON member.oid = membership.member
WHERE parent.rolname IN ('owntrace_function_owner', 'owntrace_runtime')
  OR member.rolname IN (
    '__OWNTRACE_MIGRATION_LOGIN__',
    '__OWNTRACE_RUNTIME_LOGIN__'
  )
ORDER BY parent.rolname, member.rolname;
```

Do not run that second query on a pre-16 server: the per-membership
`inherit_option` and `set_option` columns are PostgreSQL 16+ metadata. On an
older target, record the server version and confirm the runtime login itself
has `INHERIT` before granting it `owntrace_runtime` membership.

## Administrator mutation template — PostgreSQL 16+

The following is a proposal only. It deliberately refuses to proceed if either
capability role already exists, so it cannot silently alter an existing role.
It does not create the runtime login or any password.

```sql
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_runtime') THEN
    RAISE EXCEPTION 'OWN_TRACE capability role already exists; stop and review its attributes and memberships';
  END IF;
END
$$;

CREATE ROLE owntrace_function_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE owntrace_runtime
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

GRANT CREATE ON DATABASE postgres TO "__OWNTRACE_MIGRATION_LOGIN__";

GRANT owntrace_function_owner TO "__OWNTRACE_MIGRATION_LOGIN__"
  WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;

GRANT owntrace_runtime TO "__OWNTRACE_RUNTIME_LOGIN__"
  WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;

COMMIT;
```

The `SET TRUE` membership is the required PostgreSQL 16+ capability for the
bootstrap's `SET LOCAL ROLE owntrace_function_owner`. The runtime login instead
inherits only `owntrace_runtime` privileges and cannot switch into it through
this membership. Neither capability role may be granted to the other login.

## Administrator mutation template — PostgreSQL before 16

Use this version only if the preflight reports a server version below 16. Do not
mix the two templates.

```sql
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_function_owner')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'owntrace_runtime') THEN
    RAISE EXCEPTION 'OWN_TRACE capability role already exists; stop and review its attributes and memberships';
  END IF;
END
$$;

CREATE ROLE owntrace_function_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

CREATE ROLE owntrace_runtime
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;

GRANT CREATE ON DATABASE postgres TO "__OWNTRACE_MIGRATION_LOGIN__";
GRANT owntrace_function_owner TO "__OWNTRACE_MIGRATION_LOGIN__";
GRANT owntrace_runtime TO "__OWNTRACE_RUNTIME_LOGIN__";

COMMIT;
```

Before using the pre-16 form, the administrator must confirm that the runtime
login has the role-level `INHERIT` attribute. The application must not issue
`SET ROLE`; it relies on inherited function `EXECUTE` privileges.

## Post-provisioning checks, before bootstrap approval

After an approved provisioning run, repeat the read-only preflight and require
all of the following before considering the bootstrap:

1. Both capability roles exist with the restrictive flags expected by
   `0001_staging_core_read_api.sql`.
2. The migration identity can create in database `postgres` and can set the
   function-owner role: `SET` on PostgreSQL 16+, `MEMBER` on older versions.
3. The separate runtime login is a member only of `owntrace_runtime` for
   OWN_TRACE access, has no function-owner membership, and has no elevated role
   attributes or OWN_TRACE object ownership.
4. `owntrace` remains absent and no migration marker, function, or table
   conflicts were found.
5. The Supabase Dashboard confirms `owntrace` is not exposed through the Data
   API. This is not established by catalog queries alone.

Only after a separate bootstrap approval may `0001_staging_core_read_api.sql`
create the schema and its four read functions. A later post-bootstrap check
must verify that the runtime login has `EXECUTE` on only those approved
functions and no direct table or sequence privileges.

## Connection handling after approval

For a future approved Node/Express staging probe, use the Supabase **shared
Session Pooler** connection shown in the Dashboard's Connect dialog. This
matches the project's requirement for port 5432 and transaction-local request
context. Keep the runtime password and URI in server-only secret storage; the
browser must never receive either. No `PERSISTENCE_MODE` change is authorized
by this proposal.
