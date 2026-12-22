# TerajuWorks Zero-legacy hosting provider Migration

## Non-negotiable target

After cutover, TerajuWorks production must have **zero runtime, storage, deployment, routing, SDK, or operational dependency on legacy hosting provider**. GitHub remains the source-code and version-control system; it must not remain the production application database.

Do not delete or disable the existing legacy hosting provider project until every cutover gate in this document is proven in production. No production data may be discarded during migration.

## Existing architecture confirmed in source

- Frontend repository: `terajuciptabina-eng/Terajuworks`.
- Backend/source repository: `terajuciptabina-eng/terajuciptabina`.
- Existing auth Worker: `workers/auth`, Worker name `terajuworks-auth`.
- Existing D1 database: `terajuworks-auth` (database ID is already in `workers/auth/wrangler.toml`).
- Existing auth hostname: `auth.hellogomogie.com`.
- Auth Worker `DATA_API_BASE` now points to `https://api.hellogomogie.com`.
- Production API routes are deployed in `workers/api/` on the Cloudflare Worker; the old root `api/` handlers have been moved to `archive/retired-api/` and are not part of the deployment surface.
- Production account, quotation and project-control data is stored in D1. Imported source snapshots remain only as preserved migration records.
- Active class document uploads use the private R2 binding; legacy Blob handler code is retained only in the retired archive until its external object inventory is closed.
- Production frontend repository no longer contains a serverless `api/` directory or deployment rewrite file; its Pages source uses Cloudflare API/Auth domains.
- Worker payment routes use the Cloudflare API domain; provider secrets and callback E2E still require final validation.


## Separate frontend repository findings

The production frontend is a separate repository, not a subfolder deployment of the backend repository:

- Frontend repository: `terajuciptabina-eng/Terajuworks`.
- The frontend README now documents GitHub Pages plus `https://api.hellogomogie.com` and `https://auth.hellogomogie.com`.
- The frontend root rewrite configuration and duplicate `api/` serverless handlers have been removed. Equivalent route aliases are implemented by the Cloudflare API Worker.
- Backend-only regression tests now run in the backend repository; redundant API tests/workflows have been removed from the static frontend repository.
- Calculation-rule master files are maintained in the frontend repository and are currently read/written by the backend through GitHub Contents API. They must move to an explicit Cloudflare-managed data model or controlled deployment artifact, not continue as mutable GitHub production data.

The two repositories must be audited and cut over together. The frontend's static hosting can remain on GitHub Pages; the goal is to remove legacy hosting provider, not to force an unnecessary frontend hosting migration.

## Production data domains that must be inventoried and migrated

1. Accounts, profiles, roles, email verification, password credentials, OAuth identities, sessions, auth tokens and rate limits.
2. Homeowner and contractor planner records and all embedded project state.
3. Quotations, estimate snapshots, quotation versions and generated-document metadata.
4. Project-control records: work programmes, activities, progress, S-curves and project insights.
5. Global calculation rules, calculation-rule UI settings and renovation calculation rules.
6. State rate matrices, rate history, contractor-submitted rates and approval status.
7. Contractor market submissions and derived market records.
8. Class management: class schedules/slots, registrations, payments, student documents and admin records.
9. Payment records, transaction references, callback/idempotency state and receipts.
10. Admin settings, audit/development data and any other persisted application records.
11. Existing object/file storage, including legacy hosting provider Blob student documents and any generated/user-uploaded assets.

## legacy hosting provider dependency inventory found in source

- legacy hosting provider Functions: API handlers under `api/` (including auth, admin, quotations, project-control, rates, calculation rules, contractor market/rate market, class management, payment and floor-plan AI).
- legacy hosting provider Blob: `api/class-management.js` uploads student documents to `blob.legacy hosting provider-storage.com`.
- legacy hosting provider API origin: `https://terajuciptabina.legacy hosting provider.app` appears in frontend scripts, admin pages, registration pages, payment code and the auth Worker configuration.
- legacy hosting provider default callback/public URLs: payment and class-management handlers.
- legacy hosting provider-specific deployment configuration/package/runtime assumptions must be checked across both repositories before removal.

This list is an initial source audit, not a claim that every legacy hosting provider reference has already been found or removed.

## Target architecture

- Frontend: retain the existing GitHub Pages/custom-domain hosting where it is already working; Cloudflare may serve frontend assets where required. Do not introduce a new hosting dependency.
- API/runtime: Cloudflare Workers, with stable production API hostname(s) on the existing Cloudflare zone.
- Relational application data: use the existing TerajuWorks D1 database after schema/capacity assessment. Do not reuse another product's D1 database. Add tables/migrations to the existing database only after schema review.
- Object storage: Cloudflare R2 for student documents, uploads and generated files currently stored in legacy hosting provider Blob or other legacy hosting provider services.
- Auth: preserve the existing auth Worker and account IDs/roles/session semantics; consolidate the API behind Cloudflare without breaking homeowner/contractor routing or OAuth.
- Email: Resend, called server-side from Workers.
- Payments: ToyyibPay, with callbacks and return URLs hosted on the production Cloudflare/custom domain.
- Scheduled work: Cloudflare Cron Triggers where scheduled jobs exist.
- CI/CD: GitHub Actions deploys Workers and applies reviewed D1 migrations.
- Secrets: Cloudflare Worker secrets/bindings. Never place secrets in frontend source or GitHub-tracked config.

## Required migration sequence

### Phase 0 — Audit and baseline
- Inventory every API route, frontend caller, persisted record family, object store, environment variable, webhook, scheduled job and legacy hosting provider-specific package/configuration in both repositories.
- Capture production counts and integrity checks for each data family.
- Identify source-of-truth and write paths for each record; resolve dual-write or stale-write risks before bulk import.
- Record rollback procedure and freeze schema/record mutations only for the final delta-sync window.

### Phase 1 — D1/R2 schema and data migration
- Review existing D1 schema and migrations before adding anything.
- Design normalized D1 tables for each record family, preserving legacy IDs, account ownership, role/workspace boundaries, country/state fields, timestamps, versions and audit metadata.
- Import in repeatable, idempotent batches with checkpoints and per-family counts/checksums.
- Copy legacy hosting provider Blob objects to R2 and verify object count, keys, metadata, size and readable content.
- Keep legacy GitHub JSON and legacy hosting provider Blob objects untouched during validation.

### Phase 2 — Cloudflare API implementation
- Port each API route to Worker handlers while preserving request/response contracts.
- Replace GitHub JSON as the production database with D1; GitHub remains source control only.
- Replace legacy hosting provider Blob operations with R2.
- Preserve auth proxy protections, role checks, account isolation, country isolation, admin authorization, payment verification and idempotency.
- Replace all legacy hosting provider callback/return URLs with stable Cloudflare/custom-domain URLs.
- Do not use a generic open proxy or leave hidden fallback calls to legacy hosting provider.

### Phase 3 — Frontend and integration cutover
- Change every frontend caller to the Cloudflare API hostname.
- Verify all links, OAuth redirect URIs, CORS allowlists, cookies, upload paths and payment callbacks.
- Confirm no browser bundle or source runtime path references a legacy hosting provider API.

### Phase 4 — Validation and production cutover
- Run automated tests and end-to-end tests for every route and role.
- Compare pre/post migration record counts and checksums.
- Test signup, sign-in, logout, reset, Google/Facebook OAuth, homeowner and contractor workspaces, all planners, quotations, admin CRUD, project control, rates, class registration, document upload/download, floor-plan AI and ToyyibPay callbacks.
- Run production smoke tests against Cloudflare while legacy hosting provider remains available only as a rollback source.
- Switch production traffic only after every gate passes.

### Phase 5 — Zero-legacy hosting provider proof and retirement
- Search both repositories, built assets, workflow files, DNS/routing and runtime configuration for legacy hosting provider domains, packages, Blob endpoints, environment variables and deployment hooks.
- Verify production telemetry/network logs show zero requests to legacy hosting provider.
- Verify Cloudflare can serve all production routes and data without legacy hosting provider credentials or services.
- Only then remove legacy hosting provider project integrations/secrets/domains and retire the legacy hosting provider project.
- Keep an export/backup of the final legacy data according to the retention policy.

## Hard cutover gates

The migration is NOT complete if any of these are true:
- Any production API route still executes on legacy hosting provider.
- Any production read/write still uses GitHub Contents API as application data storage.
- Any user document or application file still depends on legacy hosting provider Blob.
- Any frontend or backend runtime still calls a `*.legacy hosting provider.app` URL.
- Any payment, OAuth, webhook, email or scheduled workflow still depends on legacy hosting provider.
- Any production feature or existing user record is missing or fails its regression test.
- legacy hosting provider cannot be disabled without breaking production.

## Current execution status

An additive D1 staging migration is now drafted: `workers/auth/sql/0006_application_data_staging.sql` adds a chunked application-record staging store, indexed ownership/type/status metadata, and migration-run checkpoints. It was syntax/constraint smoke-tested against SQLite locally; it has NOT been applied to remote D1. Production Cloudflare preflight (read-only) confirmed the three new D1 staging tables and returned these current counts: 187 accounts, 184 accounts with legacy chunks, 3 legacy accounts missing chunks, 223 legacy chunk rows, zero chunk-count mismatches, 14 sessions, 159 auth tokens, 5 OAuth identities, and zero app-staging records. The source reconciliation then confirmed 171 current GitHub account JSON files, all 171 matching their D1 chunk snapshots exactly; no current GitHub account file is missing a D1 account. There are 16 additional D1 legacy accounts with no matching current GitHub JSON file (13 have retained chunks; 3 have no chunks). These 16 records must be preserved and reconciled, never bulk-deleted or overwritten. Their current D1 status breakdown is 5 `needs_review`, 8 `notified`, and 3 `new`; none has a password. A dedicated R2 bucket `terajuworks-private-documents` has been created and the `TERAJU_FILES` binding has been deployed to `terajuworks-auth`. A full 8,962,146-byte production D1 SQL export was uploaded to `backups/d1/terajuworks-auth-50976058613.sql` with a SHA-256 sidecar, downloaded again from R2, and checksum-verified. The non-account application data import is now complete: 59/59 records and 410/410 chunks verified, with zero failed records. The existing 171 account JSON snapshots remain in the legacy chunk table and were verified byte-for-byte after JSON serialization. No legacy hosting provider Blob objects have been copied yet. The imported class-registration JSON currently contains no student-document references; confirm the private legacy hosting provider Blob inventory before closing that dependency. A route-by-route source inventory is now recorded in `docs/zero-legacy hosting provider-endpoint-data-inventory.md`. It maps the API handlers, HTTP methods/selectors, legacy data paths, external providers and legacy hosting provider rewrite routes. It also records the remaining live-state facts that cannot be proven from GitHub source alone. A separate Cloudflare API Worker (`terajuworks-api`) is now deployed on `workers.dev`, with successful health checks for D1, the private R2 bucket and the existing auth Worker service binding. Its current D1-backed handlers cover account/profile data, quotations, project control/progress, default/state rate reads, calculation-rule source reads/writes, class schedules/registrations and student-document uploads to R2; BuildPlanner payment routes preserve the current free-quotation bypass; floor-plan AI has been ported to Worker runtime. Worker unit tests and route smoke tests pass for the deployed build. This is not yet a production cutover: the auth Worker still has `DATA_API_BASE` pointing at legacy hosting provider, frontend callers still use legacy API URLs, the API Worker custom domain is live at `https://api.hellogomogie.com`, and several provider/admin secrets are not configured on this Worker. A Cloudflare secret-name audit currently shows only `AUTH_PROXY_SECRET`; ToyyibPay, admin credentials and floor-plan AI provider keys must be provisioned as Worker secrets before those integrations can be enabled.

- [x] Initial source inspection of the auth Worker, Worker configuration, API directory and frontend references.
- [x] Confirmed existing D1/auth Worker setup and remaining legacy hosting provider API dependency.
- [x] Confirmed legacy hosting provider Blob use in class-management.
- [x] Source-level endpoint/data-family inventory across both repositories (see `docs/zero-legacy hosting provider-endpoint-data-inventory.md`).
- [x] Remote D1 staging schema verified; production counts read through Cloudflare API.
- [x] Dedicated private R2 bucket `terajuworks-private-documents` created and bound to the existing auth Worker.
- [x] Compare all current GitHub account JSON files against D1 chunk snapshots: all 171 match exactly.
- [ ] Reconcile 16 additional D1 legacy accounts absent from current source (13 retained chunk sets; 3 without chunks) before any account cleanup.
- [x] Full production D1 backup stored in private R2 and checksum-verified.
- [x] Import 56 non-account JSON files plus 2 calculation-rule source files and the Arqenvo visitor analytics snapshot into D1 staging: 59 records / 410 chunks, all checksum-verified.
- [x] Preserve 3 project-control records whose owner account rows are absent by storing their original `owner_legacy_id`; do not invent account rows.
- [ ] Reconcile 16 D1-only legacy accounts (all no password; 13 with retained chunks, 3 without) before any cleanup.
- [x] Cloudflare API Worker deployed; account, quotation and Project Control route smoke tests pass. Full production E2E parity remains pending.
- [x] Port D1-backed admin, contractor-market, contractor-rate-market, rates and calculation-rule handlers; Worker unit tests pass.
- [x] Move active frontend API callers to Cloudflare API/Auth Worker endpoints; frontend Pages deployment passed.
- [x] Deploy `api.hellogomogie.com`; health checks confirm D1, R2 and Auth Worker bindings.
- [x] Switch Auth Worker `DATA_API_BASE` to `https://api.hellogomogie.com`.
- [x] Move legacy account-ID signup/login into D1-backed Auth Worker routes.
- [ ] Provision API Worker secrets: `ADMIN_KEY`, `TOYYIBPAY_SECRET_KEY`, `TOYYIBPAY_CATEGORY_CODE`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` (and `OPENAI_API_KEY` if selected). The deploy workflow syncs matching GitHub Actions secrets automatically.
- [ ] Provision optional Auth Worker WhatsApp secrets if signup WhatsApp confirmations are required.
- [ ] Inventory the legacy private Blob store and migrate any remaining objects to R2; current D1 class-registration records contain no student-document references.
- [x] Frontend endpoint cutover: active frontend repository uses Cloudflare API/Auth domains; legacy rewrite config and duplicate API handlers removed.
- [ ] Production validation and zero-legacy runtime proof (including admin/payment/AI secrets, student-document inventory and end-to-end regression).
- [ ] legacy hosting provider retirement.

**Safety:** This migration plan does not itself change production routing, move data, send user emails, modify payment settings, or delete any existing records/services.
