# TerajuWorks endpoint and data inventory (source audit)

This inventory is based on the current `main` source of both repositories as inspected on 2026-12-22. It is a source-level inventory; it does not claim live production row counts, bucket contents, or deployed route state.

## API route inventory

| Existing route / handler | Methods and selectors observed | Current persistence / external dependency | Cloudflare migration target |
|---|---|---|---|
| `/api/auth` → `api/auth.js` | GET, POST, PATCH; GET identifies account by role/id; POST actions include provision/delete | GitHub Contents API; `data/users/homeowners/*.json`, `data/users/contractors/*.json`; shared secret and authenticated account headers | Worker-native account/profile records in D1; preserve legacy IDs and auth Worker ownership checks |
| `/api/admin` → `api/admin.js` | GET, POST, PUT, DELETE; public insights; permanent account deletion; legacy migration bridge; development log; account list/detail/update/delete; country normalization | GitHub Contents API; user JSON, `data/development-log.json`, `data/analytics/arqenvo-visitors.json`; admin credentials; auth Worker bridge | D1 admin/account/audit tables and guarded Worker routes; public analytics separately scoped |
| `/api/quotations` → `api/quotations.js` | GET, POST, PUT, DELETE; plannerType build/renovation; quotation actions | Quotation arrays embedded in `data/users/{homeowners|contractors}/{id}.json`; GitHub Contents API | D1 quotation records and immutable/versioned snapshots, keyed by account, role, planner and quotation ID |
| `/api/project-control` → `api/project-control.js` | GET, PUT, DELETE; contractor-only authenticated account context | `data/project-control/contractors/{id}/{type}/{quotationId}.json`, companion `.progress.json`, and contractor account JSON in GitHub | D1 project-control, activity/progress and S-curve records; enforce contractor/account/quotation ownership |
| `/api/rates` → `api/rates.js` | GET; requested state and rate data | `data/rates/default.json`, `data/rates/states/{state}.json`; global calculation-rule source in frontend repo; GitHub Contents API | D1 country/state rate matrix and versioned rule snapshots; static public read endpoint |
| `/api/calculation-rules` → `api/calculation-rules.js` | GET/POST/DELETE; `ui=1`, protected admin read | `TerajuWorks/admin-calculation-rules.html` and `TerajuWorks/shared/calculation-rules-ui.css` in frontend repo via GitHub Contents API | D1 calculation-rule and UI-settings records with admin authorization and version history |
| `/api/contractor-market` → `api/contractor-market.js` | GET/POST; POST admin review actions | `data/contractors/database.json`, contractor account JSON, state/default rate JSON; GitHub Contents API and git commit/tree/ref writes | D1 contractor market submissions, review state and derived market data |
| `/api/contractor-rate-market` → `api/contractor-rate-market.js` | GET | Reads calculation master and contractor account records through GitHub Contents API | D1-backed read model / query over approved contractor market and quotation snapshots |
| `/api/class-management?resource=slots` → `api/class-management.js` | GET, POST, PUT, DELETE | `data/class-slots.json` via GitHub Contents API | D1 class slot/schedule tables |
| `/api/class-management?resource=registration` → `api/class-management.js` | GET, POST, PUT, DELETE | `data/class-registrations.json` via GitHub Contents API | D1 registrations, consent, student and status records |
| `/api/class-management?resource=payment` → `api/class-management.js` | payment operations create, verify, callback, cash | ToyyibPay; registration JSON; callback URL currently defaults to Vercel | Worker payment endpoints; D1 transaction/idempotency ledger; Cloudflare-domain callback |
| `/api/payment?route=create` → `api/payment.js` | POST | ToyyibPay createBill; Vercel default public URL for callback/return | Worker create-payment endpoint and Cloudflare-domain callback |
| `/api/payment?route=verify` → `api/payment.js` | POST | ToyyibPay getBillTransactions | Worker verification endpoint with D1 transaction state |
| `/api/payment?route=callback` → `api/payment.js` | POST | ToyyibPay callback | Worker callback with signature/amount/reference validation and idempotency |
| `/api/floor-plan-ai` → `api/floor-plan-ai.js` | POST | External AI providers (Groq, OpenRouter, OpenAI selected by environment); provider API secrets | Worker AI adapter with Cloudflare secrets; preserve payload and image validation |
| `/api/class-payment-callback` | POST rewrite to class-management payment callback | ToyyibPay and class registration JSON | Worker callback route; verify idempotently |

## Legacy Vercel rewrite map

The separate frontend repository `terajuciptabina-eng/Terajuworks` contains a root `vercel.json` with these rewrites:

- `/api/create-payment` → `/api/payment?route=create`
- `/api/verify-payment` → `/api/payment?route=verify`
- `/api/payment-callback` → `/api/payment?route=callback`
- `/api/class-slots` → `/api/class-management?resource=slots`
- `/api/class-registration` → `/api/class-management?resource=registration`
- `/api/class-payment` → `/api/class-management?resource=payment`
- `/api/class-payment-callback` → `/api/class-management?resource=payment&operation=callback`

These paths must be implemented as explicit Cloudflare Worker routes before the rewrite file is removed.

## Data source inventory (confirmed in source)

- Account records: per-account JSON files in `data/users/homeowners` and `data/users/contractors`.
- Quotation records: embedded in those per-account JSON documents under planner records.
- Project-control data: one project-control JSON file plus companion progress JSON per contractor/planner/quotation.
- Rate data: default rate JSON and per-state JSON files under `data/rates`.
- Contractor market: `data/contractors/database.json`, plus contractor and state-rate JSON.
- Class schedules and registrations: `data/class-slots.json` and `data/class-registrations.json`.
- Development log: `data/development-log.json`.
- Visitor analytics: `data/analytics/arqenvo-visitors.json`.
- Class/student documents: uploaded to Vercel Blob under `archicad-student-documents/{registrationId}/{filename}`.
- Auth D1 already contains `tw_accounts`, `tw_sessions`, `tw_auth_tokens`, `tw_oauth_states`, `tw_oauth_identities`, `tw_rate_limits`, `tw_legacy_record_chunks` and `tw_legacy_migration_settings` after its ordered migrations. The chunk table preserves legacy account JSON but current API reads/writes still proxy to GitHub.


## Repository data snapshot sizing (main branch tree, 2026-12-22)

The backend repository tree contains **230 files under `data/`, totalling 22,227,925 bytes (~22.2 MB)**. This is the committed source snapshot, not a live Cloudflare/Vercel database export.

| Data family | Files | Bytes |
|---|---:|---:|
| Homeowner + contractor account JSON | 171 | 10,806,737 |
| Project-control primary JSON | 27 | 7,288,899 |
| Project-control progress JSON | 4 | 2,831,917 |
| All `data/` files (including rates, classes, logs and market data) | 230 | 22,227,925 |

Largest observed source files:
- Contractor account `data/users/contractors/CTR-20260923-SAOE.json`: 5,653,670 bytes.
- Project progress `data/project-control/contractors/CTR-20261008-L7AT/build/QT-BLD-MUZM6XBO-O0M3P.progress.json`: 1,713,083 bytes.
- Project-control record `data/project-control/contractors/CTR-20260925-9Z7R/build/QT-BLD-MUGQSFCN-42TH4.json`: 877,042 bytes.

**Migration implication:** do not assume one D1 TEXT row per legacy JSON file is safe. The existing auth importer already chunks legacy account JSON into 120,000-character pieces in `tw_legacy_record_chunks`. The new project-control and other large records need an equivalent chunked import/read/write strategy or a normalized relational representation. Validate actual UTF-8 byte sizes, JSON round-trip and SHA-256 after reassembly. Do not truncate, split blindly by bytes, or store oversized documents in a single column.

This source-tree snapshot must be re-counted from the production export before cutover; repository data can lag live production.

## Important implementation constraints

1. Do not create a second account store or change account IDs. Existing `HME-` / `CTR-` identifiers and D1 session/OAuth identity links must remain stable.
2. The existing auth Worker currently proxies `/api/*` to `DATA_API_BASE`, which is Vercel. It also proxies account profile, quotations and project-control endpoints with account-role headers. Remove this proxy only after equivalent D1-native routes are implemented and regression-tested.
3. Account JSON currently bundles profile and planner records. Splitting these into D1 tables requires a lossless importer and a verified read/write compatibility layer; no destructive rewrite of the legacy JSON during initial migration.
4. Admin account deletion currently spans GitHub JSON and D1. The new D1 implementation must make deletion transactional across account, quotations, project-control, auth tokens, sessions, OAuth identities and related records, while retaining an auditable deletion event where policy requires.
5. Calculation rules are mutable source files in the frontend repository today. Their current values and UI widths must be imported and versioned before any GitHub write path is retired.
6. Payment callbacks must validate provider transaction identity, bill code, amount, payment status and registration/account association; callback replay must not double-apply state.
7. Vercel Blob document objects must be enumerated and copied to R2 with key, metadata and download authorization preserved. The source code confirms the Vercel Blob upload path, but does not establish current object count or the existence/name of an R2 bucket.
8. Existing D1 auth data and the legacy GitHub JSON are different stores. Do not assume the auth D1 database already contains every account's full application record or any non-auth domain data.

## Outstanding live-state facts (not available from repository source)

- Production D1 table counts and actual record counts.
- Whether all five existing auth migrations have been applied to the remote D1 database.
- Existing Cloudflare R2 bucket name, object count and binding status.
- Existing Cloudflare DNS/route configuration for a future unified API hostname.
- Current Vercel Blob object inventory and live environment-variable names/values.
- Current production traffic counts by API route and whether any integrations call Vercel directly.
- Exact active frontend copies among root and `TerajuWorks/` duplicate paths.

These facts must be collected from the Cloudflare and Vercel control planes before data import or cutover. Secrets must never be pasted into chat.
