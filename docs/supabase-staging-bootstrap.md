# Supabase staging bootstrap: first safe milestone

Status: source-only proposal. Nothing in this document authorizes a database
connection, SQL execution, storage provisioning, import, or persistence-mode
change.

## Required target designation

A Supabase Dashboard default branch label such as **`main / PRODUCTION`** does
not, by itself, classify a project as a production workload. The staging
bootstrap may target only a project that its owner has explicitly designated
as disposable non-production staging and confirmed has no production
dependencies or data/configuration requiring preservation. A lack of rows is
not a substitute for that approved non-production boundary.

## Scope

`database/supabase/0001_staging_core_read_api.sql` is intentionally separate
from local `database/migrations/0001-0003`. It creates only a small core model
for synthetic staging fixtures and four server-only read paths:

- authenticated session lookup;
- email lookup for the existing bcrypt sign-in route;
- scoped report listing;
- scoped report lookup.

The runtime capability role gets only schema `USAGE` and `EXECUTE` on those
four functions. It gets no table, sequence, default-privilege, or public-schema
creation privilege. Tables have RLS enabled and no runtime policies because
ordinary runtime access is function-only.

The following remain deliberately unavailable in PostgreSQL staging:

- account mutation, password reset, and Google OAuth;
- all report, claim, asset, notification, handover, organization, and admin
  writes;
- matching, ownership verification, messages, attachments, confirmations,
  private notes, images, and Storage;
- JSON import and demo-data import.

## Required role arrangement

An authorized database administrator must provision and verify these roles
before any later execution. This repository does not create a login or store a
password.

| Role | Purpose | Required restriction |
| --- | --- | --- |
| `owntrace_function_owner` | Owns the staging schema, tables, and security-definer functions | `NOLOGIN`, no superuser, `CREATEDB`, `CREATEROLE`, replication, or `BYPASSRLS`; must be able to own objects in `owntrace` |
| `owntrace_runtime` | Non-login capability role granted function execution | `NOLOGIN`, no superuser, `CREATEDB`, `CREATEROLE`, replication, or `BYPASSRLS`; no table ownership or direct DML |
| Separate application login | Server-only Session Pooler login used by a future approved test | Member of `owntrace_runtime` only; never a function/table owner |

The migration identity must be able to assume `owntrace_function_owner` for the
single bootstrap transaction. If Supabase does not permit this arrangement,
stop and redesign before executing any SQL.

The application login's membership must make the reviewed
`owntrace_runtime` grants effective (normally inherited membership). A future
administrator must verify that behavior with metadata and the opt-in probe;
the application must not silently `SET ROLE` into a broader role.

The bootstrap's read functions also check the original `session_user` for that
runtime capability and reject the function owner. Therefore the opt-in probe
cannot pass when configured as the migration identity by mistake.

## Execution order after separate approvals

1. Run `database/supabase/0000_preflight_readonly.sql` as an approved,
   read-only metadata inspection. Review names and flags only; do not inspect
   application rows or Storage objects.
2. Confirm the target is disposable staging, empty of `owntrace`, and not an
   API-exposed schema.
3. Obtain separate approval to provision the two non-login capability roles and
   the server-only application login.
4. Obtain separate approval to execute the source-reviewed bootstrap.
5. Obtain separate approval to execute
   `database/supabase/fixtures/0001_synthetic_core_read_fixture.sql`. It
   inserts two clearly named `.invalid` synthetic users and two synthetic
   reports only after first refusing non-empty core tables. Never import
   `data/db.json` in this milestone.
6. Run the opt-in read probe, then later add live RLS/function tests using
   synthetic fixtures only.

## Opt-in connectivity probe

The opt-in test in `test/supabase-staging-source.test.js` is skipped by normal
`npm test`.
It runs only when an operator explicitly sets the non-secret opt-in flag
`OWNTRACE_RUN_SUPABASE_STAGING_TEST=approved` and provides the server-side
test connection through secret storage. After the separately approved
synthetic fixture has been loaded, the probe performs the repository health
query plus read-only session lookup, email lookup, own-report list/detail, and
other-owner denial checks. It writes no application rows and prints no
connection information.

Do not set `PERSISTENCE_MODE=postgres` for this probe. `server/index.js`
remains intentionally blocked from starting PostgreSQL mode.

## Rollback

The application rollback path is unchanged:

1. Keep `PERSISTENCE_MODE` unset or `json`.
2. Do not change `server/index.js` during this milestone.
3. Do not import JSON data or uploads.
4. If a disposable staging bootstrap fails, stop using that destination and
   rebuild it only after review; never copy staging state back into JSON.

JSON files and uploads remain the active source of truth until a later,
explicitly approved feature-parity, staging-validation, import, and cutover
process succeeds.
