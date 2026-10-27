# Staging follow-up 0002: identity, assets, and report-media metadata

Status: **draft only; not approved for execution.** This document and its SQL
companion propose the first follow-up after the separately applied, limited
staging bootstrap. They do not enable PostgreSQL mode, provision Storage, or
move JSON records or files.

## Verified source facts

- The active application remains JSON-backed. `server/index.js` creates
  `createJsonApplicationRepository(...)` and rejects PostgreSQL mode before a
  pool is created.
- JSON record IDs are opaque strings. The application generates many new IDs
  as UUID strings, but existing seeded and legacy IDs are not constrained to
  UUID syntax. A database migration must therefore retain them as text.
- The report-create schema accepts optional `assetId`; the JSON repository
  permits it only when the asset belongs to the authenticated report owner.
- Assets have `item`, `category`, optional `brand`, `color`, `description`,
  `privateIdentifierHash`, `ownerId`, and `createdAt`. Asset images are one
  optional private image containing a storage key, content type, and size.
- Reports preserve one primary image plus up to five ordered image paths in
  JSON mode. The current public `/uploads` route is a local-file behaviour,
  not a safe Supabase Storage policy.
- Existing private-image policy code supports report-owner, scoped staff,
  platform-admin, and unexpired disclosure-grant access. It is a source-only
  future policy, not an active Supabase Storage integration.

No JSON values, image content, user data, hashes, or credentials were used to
derive this draft.

## Identity model

The bootstrap uses UUID primary keys. Follow-up 0002 adds nullable unique
`legacy_id text` columns to `users`, `organizations`, and `reports`, plus a
mapping ledger:

- `legacy_id` preserves the external JSON/application identifier exactly.
- Database UUIDs remain internal relational keys.
- `legacy_id_map` connects source collection + legacy ID to a database UUID
  under a future import run.
- The import ledger is not a general runtime feature and has no runtime-role
  privileges.

This avoids unsafe UUID casting and lets future repository functions return
`COALESCE(legacy_id, database_uuid::text)` as the external application ID.

## Proposed assets and media model

`assets` belongs to exactly one `users` row. `reports.asset_id` is optional,
and the trigger rejects a relationship unless report and asset share the same
owner. This exactly reflects the JSON repository’s current check.

Asset ownership is immutable in this draft because JSON mode has no
asset-transfer workflow. A future approved transfer must atomically revalidate
or detach every linked report before it changes an asset owner.

Media uses three layers:

1. `media_objects` stores a private object key and validated image metadata.
2. `asset_images` gives an asset at most one image.
3. `report_images` gives a report zero to five ordered images.

`image_disclosure_grants` supports a future, time-bounded report-image access
exception. None of these rows makes an object public, creates a bucket, copies
a local file, or exposes a key in general API results.

The SQL intentionally does **not** create a generic attachment/evidence table
yet. Message attachments and ownership evidence have different authorization
and audit requirements and belong in later reviewed migrations.

## Function and permission model

The draft adds four `SECURITY DEFINER` functions with the fixed
`search_path = pg_catalog, pg_temp`; every application object is explicitly
schema-qualified:

| Function | Purpose | Sensitive values withheld |
| --- | --- | --- |
| `staging_list_assets()` | Lists only assets owned by transaction-local user context. | Private identifier hash, object key |
| `staging_create_asset(...)` | Creates a personal asset; owner derives from `app.user_id`. | Raw identifier is never accepted; stored hash is not returned |
| `staging_get_asset_image_for_proxy(text)` | Gives a Storage key only to server-side proxy code for the owner. | Key is not a browser API field |
| `staging_get_report_image_for_proxy(uuid)` | Gives a key to server proxy only after owner/staff/admin/disclosure-grant authorization. | Key, report fields, and grants remain out of list reads |

The runtime capability role receives `EXECUTE` only. It receives no direct
table, sequence, import-ledger, or Storage privilege. The `owntrace` schema
must remain outside Data API exposed schemas. The Express runtime login must
remain server-only.

`app.user_id` is a trusted request-scoped assertion only when the Express
backend sets it after validating the existing JWT, using the server-only
runtime credential. PostgreSQL allows a session holding that credential to set
custom settings, so the setting itself is **not** an authentication mechanism.
Do not expose the runtime credential to browser code, Supabase Data API, logs,
or a client-side connection; doing so would let an untrusted caller impersonate
the database user context. The proxy functions return Storage keys solely to
the server adapter, which must never return those keys to a browser.

The existing Express contract passes `privateIdentifierHash` as either `null`
when no identifier was provided, or a lowercase 64-character SHA-256 digest.
`staging_create_asset` accepts exactly those two cases and never receives,
hashes, stores, logs, or returns a raw private identifier.

## Transaction and rollback boundaries

The draft places database DDL, metadata tables, functions, grants, and the
migration marker in one transaction. If a database statement fails, PostgreSQL
rolls back that transaction.

Supabase Storage is a separate system: a database transaction cannot atomically
roll back an uploaded object. A later approved adapter must use an explicit
upload/attach/cleanup protocol:

1. authorize the actor before any upload;
2. upload to a random, non-semantic private key;
3. call an approved metadata-attach function in a database transaction;
4. delete the newly uploaded object when the database step fails; and
5. run an approved orphan-object reconciliation job before any cutover.

Existing local paths such as `/uploads/...` and private local attachment keys
must never become Supabase Storage keys. They require a separately approved
transfer manifest and file-copy verification.

## Read-only verification queries for a future approved run

Run these only after the migration itself is separately approved and executed,
using an administrator-approved read-only session:

```sql
SELECT version, checksum
FROM owntrace.schema_migrations
WHERE version IN (
  'supabase-staging-0001-core-read-api',
  'supabase-staging-0002-identity-assets-report-media'
)
ORDER BY version;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'owntrace'
  AND table_name IN (
    'assets', 'media_objects', 'asset_images', 'report_images',
    'image_disclosure_grants', 'import_runs', 'legacy_id_map',
    'import_row_results'
  )
ORDER BY table_name;

SELECT table_name, rowsecurity
FROM pg_catalog.pg_tables
WHERE schemaname = 'owntrace'
  AND tablename IN ('assets', 'media_objects', 'asset_images', 'report_images');

SELECT routine_name, security_type
FROM information_schema.routines
WHERE routine_schema = 'owntrace'
  AND routine_name IN (
    'staging_list_assets',
    'staging_create_asset',
    'staging_get_asset_image_for_proxy',
    'staging_get_report_image_for_proxy'
  )
ORDER BY routine_name;

SELECT grantee, routine_name, privilege_type
FROM information_schema.routine_privileges
WHERE specific_schema = 'owntrace'
  AND grantee IN ('PUBLIC', 'owntrace_runtime')
  AND routine_name IN (
    'staging_list_assets',
    'staging_create_asset',
    'staging_get_asset_image_for_proxy',
    'staging_get_report_image_for_proxy'
  )
ORDER BY routine_name, grantee;
```

Expected result: the new tables exist with RLS enabled; only
`owntrace_runtime` has `EXECUTE` on the four new runtime functions; `PUBLIC`
has no `EXECUTE`; and no direct table grants are introduced. These catalog
queries do not inspect application rows.

## Required follow-up tests

Before any runtime enablement, add and run tests against a disposable staging
database using only synthetic data:

- a non-UUID external/legacy ID survives user, organization, asset, and report
  mapping without casting;
- an asset cannot be linked to another owner’s report;
- runtime cannot directly select, insert, update, or delete the new tables;
- `staging_list_assets` returns only the context user’s assets and omits hashes
  and storage keys;
- the asset proxy authorization denies a different user and non-user role;
- report proxy authorization checks owner, scoped staff, admin, expired/revoked
  grant, and unrelated user cases;
- an invalid content type, an over-5-MB metadata value, or invalid asset input
  rolls back its database transaction;
- `staging_create_asset` accepts only a `NULL` private-identifier hash or an
  exact lowercase SHA-256 digest, and rejects uppercase, short, malformed, or
  raw-identifier input without creating an asset row;
- existing JSON-mode tests still pass, including report creation with owned
  assets and private local-media access;
- an object-upload/metadata-attach failure leaves no linked database media row
  and is collected by the approved orphan-cleanup process.
- concurrent report-image attachment chooses a distinct slot, never creates a
  sixth image, and returns a retryable conflict (not a silent reorder) when a
  competing request claims the same slot.
- an import retry resumes the existing checksum-bound run; a conflicting
  legacy-ID mapping or an attempt to reopen a completed run fails without
  overwriting a prior mapping.

## Unresolved decisions and blockers

1. **Report-image access change:** local report images are currently served
   from a public static path. The draft chooses private-by-default Supabase
   metadata. Product approval is needed before changing that delivery model.
2. **Storage implementation:** bucket name, server-side credential mechanism,
   object-key prefix convention, proxy response limits, and orphan cleanup need
   separate Storage approval. This draft creates no bucket or policy.
3. **Import mapping and retry:** a future importer must create one run per
   source checksum and staging environment, lock that run while it resumes,
   and reuse its ID after a failure. It may insert a mapping once, or read and
   compare an existing mapping for an exact match; it must fail on any mismatch
   and never use `ON CONFLICT DO UPDATE` to rewrite IDs. Completed runs cannot
   be reopened. Records with absent or unparseable `createdAt` must be rejected
   or explicitly timestamp-inferred and recorded as such; they must never be
   silently replaced with the import time. No importer is created here.
4. **Membership import:** JSON users carry a single `orgId`, while PostgreSQL
   uses memberships. A future importer must resolve the organization through
   its legacy-ID mapping before it creates a membership; it must not treat an
   arbitrary JSON `orgId` as a UUID. Manager semantics and multi-organization
   migration rules remain a separate design decision.
5. **Application enablement:** `server/index.js` must remain PostgreSQL-blocked
   until repository methods, a Storage adapter, live least-privilege tests,
   data reconciliation, and a rollback rehearsal are approved.
