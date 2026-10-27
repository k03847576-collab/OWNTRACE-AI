# PostgreSQL/Supabase preparation

This project still starts in JSON mode by default. No Supabase project was connected, no migration was applied, and no JSON data or uploads were imported by this preparation work.

## Current boundary

- `server/data/json-repository.js` owns JSON file loading, atomic persistence, and in-memory rollback for the existing JSON-mode API.
- `server/data/postgres-repository.js` contains a server-only, parameterized route repository and a pool wrapper. It has no live-database verification yet.
- `server/index.js` explicitly refuses `PERSISTENCE_MODE=postgres` before a pool is created. JSON remains the active default until a separately approved staging connection and functional test.
- The browser continues to call `/api`; it receives no database URL, Supabase service-role key, or direct table access.

## Local JSON mode

Keep `PERSISTENCE_MODE` unset (or set it to `json`) and run the existing application normally. The application loads its local environment file only during ordinary startup. Tests set `OWNTRACE_SKIP_ENV_FILE=true` and use temporary fixture data instead.

Create a local environment file from `.env.example` only on your machine; do not commit it. Use a long random JWT signing value and keep OAuth/database credentials only in server-side deployment secret storage.

## Tests

Run:

```powershell
npm test
npm run build
```

The test suite covers JSON repository persistence, JWT token-version invalidation, JSON-mode API behavior, organization isolation, report/asset ownership, claim duplicate and transition guards, matching redaction, transaction-local PostgreSQL context, import planning, private-image authorization, and migration-file checks. It does not connect to Supabase.

The JSON-mode security regression changes are deliberate and covered by tests: a report cannot reference another user's asset; staff organization overviews no longer return platform-wide audit records; duplicate active claims return a conflict; and terminal claim decisions cannot be changed. These rules are mirrored by the prepared PostgreSQL constraints/triggers.

## Reviewed migrations

`database/migrations/0001_owntrace_core.sql` defines the relational model, legacy-ID maps, import ledger, date-only `reports.report_date`, private-image grants, and constraints. `0002_owntrace_rls.sql` enables RLS, removes `anon`/`authenticated` table privileges, and scopes application records using transaction-local context. `0003_runtime_auth_and_policy_hardening.sql` adds narrowly scoped migration-owner `SECURITY DEFINER` routines for unauthenticated/bootstrap flows and removes forced RLS only so those routines can run; the non-owner runtime role remains subject to enabled RLS.

Use a dedicated migration owner to apply migrations. The runtime connection role must not own tables, be superuser, or have `BYPASSRLS`; it should be granted only the `owntrace_runtime` capability described by the migration. Run `database/verification.sql` afterward to review RLS, policies, grants, and ownership.

Do not apply these files to Supabase until they have been reviewed and you explicitly approve a staging migration. They are not executed by `npm test`, `npm start`, or `npm run build`.

## Connectivity and staging

The adapter validates `PERSISTENCE_MODE` and, if PostgreSQL is selected, accepts only a server-side Supabase Session Pooler URI on port 5432 with TLS required and a custom runtime-login username. `server/index.js` currently fails closed before creating a pool, so no real connection can occur during ordinary startup. It has a `healthCheck()` method, but no real connection was made during this work.

After review, the safe staging sequence is:

1. Create a disposable staging database/project and a migration-owner connection outside this repository.
2. Provision the non-owner runtime role required by the migrations; do not use a browser credential or a Supabase service-role key for normal application requests.
3. Apply reviewed migrations with the migration owner and run `database/verification.sql`.
4. Add the staging `DATABASE_URL` only to server-side secret storage, then run an explicit connection-health check.
5. Review the route-level repository against the applied staging schema, then explicitly approve a connection-health and functional test before enabling it in staging. Do not switch production or remove JSON mode without separate approval.

## Import design

`scripts/import-legacy-json.js` is dry-run-only. It requires an explicit `--source=<path>`, validates IDs and relationships, rejects non-demo records whose dependencies were excluded by the demo filter, produces only counts/identifiers, notes inferred timestamps, and refuses production or database writes.

Example for a reviewed copy of a JSON file:

```powershell
npm run db:plan-import -- --source=C:\safe-copy\db.json --dry-run
```

The import schema records `import_runs`, `legacy_id_map`, and row-level outcomes to make a future reviewed executor retry-safe and reconcilable. It never logs password hashes, reset-token hashes, OAuth hashes, claim notes, or report descriptions. It does not move uploads.

## Storage and backups

Existing `uploads/` remain local and untouched. `server/storage/private-image-access.js` defines the authorization policy for future private storage: access requires an owner, appropriately scoped staff member, administrator, or active disclosure grant. Future storage work must use a private bucket and generate a short-lived signed URL only after this backend check.

Before any migration, stop JSON writers and make a filesystem-level copy of both `data/db.json` and `uploads/` to a protected backup location. Restore by stopping the application and restoring both paths together. Do not delete the JSON store or local uploads until a staging import, reconciliation, storage migration, and recovery exercise have all been separately approved and verified.

## Still requires approval

- Applying any SQL migration to any database.
- Supplying or configuring any database connection secret.
- Enabling the prepared route-level PostgreSQL adapter, including staging schema/functional verification.
- Running an import, reconciling live destination data, or switching production persistence.
- Creating a private Supabase Storage bucket or moving any upload.
