# OWNTRACE AI

**From Lost to Found. From Ownership to Recovery.**

OWNTRACE AI is a responsive lost and found demonstration for an AI & Data Science college project. It brings item profiles, lost and found reports, transparent candidate matching, private claim requests, organization review, and custody notes into one place.

## Current implementation

- React, Vite, and React Router frontend; Express API.
- Server-side password hashing, signed sessions, rate limits on sign in and registration, role checks, input validation, and image upload limits.
- Local JSON persistence (`data/db.json`) for an easy offline classroom demonstration. This is not a production database and should not be used for concurrent or sensitive production workloads.
- Fictional demo reports and seeded user/staff accounts. An administrator is provisioned separately. No provider credentials, database, email, object storage, or police system are preconfigured.
- Transparent metadata and word-overlap matcher. It does not use an image model, embeddings, or computer vision. Similarity is a lead, never proof of ownership.
- User, organization, and admin dashboards, report lifecycle controls, review requests, notification inbox, audit history, and authority deposit record form.

## Run locally

1. Install Node.js 20 or newer.
2. In this directory, run `npm install`.
3. Copy `.env.example` to `.env`. The server loads the project-root `.env` at startup even when `node server/index.js` is launched from another working directory. Set `JWT_SECRET` to a long random value before sharing the app on a network. Keep `DEMO_MODE=true` for the seeded sample workspace.
4. Run `npm run dev` and open the Vite URL shown in the terminal. The API listens on port 4000.
5. For a frontend production bundle, run `npm run build`; `npm start` starts the API.

The seeded demo password is `demo1234` for these non-admin accounts:

| Role | Email |
| --- | --- |
| User | `demo@owntrace.local` |
| Organization staff | `staff@owntrace.local` |
There is no seeded administrator account or shared administrator password. To create the first administrator, start the app once to initialize the local data file, stop the server, then run `npm run admin:create` in an interactive terminal. The command asks for an email and name, then prompts twice for a masked password (minimum 14 characters). It creates only the first administrator; later role changes require an authenticated administrator in the dashboard. Sign in at `/signin`; the Admin Dashboard link appears after authentication.

If an administrator already exists and their password is unavailable, stop the server and run `npm run admin:reset-password` from a trusted interactive terminal. Enter the email of the existing admin account and a new password (14+ characters with lowercase, uppercase, number, and symbol). This updates only that account's password hash, records a non-secret audit event, and invalidates its existing sessions. It does not remove users, change roles, or reset the store. Restart the server and sign in at `/signin`.

Demo records are fictional. Delete `data/db.json` and restart the API to recreate the initial demo data. User accounts created through sign-up always receive the user role; admin and staff access are not granted by public registration. The seeded demo administrator from earlier versions is removed from the local demo store at startup migration.

## Configuration and deployment notes

- `DATA_FILE` selects the local JSON file. Use an absolute path for a deployment volume. The included storage has no transactions, search indexes, snapshots, or safe multi-instance writes; migrate to PostgreSQL before production.
- The administrator bootstrap is for this single-file classroom/demo store. Protect the data file and run admin setup only from a trusted terminal. Production deployment needs a real database, controlled administrator provisioning, and secure secret management.
- `DATABASE_URL`, `AI_PROVIDER`, `AI_API_KEY`, and `IMAGE_STORAGE_BUCKET` are documented integration points only. No live adapter is configured. Missing AI credentials do not silently enable a claimed model.
- Images are written to `uploads/`, limited to JPEG/PNG/WEBP, 5 MB each, and up to five per report. Configure private object storage and authenticated image delivery before production; local uploaded files are not a production privacy boundary.
- Email delivery, password reset email, account deletion/retention jobs, and external organization integrations are not configured.
- Authenticated users can change their password at Account security with the current password. For recovery without email, an administrator issues a single-use, 30-minute reset code from Admin Dashboard → User Management and sends it to the verified account owner through a separate trusted channel. The code is only returned to the admin once; only its hash is stored, and the code/password are excluded from audit logs. The account owner enters it at `/reset-password`. Stop the server before using the local CLI recovery command to avoid concurrent JSON file writes.
- Google sign-in uses the authorization-code flow and server-side ID-token verification. To enable it, configure a Google OAuth Web client and set `APP_BASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in the server `.env`. For local development, set the authorized JavaScript origin to `http://localhost:5173` and redirect URI exactly to `http://localhost:4000/api/auth/google/callback`; set `APP_BASE_URL=http://localhost:5173`. For deployment, use the public frontend origin and HTTPS callback URI. Keep the client secret only in the server environment. Google accounts are created with the regular user role. A Google email matching an existing account is not silently linked; sign into that account first and connect Google from Account security. Linking requires Google's verified email to match the signed-in account email.
- Authority deposits record the name, receipt reference, date, and staff notes. They do not connect to police databases or send notifications to authorities.
- For a public deployment, set a strong secret, HTTPS, restrictive CORS, persistent private file storage, PostgreSQL migrations, backups, operational logging, and an explicit data retention policy. Do not use the seeded demonstration accounts in production.

## API outline

All endpoints use `/api`. Authenticated endpoints expect `Authorization: Bearer <token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/signup`, `/auth/signin` | Create a user account or sign in |
| GET | `/auth/me` | Current account |
| GET | `/auth/google/start`, `/auth/google/callback` | Google OAuth sign-in (requires provider configuration) |
| GET | `/auth/google/link/start`, POST `/auth/google/exchange` | Authenticated Google account linking and one-time OAuth code exchange |
| PATCH | `/account/password` | Change own password; invalidates earlier sessions |
| POST | `/auth/password-reset` | Consume a one-use administrator-issued reset code |
| GET/POST | `/reports` | List or create reports (multipart image upload supported) |
| GET | `/reports/:id` | View an authorized report |
| PATCH | `/reports/:id/status` | Staff/admin status update |
| GET | `/matches` | Heuristic match candidates and explanations |
| POST | `/matches/:id/claim` | Send a candidate for human review |
| GET/POST | `/assets` | List or create private item profiles |
| GET | `/notifications` | Current user's notifications |
| GET | `/organization/overview` | Authorized organization reports and audit queue |
| POST | `/reports/:id/handover` | Record an authority deposit |
| GET | `/admin/overview` | Admin-only overview, analytics, users, organizations, reports, matches, claims, deposits, and audit events |
| PATCH | `/admin/users/:id` | Admin-only role change; organization required for staff |
| POST | `/admin/users/:id/password-reset` | Admin-only password reset issuance; returns a 30-minute code once |
| POST/PATCH | `/admin/organizations`, `/admin/organizations/:id` | Admin-only organization create and edit |
| PATCH | `/claims/:id` | Staff/admin ownership decision with organization scope enforced for staff |

`npm run admin:create` securely bootstraps the first admin from an interactive terminal. Run `npm test` for the local regression suite; use the interactive administrator commands only from a trusted terminal.

## PostgreSQL/Supabase preparation

`npm test` now runs the local repository, authorization, import-planning, private-image policy, and PostgreSQL-adapter unit/API regression tests without loading `.env`, `data/db.json`, or uploads. The running application remains in JSON mode unless a future, separately approved route-level PostgreSQL cutover is completed.

Versioned SQL and RLS policy files are prepared under `database/migrations/`; they have **not** been applied to Supabase or any other database. The server refuses `PERSISTENCE_MODE=postgres` rather than falling back to JSON until that cutover has been reviewed. See [the PostgreSQL integration guide](docs/postgres-integration.md) for the staging sequence, dry-run import planning, backup procedure, and approval gates.

## Data and safety

Public report responses omit the private report owner ID. Item profile identifiers are hashed before persistence. The demo claim note is stored for reviewer workflow and is not returned from public report endpoints. Real ownership evidence and identity documents should not be entered into this local demonstration. AI can suggest possible connections; an authorized person must decide ownership and recovery.

## Project structure

```text
src/                 React screens and responsive styles
server/index.js      Express API, local persistence, demo seed
uploads/             Local report image uploads (ignored by git)
data/db.json         Local demo data (ignored by git)
```
