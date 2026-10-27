# Supabase parity plan: messaging and customer match confirmation

## Status and scope

This document is planning only. JSON remains the active persistence mode, and
`server/index.js` continues to reject PostgreSQL runtime selection before a
pool can be created. No SQL in this document has been executed, and it does
not authorize a Supabase connection, schema change, import, or cutover.

The JSON implementation now persists the following additional entities:

- `messages`: report-scoped text conversations between an administrator and
  the report owner; each record has sender/recipient roles, timestamps, and an
  optional read timestamp.
- `matchVerifications`: a request from an administrator to the owner of a
  lost report about one possible lost/found pair, with status history, a
  customer response, and a separate administrator-review timestamp.

Current JSON collections also include users, organizations, assets, reports,
claims, notifications, audits, handovers, password resets, and OAuth
exchanges. Existing report IDs, claims, dates, ownership, password hashes,
and audit data remain the source data for a future import.

JSON reports can now retain up to five local upload paths in `images`, with
the legacy `image` field retained as the first-image compatibility path. The
current JSON server exposes its local upload directory as static files; those
paths are not a private-object authorization system and must not be treated
as suitable for sensitive evidence. A later Supabase import must use a
reviewed file manifest and a private Storage bucket rather than copying the
public local paths into database rows.

## PostgreSQL readiness gap

The current `PostgresRepository` implements the new route-level methods only
as explicit fail-closed errors. This is intentional: the reviewed PostgreSQL
schema and security-definer function design do not yet contain the tables,
RLS policies, grants, or authorization functions required for these features.
It must not be represented as runtime-ready merely because the method names
exist.

The existing `0001` core migration creates reports, claims, notifications,
audit logs, `match_candidates`, and related legacy-ID structures, but it does
not provide message or customer-confirmation records. `match_candidates` must
not be treated as an authorization record without a separately reviewed
contract: the active application matching algorithm is conservative and
derives candidate pairs from report data at request time.

Known blockers remain before any Supabase execution:

1. Resolve and approve the previously identified `0002`/`0003` RLS,
   optional-role portability, staff-query, and security-definer hardening
   issues.
2. Define reviewed, narrowly scoped function contracts for every ordinary
   runtime write; do not grant broad table DML to the runtime role.
3. Add a separate Supabase follow-up migration for messages and
   match-verification records. Preserve the already-applied local migration
   history; do not reuse local execution history as Supabase history.
4. Add a private-object Supabase Storage design with signed URLs and a
   server-side authorization check before enabling PostgreSQL uploads.
5. Implement and test PostgreSQL repository parity against a disposable,
   separately approved staging database.

## Proposed separate schema work for review

The follow-up migration should be reviewed with the function-owner, runtime
role, and RLS design as one unit. It should add the following conceptual
records, foreign keys, constraints, and indexes (not direct runtime table
grants):

### Report messages

- A `report_messages` table referencing the report, sender user, and (when a
  customer is the recipient) owner user.
- A constrained `sender_role`/`recipient_role` pair: administrator to owner,
  or owner to administrator. Do not model staff-to-customer messaging unless
  a separate policy is approved.
- A nonempty bounded message body, `created_at`, and nullable `read_at`.
- Indexes for `(report_id, created_at)` and recipient unread-message lookup.
- A deduplication strategy matching the JSON behavior: reject an identical
  sender/report/body repeat within a short, documented time window. This can
  be enforced in a transaction function rather than by a fragile global
  uniqueness constraint.

### Customer match confirmations

- A `match_verifications` table referencing one lost report, one found report,
  the lost-report owner, requesting administrator, and optional reviewing
  administrator.
- Constraints that the two report IDs differ and that the request status,
  response, and timestamps are internally consistent.
- An append-only `match_verification_events` history table, or an equivalent
  audited event design. Do not expose actor IDs or found-item identifiers to
  the customer response API.
- A partial uniqueness rule preventing more than one pending request for the
  same lost report, found report, and owner.
- Indexes for owner pending requests and administrator review queues.

## Required database function contracts

The dedicated non-login function-owner role should own narrowly scoped
`SECURITY DEFINER` functions with a fixed safe `search_path`. The runtime role
receives only `EXECUTE`; it should not receive broad `SELECT`, `INSERT`,
`UPDATE`, or `DELETE` on the new tables.

Required functions, subject to a separate authorization review:

1. List an owner’s report conversations. It verifies the JWT-derived runtime
   actor against the stored report owner and returns only safe report/message
   fields.
2. List a report conversation for an administrator. It verifies administrator
   role and returns the owner context only to that administrator.
3. Send an administrator message. It verifies report ownership, owner role,
   body bounds, deduplication, notification creation, and metadata-only audit
   insertion atomically.
4. Send an owner reply. It verifies owner/report equality, creates the admin
   notification set, and audits metadata atomically.
5. Mark only the opposite party’s unread messages as read for an authorized
   conversation actor.
6. Request customer confirmation. It verifies administrator authority, exact
   lost/found types, current candidate eligibility, lost-report ownership,
   pending-request uniqueness, and explicit re-request intent.
7. Record an owner response. It verifies the request owner, pending status,
   current eligibility, one-time state transition, audit, and admin
   notification atomically. It must never update claims or report status.
8. Mark a customer response reviewed. It verifies administrator authority and
   only changes review metadata/status; claim and collection decisions remain
   separate functions.

Each function needs a `PUBLIC` execute revoke, an explicit runtime execute
grant, fixed search path, parameterized SQL, owner/RLS checks that do not rely
on frontend identifiers, and tests for both positive and denied calls.

## Migration and import sequence

1. Preserve a read-only backup of the JSON store and uploads, calculate a
   manifest/counts, and keep JSON authoritative.
2. Create a disposable staging Supabase project only after the migration
   source, roles, and functions have been reviewed and approved.
3. Apply a separately reviewed Supabase bootstrap sequence. It must record
   its own migration history and not assume the local PostgreSQL history has
   run there.
4. Apply the approved RLS/function hardening sequence and the new parity
   migration. Verify role ownership, grants, policies, extension placement,
   functions, and indexes with read-only checks.
5. Run synthetic integration tests using a staging-only data set. Test tenant
   boundaries, customer privacy, audit behavior, duplicate protection,
   transaction rollback, and signed-image authorization.
6. Produce an import plan from JSON that maps legacy IDs first, then imports
   organizations, users (including existing bcrypt hashes), assets, reports
   with date-only values and an image-object mapping, claims, notifications, audits, handovers, password
   reset/exchange records only if still valid, messages, and match
   verifications/events. Validate every reference before writing.
7. Reconcile row counts, legacy-ID mappings, report/claim status counts,
   notification counts, and sampled redaction/authorization queries before
   considering a runtime test.

## Cutover, verification, and rollback criteria

Before a separately approved cutover, retain the complete JSON backup and
uploads, verify restore instructions, and define a bounded maintenance window.
Acceptance requires all repository-contract, authentication, role/RLS,
report/claim workflow, message, confirmation, image, and import reconciliation
tests to pass against staging. A connection test must explicitly confirm the
intended staging target without logging its credentials.

Rollback means leaving or returning `PERSISTENCE_MODE` to `json`, restoring
only from the verified JSON backup if a deliberate data recovery is approved,
and not accepting new PostgreSQL writes. No automated data back-propagation
from PostgreSQL to JSON is currently designed; that is a separate decision.
