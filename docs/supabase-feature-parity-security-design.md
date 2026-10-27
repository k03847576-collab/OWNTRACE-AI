# Supabase feature-parity and security design

## Status and scope

**Design only — not approved for execution.** This document proposes a
separately reviewed Supabase migration path from the current JSON-backed
application. It does not authorize a database connection, a migration, a
Storage-bucket change, an import, or a persistence-mode change.

The numbered files in `database/migrations/` are the baseline. The older
`database/schema.sql` is not part of this design because it diverges from the
numbered migration model. No existing migration should be edited in place:
corrections must be made by later, reviewed migrations.

The proposed names below are planning identifiers, not files to execute:

1. `0004_supabase_runtime_least_privilege_and_auth_corrections.sql`
2. `0005_feature_parity_messages_confirmations_and_private_evidence.sql`
3. `0006_private_storage_metadata_and_access_contracts.sql`
4. `0007_runtime_function_api_and_rls_replacement.sql`

These files have intentionally **not** been created in this phase. Their
contents depend on approval of the role-provisioning and storage-signing
decisions in this document. Creating executable SQL first would make an
accidental application more likely and could falsely suggest that the design
has been tested on Supabase.

## Verified source baseline

- JSON remains the default in `server/config/persistence.js`, and
  `server/index.js` fails before creating a PostgreSQL pool if PostgreSQL mode
  is selected. JSON is therefore the only active repository by source.
- `0001_owntrace_core.sql` defines the current relational baseline: identity,
  organizations/memberships, assets, reports, report images, disclosure
  grants, claims, notifications, handovers, audit records, password resets,
  OAuth exchanges, and import-ledger tables.
- `0002_owntrace_rls.sql` defines table-level RLS, but its policies were
  designed around direct table access and it unconditionally references the
  Supabase roles `anon` and `authenticated`.
- `0003_runtime_auth_and_policy_hardening.sql` adds authentication and a
  simplified claim-review `SECURITY DEFINER` API. It does not implement the
  current structured ownership checklist, messages, confirmation history, or
  private asset/message storage.
- `server/data/postgres-repository.js` has all contract method names, but many
  deliberately fail closed. Contract presence is not feature parity.
- JSON behavior is the source of truth for current feature semantics. It keeps
  messages, confirmation history, notification targets, private claim evidence,
  and local attachment metadata in the JSON store.

No claim is made here about objects, roles, extensions, or data in a Supabase
project. This review did not connect to one.

## Feature-parity matrix

The table records source-level status only. **Partial** means an implementation
exists but does not preserve all current behavior or has a security-model
conflict. **Fail closed** means the PostgreSQL method intentionally rejects the
operation rather than silently weaken it.

| Repository method(s) / feature | Current JSON behavior | PostgreSQL source status | Required parity work |
| --- | --- | --- | --- |
| `healthCheck`, `close` | JSON reports healthy; no remote connection | Methods exist | Exercise only against an approved disposable target later. |
| `getSessionUser`, `findUserByEmail`, `findUserByGoogleSub` | JWT-session lookup and password/Google identity lookup | Uses 0003 auth functions; unverified live | Add staging tests for return shapes, RLS/function ownership, and token-version invalidation. |
| `createSignup`, `createGoogleUser`, `linkGoogleAccount`, `changePassword` | JSON atomically changes identity and audit metadata | Uses 0003 auth functions; partial | Correct OAuth binding/return alias issues, cap inputs at DB boundary, and test uniqueness and audit behavior. |
| `consumePasswordReset`, `issuePasswordReset` | One-time, expiry-bound reset state | Direct/function mix; partial | Use narrowly scoped functions only; retain one-time consumption and admin-only issuance. |
| `createOAuthExchange`, `consumeOAuthExchange` | Hashed, short-lived one-time exchange; link flow requires current user | Partial | Enforce expiry bounds, user/Google-subject relationship, correct `google_sub` mapping, one-time locking, and no caller-supplied identity authority. |
| `listReports`, `getReport` | Owner/staff/admin scoped; user responses redact found-item details | Direct `SELECT` through RLS; partial | Replace runtime direct reads with safe projections/functions; preserve redaction and demo-listing behavior. |
| `createReport` | Owner is derived from authenticated actor; asset ownership verified; report images handled separately | Direct DML; no PostgreSQL image write | Function must set owner itself, lock/verify asset ownership, create audit, and handle metadata only after private-storage workflow succeeds. |
| `updateOwnReport` | Owner-only, limited fields/states, blocked by controlling claims, audited | Explicitly unavailable | Add an owner-only function with field allowlist, editable-state checks, controlling-claim lock/check, audit, and safe projection. |
| `updateReportStatus` | Staff/admin-only transition graph; controlling claims block generic updates; notification/audit atomic | Direct `UPDATE`, only checks known status | Replace with a transition function that locks report and relevant claims, validates the exact shared graph, emits a target-bearing notification, and writes an audit event. |
| `listMatchReports` | Customer matching sees own lost reports plus redacted found candidates; staff/admin scopes differ | Delegates to `listReports`; incomplete | Add purpose-specific matching projection. It must not use broad report reads or expose found-owner/private fields. |
| `createClaim` | Locks eligibility semantically: owner/lost-found pair, claimable lost state, active-duplicate prevention, lost report becomes `Verification Required`, audit atomic | Direct inserts/updates; partial | Function must enforce the same checks under row locks, rely on the partial duplicate index as defense-in-depth, and create report/audit effects atomically. |
| `listAssets`, `createAsset` | Owner-only inventory; private identifier hash never returned | Direct table queries/inserts; image omitted | Use owner-scoped functions and safe projection. Add a separate one-to-one private asset-image record. |
| `getAssetImage` | Owner-only authenticated private image retrieval | Explicitly fail closed | Add private-media metadata, authorization function, storage adapter, signed URL/proxy policy, and tests. |
| `listNotifications`, `markNotificationRead` | Owner-only records including navigation target metadata | Read/update exists, but target is absent from schema/mapper | Add a constrained `target` field and owner-only read/mark functions. Validate target shape server-side; never let callers choose another user. |
| `listCustomerConversations`, `listAdminConversations`, `listReportMessages` | Report-scoped chronological conversations; customer owns report; administrators see owner context only | Explicitly fail closed | Add `report_messages`, safe conversation functions, safe projections, participant authorization, unread counts, and no staff conversation access. |
| `sendReportMessage`, `markReportMessagesRead` | Admin-to-owner and owner-to-admin only; bounded body, duplicate protection, notification/audit in same transaction | Explicitly fail closed | Add two narrow write functions plus mark-read function. Derive sender/recipient from verified context; lock for duplicate-window checks. |
| `getMessageAttachment` | Only report owner or administrator can retrieve a private attachment | Explicitly fail closed | Add attachment metadata, participant authorization, and short-lived signed URL/proxy support. |
| `listMatchVerifications`, `createMatchVerification`, `respondMatchVerification`, `reviewMatchVerification` | Admin request, owner-only response, append-only status history, re-request control, no automatic claim/report approval | Explicitly fail closed | Add verification and event tables; use four narrow functions with locks, status constraints, notification targets, and metadata-only audits. |
| `getOrganizationOverview`, `getAdminOverview` | Staff sees only its organization and a minimal claim queue; admin sees broader safe summaries; private evidence/note omitted | Direct multi-table reads; partial | Return pre-redacted projections from functions. Filter audit visibility and never return private evidence, note text, attachment keys, hashes, or internal IDs unnecessarily. |
| `getAdminClaimPrivateNote` | Admin-only; audit must persist before note is returned | Explicitly fail closed | Function must check current actor is platform admin, write an admin-only metadata audit event first in its transaction, then return note text. Any error returns no note. |
| `reviewClaim` | Staff/admin scoped to found-report organization; only current terminal decisions; approval requires full private checklist; status/report/notification/audit atomic | Explicitly fail closed; 0003 function is weaker | Add one ownership-review function and a private one-to-one evidence record. It must reject new `Additional Evidence Requested`, allow only legacy evidence claims to finalize, and never allow disputed claims to be generically approved. |
| `createHandover` | Scoped staff/admin action, report custody update and audit atomic | Direct DML; partial | Add a scoped function that locks report, inserts handover, updates custody, and audits atomically. |
| `updateAdminUser`, `createOrganization`, `updateOrganization` | Platform-admin-only changes; prevents self-demotion and removal of final admin | Direct DML; partial | Add admin-only functions which perform all validation, membership writes, and audit changes atomically. |

## Corrections required before a Supabase bootstrap

### Migration 0001 corrections, made only by a later migration

`0001` grants `SELECT, INSERT, UPDATE, DELETE` on every table and default
table privileges to `owntrace_runtime`. That broad access conflicts with the
current function-based authorization decision. A follow-up migration must:

1. Revoke all table and sequence privileges from `owntrace_runtime`, including
   default privileges that would grant future table access.
2. Retain only schema `USAGE` where required to invoke explicitly granted
   functions.
3. Revoke `EXECUTE` on all owntrace functions from `PUBLIC` before granting
   only approved function signatures to `owntrace_runtime`.
4. Make the migration/function owner, not the runtime login/capability role,
   the owner of tables and `SECURITY DEFINER` functions.

No normal runtime operation should depend on direct table DML after this
correction. The existing PostgreSQL repository must be converted from direct
queries to narrowly scoped function calls before PostgreSQL is enabled.

### Migration 0002 corrections, made only by a later migration

1. Replace the two unconditional `REVOKE ... FROM anon, authenticated`
   statements with a review-approved role-existence guard. It must skip absent
   roles, safely quote the role name, and preserve the same revocation when a
   role exists.
2. Do not rely on `reports_update_scoped` or `claims_review_scoped` for
   workflow validation. Their current broad update scope can bypass report and
   claim transition rules if direct DML remains available.
3. Keep RLS enabled as defense in depth, but make the runtime role unable to
   access private tables directly. New functions must perform their own
   actor/organization checks and return only their intended projection.
4. Add explicit policy/function treatment for new private tables. No RLS
   policy may expose ownership-verification evidence, private notes, message
   attachments, asset-image metadata, or admin-only audits to a customer or
   unrelated organization.

### Migration 0003 corrections, made only by a later migration

1. Replace `review_claim(p_claim_id, p_status)` with a function that accepts
   structured, validated checklist inputs and enforces the current JSON claim
   transition model. It must not retain `Additional Evidence Requested` as a
   new decision option.
2. Correct the OAuth consume return alias mismatch: the function currently
   returns `google_sub_user`, while the repository mapper reads `google_sub`.
3. Bind OAuth exchange creation to a real target user and an already verified
   Google subject. Enforce `expires_at > now()` and an upper bound matching the
   server policy (currently two minutes); reject invalid flow/return paths.
   For sign-in, require the target user to have the supplied Google subject.
   For account linking, require the consuming authenticated user to equal the
   stored target user, then let the separate link function enforce uniqueness.
4. Preserve fixed `search_path` and use schema-qualified object references in
   all new functions, even where the existing functions rely on the search
   path. All function inputs must be length/type/status validated inside the
   function as well as at the HTTP boundary.

## Proposed migration design

### 0004 — runtime least privilege and authentication corrections

**Prerequisite:** a Supabase administrator confirms that a dedicated
non-login `owntrace_function_owner` capability role and a non-owner runtime
login/capability arrangement are permissible for the intended Supabase plan.
The migration must not silently create or alter an existing role with unknown
attributes. Role provisioning and inspection remain administrator-owned,
separate review steps.

The migration would:

- replace broad runtime grants with function-only access;
- replace optional Supabase-role revokes with a portable conditional block;
- redefine the OAuth functions with expiry and subject-binding checks;
- redefine safe identity lookup/authentication functions with explicit return
  names matching the repository mapper;
- revoke public execution and grant only reviewed signatures to
  `owntrace_runtime`;
- record a new migration-history version only after its complete transaction
  succeeds.

It must not grant superuser, `CREATEDB`, `CREATEROLE`, `BYPASSRLS`, public
schema `CREATE`, table ownership, or unrestricted Storage access to the
runtime role.

### 0005 — parity entities: messages, confirmations, private evidence, targets

This migration would create or extend the following relational records.

| Record | Required fields and constraints | Required indexes |
| --- | --- | --- |
| `owntrace.claim_ownership_verifications` | One row per claim (`claim_id` unique FK); reviewer FK; three required boolean checks; `proof_reference`; `proof_not_required`; `reviewer_note`; `recorded_at`. Check proof reference is present unless not-applicable is true, and reviewer note has the approved minimum length. | `claim_id` primary/unique; reviewer/time review index if the admin UI needs it. |
| `owntrace.report_messages` | UUID PK, optional legacy ID unique, report FK, sender FK, nullable recipient-user FK, sender/recipient role checks, bounded nonempty-or-has-attachment body, `created_at`, nullable `read_at`. Check exactly admin-to-owner or owner-to-admin directions; no staff-to-customer mode. | `(report_id, created_at, id)`; unread recipient query; sender/report/recent-message lookup. |
| `owntrace.message_attachments` | UUID PK, message FK unique, media-object FK unique, created timestamp. Exactly one attachment per current JSON message. | `message_id`, `media_object_id` unique. |
| `owntrace.match_verifications` | UUID PK, optional legacy ID unique, distinct lost/found report FKs, owner FK, requested-by FK, optional reviewed-by FK, status, nullable response, requested/responded/reviewed timestamps. Checks make status/response/timestamps consistent. | Partial unique index for one pending request per `(lost_report_id, found_report_id, owner_id)`; owner/status/time and reviewer/status/time queue indexes. |
| `owntrace.match_verification_events` | UUID PK, verification FK, actor FK nullable only for an explicitly documented system event, status, optional response, occurred timestamp. Insert-only event history. | `(verification_id, occurred_at, id)`. |
| `owntrace.notifications` extension | Add nullable `target jsonb` with a shape check requiring an object when present. Writers may use only `report`, `conversation`, and `match_verification` target types with validated identifiers. | Existing `(user_id, created_at)` is retained; add a targeted lookup index only if a real query needs it. |
| `owntrace.audit_logs` extension | Add a constrained `visibility` value (`admin_only` or `organization`) and optional message/verification references only if audit queries need foreign keys. Store review method/status, never note/evidence/attachment content. | Visibility/time indexes only after query-plan review. |

`match_candidates` must not be used as the authorization source for a customer
confirmation. The live JSON workflow derives candidate eligibility from the
current report pair. The request function must re-check lost/found types,
current statuses, ownership, and candidate eligibility under lock.

The verification-status domain must match the JSON workflow:

- `Pending customer confirmation`
- `Confirmed by customer`
- `Rejected by customer`
- `Help requested by customer`
- `Admin reviewed`

A customer response changes only a verification row/event, notifications, and
an audit event. It must never approve a claim, mark a report recovered, or
grant an image disclosure.

### 0006 — private media metadata and storage contract

Create a generic private metadata row, for example `owntrace.private_media`,
rather than placing object keys in report/message/asset API projections. It
should include:

- UUID PK and optional legacy ID;
- immutable private bucket name and random object key, both unique as a pair;
- purpose constrained to `report_image`, `asset_image`, or
  `message_attachment`;
- validated JPEG/PNG/WebP content type; size no greater than 5 MiB; optional
  server-calculated content digest; creator FK; created timestamp;
- pending/active/deleted state to support compensating work if an object upload
  or database finalization fails.

Link this metadata as follows:

- retain/extend `report_images` with a unique media FK;
- add an `asset_images` table with a unique asset FK because current JSON
  supports one private asset image;
- link `message_attachments` to `private_media`.

Do not copy current local path strings into permanent database object keys.
They require a separately reviewed manifest and upload process.

### 0007 — runtime function API and RLS replacement

This migration would create all ordinary runtime operations as narrowly scoped
`SECURITY DEFINER` functions, drop/replace direct-DML RLS policies that make
workflow bypass possible, and grant `EXECUTE` only on the approved signatures.
It must be applied only after the preceding schema exists and role ownership is
verified.

Each function must have all of the following:

- trusted function owner, never the runtime role;
- `SECURITY DEFINER` only where direct RLS cannot safely express the atomic
  invariant;
- `SET search_path = owntrace, pg_temp` and schema-qualified tables/functions;
- parameterized invocation from the repository;
- a context actor derived from server-validated JWT/session identity, never an
  HTTP-supplied owner, reviewer, organization, or recipient ID;
- bounded input validation and an explicit return projection;
- `REVOKE ALL ... FROM PUBLIC` plus an explicit `GRANT EXECUTE` to the runtime
  capability only;
- row locks for read-validate-write workflows; any exception rolls back the
  entire function call.

## Required database function contracts

| Function family | Required authorization and atomic work |
| --- | --- |
| Identity/auth | Resolve only a valid user/token version; sign up; Google signup/link; change/consume password reset; create/consume OAuth exchange. Functions must not expose a password hash to an ordinary list/overview path. |
| Report list/detail/create/edit | Return a role-specific projection. Create/edit derives owner from context, validates asset ownership, preserves date-only `report_date`, rejects a controlling claim during edit, and writes an audit record. |
| Report transition | Locks the report and controlling claims; validates the exact shared status graph; only staff scoped to the found report organization or platform admin may transition; creates notification target/audit together. |
| Matching projection and claim creation | Returns customer-redacted found candidates. Claim creation locks both reports, checks actor owns the lost report, enforces the eligible lost statuses and duplicate rule, changes the lost report to `Verification Required`, and audits atomically. |
| Asset and media access | List/create assets only for owner; create/read media metadata only after private object handling; issue a storage authorization result only for the owning user. |
| Admin/customer messages | List and read only the report owner or administrator. Send functions derive sender/recipient, validate 0–1500-character body with an allowed attachment, lock for duplicate-window enforcement, insert notification targets and metadata-only audits atomically. Mark-read changes only opposite-party unread records. |
| Match confirmations | Request: administrator only, lost-owner/pair eligibility and re-request lock. Respond: exact owner only, pending state only. Review: administrator only and response state only. All write status-history events and audit/notification records in the same transaction; none alters claim/report ownership state. |
| Claim review and private-note read | Review locks claim/found/lost records; authorizes scoped staff or admin; accepts only `Approved for Collection`, `Rejected`, or `Disputed` for new actions; accepts finalization of legacy evidence requests; stores private evidence; updates linked report; sends the same notification behavior as JSON; audits a non-sensitive review method. Private-note function is admin-only and writes a successful admin-only access audit before returning a note. |
| Handover/admin management | Scoped handover locks report and updates custody/audit. Platform-admin user/organization functions enforce final-admin/self-demotion/membership rules atomically. |
| Notification list/read | User may list/mark only own notifications. Target metadata is returned only to the intended user and contains no sensitive item detail. |

## Role, context, and RLS model

### Proposed roles

- **Migration identity:** administrator-approved Supabase identity used only to
  apply reviewed staging migrations. Exact privileges must be verified before
  use.
- **`owntrace_function_owner`:** dedicated non-login owner of tables and
  approved security-definer functions, if Supabase permits this model for the
  chosen project. Its role attributes and ownership must be reviewed out of
  band; it is never an application login.
- **`owntrace_runtime`:** non-login capability role. The application login is
  a separately provisioned member. It must not own tables/functions, be
  superuser, have `BYPASSRLS`, `CREATEDB`, `CREATEROLE`, replication, or public
  schema `CREATE`.

If Supabase does not permit the exact ownership/member arrangement, stop and
redesign with the project administrator rather than weakening the runtime
role.

### Context rules

The Express server must continue deriving `actor.databaseId` from its verified
JWT/session lookup. It may set a transaction-local user context only from that
value. New functions must re-check the current user, role, and memberships
from owntrace tables; they must not accept a user ID, role, organization ID,
or recipient ID as authority from the client.

RLS remains enabled on application tables as defense in depth. Runtime table
privileges are removed, so functions are the ordinary access path. Function
owners require `NO FORCE ROW LEVEL SECURITY` only where a reviewed function
must perform a privileged atomic operation; every such function must perform
equivalent explicit authorization checks before reading or changing a row.

## Private Supabase Storage model

### Bucket and object handling

Create one private bucket, provisionally named `owntrace-private-v1`. It must
not be public, must not be browser-listable, and must not be exposed through a
static `/uploads` path. The browser never receives a bucket credential,
runtime database credential, service-role secret, object key, or raw storage
policy bypass.

The server-side upload sequence should be:

1. Authenticate actor and validate request ownership/role before accepting an
   upload.
2. Validate JPEG/PNG/WebP MIME and magic bytes, size at most 5 MiB, and create
   a random storage key independent of an item/report name.
3. Create a pending metadata row through a narrow database function.
4. Upload through a reviewed server-only Storage adapter.
5. Finalize metadata/linkage through a transaction function. If either side
   fails, mark/delete the pending metadata and delete the uploaded object where
   possible; record no public URL. A scheduled orphan review is needed because
   database and Storage operations are not a single ACID transaction.

Downloads must first call a server endpoint/function that checks metadata and
authorization. It may return a short-lived signed URL (recommend no more than
five minutes) or proxy the object. Signed URLs must not appear in notifications,
audits, report responses, or logs.

### Required privacy scopes

| Object type | Authorized read scope |
| --- | --- |
| Asset image | Exact asset owner only, matching the current JSON route. |
| Message attachment | Exact report owner or platform administrator participating in that report conversation. No staff access unless separately approved. |
| Report image | Report owner, platform administrator, staff in the report organization, or a nonexpired explicit disclosure grant. A customer candidate does not obtain access merely because a match exists. |
| Ownership evidence/private note | No Storage object or API projection may be customer-readable. Reviewer evidence and proof references require an explicitly approved private-evidence access workflow; current default should be no direct read API for staff and audited admin-only access for claim note text. |

Using a broad Supabase service-role key to sign every object is a material
security decision. If that is the only available signing mechanism, keep it
in server-side secret storage, isolate it in a minimal Storage adapter, never
send it to the browser, and obtain explicit approval. A project-specific,
least-privilege signing alternative is preferred if Supabase supports it for
the selected project.

## Import design

### Planner changes proposed, not implemented in this phase

`server/import/legacy-import.js` currently plans only the historical core
collections. It must be extended to include `messages` and
`matchVerifications` and to account for their related media/history without
printing private content. The dry-run output must remain counts, IDs, mapping
status, validation codes, and timestamp-inference counts only.

New planner validation should check:

- message report/sender/recipient references and allowed role direction;
- attachment metadata shape, content type/size, and a separately supplied
  file-manifest entry — never the local file contents;
- match verification lost/found/owner/requester/reviewer references;
- allowed verification status/response/timestamp consistency;
- history ordering and equivalence to its final verification status;
- notification-target shape/references;
- claim verification/evidence structure without emitting its private text;
- demo-filter closure for all new foreign-key relationships.

### Dependency order for a future executor

1. Stop JSON writers during an approved maintenance window; make a protected
   filesystem backup of JSON and all upload roots first.
2. Generate a dry-run plan from a reviewed copy, validate its checksum, and
   store only plan metadata in an approved staging import run.
3. Import organizations, users, and memberships; preserve bcrypt password
   hashes exactly and map legacy IDs to UUIDs.
4. Import assets, reports with date-only values, and safe metadata. Do not
   import path strings as storage keys.
5. Upload a reviewed media manifest to the private bucket and create/finalize
   report/asset/media metadata with mapping records. This is a separate,
   resumable stage.
6. Import claims, then private verification records where available, followed
   by notifications/targets, handovers, and sanitized audit metadata.
7. Import report messages, media attachments, match verifications, and their
   ordered event history after their referenced users/reports/media exist.
8. Do not import active password-reset or OAuth exchange hashes by default.
   Their short lifetime makes invalidation safer; any exception requires an
   explicit security decision.
9. Reconcile source versus destination counts, all legacy-ID mappings,
   status distributions, notification counts, message/verification event
   counts, media manifest totals, and sampled authorization/redaction checks.

The executor must use import-run/checksum locking, `legacy_id_map`, and
row-level results for resumability. Repeating the same source checksum must be
idempotent; a changed source requires a new plan and review. Duplicate data is
not silently merged based on human-readable report references.

### Backup, recovery, and rollback

- Keep JSON and all upload roots authoritative until staging parity and a
  restore rehearsal pass.
- Preserve a read-only backup and manifest before every approved import test.
- Rollback before cutover means leave `PERSISTENCE_MODE=json` and discard or
  rebuild the disposable staging destination; do not back-propagate staging
  writes to JSON automatically.
- Production cutover requires a separately approved maintenance plan,
  restoration drill, reconciliation record, and a decision for writes made
  after the migration snapshot.

## Test plan

### Source/static tests (safe before a database exists)

- Extend repository-contract tests so a method that merely throws fail-closed
  is not marked feature-complete.
- Add synthetic import-planner fixtures for messages, message attachments,
  confirmation histories, notification targets, demo filtering, missing FKs,
  duplicate IDs, and no-private-text output.
- Add migration-source checks for revoked runtime DML/default privileges,
  no public function execution, safe function search paths, required indexes,
  optional-role portability, and storage bucket privacy declarations.
- Keep current JSON regression tests for messages, ownership evidence, match
  responses, attachment authorization, notification navigation, and rollback.

### Disposable local PostgreSQL tests

Only after explicit approval to use a disposable local database:

- apply the approved migrations from an empty database;
- create synthetic users/organizations through approved functions;
- test runtime role cannot directly select/insert/update/delete protected
  tables, alter `app.*` context into another user's access, read migration
  metadata, or execute non-granted functions;
- test each function's allowed and denied paths, transaction rollback,
  uniqueness races, report/claim transitions, legacy evidence finalization,
  disputed-claim protection, and private-note audit fail-closed behavior;
- inspect RLS/grants/function ownership using read-only verification queries.

### Disposable Supabase staging tests

Only after explicit approval for a staging project:

- repeat the local authorization/function tests against the actual Session
  Pooler runtime login and migration identity;
- verify private bucket configuration and that direct anonymous/public object
  reads/lists fail;
- verify signed URLs/proxy authorization for every media scope and expiry;
- test message/confirmation privacy across unrelated users and organizations;
- run a synthetic import and reconciliation, then a restore/rollback exercise;
- run the application repository parity suite against staging. Mocked pool
  tests are not evidence that live Supabase RLS or Storage policy is correct.

## Ordered implementation and approval gates

1. **Approve design decisions:** role feasibility, function owner, storage
   signer, private-evidence access, and whether managers remain separate from
   staff in every function.
2. **Source implementation:** add the dry-run planner support and synthetic
   tests; add new migration files as proposals; refactor PostgreSQL repository
   methods to remain fail-closed until their function contracts exist.
3. **Static review:** review every new SQL function, grant, RLS policy, and
   repository response shape. No connection at this point.
4. **Local disposable test approval:** execute only against the confirmed
   local test database, then resolve failures before any Supabase action.
5. **Supabase staging approval:** provision roles/bucket, apply reviewed
   migrations, run verification and synthetic parity tests.
6. **Import approval:** make backups, run dry-run/reconciliation, import only
   into staging, and perform restore testing.
7. **Separate cutover approval:** enable PostgreSQL only after all acceptance
   evidence is reviewed. JSON remains the rollback source until then.

## Current blockers

1. The PostgreSQL repository is not feature complete and several method names
   intentionally fail closed.
2. The broad runtime grants and direct-DML model must be replaced before a
   runtime login is allowed.
3. Existing 0002 optional-role portability and RLS workflow bypasses require
   correction migrations.
4. Existing 0003 claim review and OAuth functions do not preserve current JSON
   security behavior.
5. No approved function-owner/runtime-role arrangement has been verified on
   the intended Supabase project.
6. No private Storage bucket, signing mechanism, metadata schema, or staging
   test exists.
7. The import planner lacks the current messages, confirmation history,
   notification-target, private-media, and ownership-evidence mappings.
8. No migration/function/RLS/Storage behavior has been tested against a live
   PostgreSQL or Supabase staging target in this phase.

The safe immediate next step is **review and approve the decisions in the
"Role, context, and RLS model" and "Private Supabase Storage model" sections**.
Only then should executable migration proposals and dry-run planner extensions
be implemented and statically reviewed. PostgreSQL runtime mode must remain
disabled throughout that source work.
