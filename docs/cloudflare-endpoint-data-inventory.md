# TerajuWorks Cloudflare endpoint and data inventory

Audit date: 2026-12-22. This document records the active Cloudflare architecture and the remaining cutover gates. It distinguishes code deployment from production feature readiness.

## Production architecture

- Frontend: GitHub Pages at `https://terajuworks.hellogomogie.com`
- Authentication gateway: `https://auth.hellogomogie.com`
- API Worker: `https://api.hellogomogie.com`
- D1 database: `terajuworks-auth`
- R2 bucket: `terajuworks-private-documents`
- Source code and CI/CD: GitHub repositories only
- Transactional email: Resend
- Payments: ToyyibPay
- Floor-plan extraction: configured provider keys in Worker secrets

The API Worker custom domain is deployed and health checks confirm D1, R2 and Auth Worker service bindings. The Auth Worker's `DATA_API_BASE` points to the API Worker. Active frontend API callers use either the authenticated Auth Worker proxy or the API Worker directly.

## API route inventory

| Route | Cloudflare implementation | Storage / authorization |
|---|---|---|
| `/api/auth` | Worker account/profile handler | D1 account records and chunks; server-only proxy secret and account ownership headers |
| `/api/admin` | Worker admin handler | D1 account list/detail/update, development log, visitor analytics, permanent-delete bridge; admin secret required except explicitly public insights |
| `/api/quotations` | Worker quotation handler | D1 account planner records; Auth Worker session, role and account checks |
| `/api/project-control` | Worker project-control handler | D1 project-control and progress records; Auth Worker session and contractor ownership checks |
| `/api/rates` | Worker rate handler | D1 default/state rate records; public GET, admin-key PUT |
| `/api/calculation-rules` | Worker calculation-rule handler | D1 calculation-rule source; public read and admin-protected writes |
| `/api/contractor-market` | Worker contractor-market handler | D1 market submissions, contractor account chunks and state-rate records; admin review protected |
| `/api/contractor-rate-market` | Worker rate-market handler | D1 contractor account/rate snapshots; admin key required |
| `/api/class-management`, `/api/class-slots`, `/api/class-registration`, `/api/class-payment` | Worker class-management handler | D1 schedules/registrations and private R2 document uploads; ToyyibPay secrets required for paid flows |
| `/api/payment`, `/api/create-payment`, `/api/verify-payment`, `/api/payment-callback` | Worker payment handler | Existing free detailed-quotation bypass preserved; paid gateway configuration remains secret-dependent |
| `/api/floor-plan-ai` | Worker-native provider handler | Provider secrets required; Groq default with OpenRouter fallback, OpenAI optional |

## D1 migration verification

- Application import: **59 records / 410 chunks**, checksum verified.
- Latest import run: **59 planned, 59 verified, 0 failed**.
- Imported datasets include project-control, progress, rates, calculation rules, contractor market, class records, development log and visitor analytics.
- Legacy account snapshots: **171** source account files match their D1 chunks.
- D1-only accounts: **16**; 13 retain D1 chunks, 3 are new accounts with no chunks and are handled by first-use provisioning. No accounts were deleted.
- Existing sessions, OAuth identities and activation tokens remain in D1.
- Post-import D1 backup exported to private R2 and verified.

## Legacy hosting project status

- The old project named `terajuciptabina` was inspected in the connected hosting account and reports `live: false`.
- Its old custom hostname `terajuciptabina.hellogomogie.com` is currently a Cloudflare DNS CNAME to `terajuciptabina-eng.github.io` (GitHub Pages), not to the old project.
- The production frontend repository has no old-hosting references, no serverless `api/` folder and no rewrite configuration. The backend root deployment configuration is removed; legacy handlers are retained only under `archive/retired-api/` for regression reference.
- The old project itself has not been deleted. The legacy private Blob object inventory is not yet available through the connected account tools, so do not delete the project or any Blob store until that inventory is completed and any remaining files are copied to R2.

## Required secrets

The current API Worker secret inventory contains only `AUTH_PROXY_SECRET`. The Auth Worker has `AUTH_PROXY_SECRET`, Google/Facebook OAuth credentials, `MIGRATION_SECRET` and `RESEND_API_KEY`. Optional WhatsApp secrets are not configured.

Add these GitHub Actions secrets in the backend repository; the deployment workflows sync them to the correct Worker:

**API Worker**
- `ADMIN_KEY`
- `TOYYIBPAY_SECRET_KEY`
- `TOYYIBPAY_CATEGORY_CODE`
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `OPENAI_API_KEY` only if the OpenAI provider is selected

**Auth Worker, optional WhatsApp signup confirmation**
- `WHATSAPP_ACCESS_TOKEN`
- `WHATSAPP_PHONE_NUMBER_ID`
- `WHATSAPP_SIGNUP_TEMPLATE_NAME`
- `WHATSAPP_SIGNUP_TEMPLATE_LANGUAGE`

Never commit secret values or paste them into chat. Copy the existing values directly from the provider's secure settings.

## Remaining completion gates

1. Provision the missing Worker secrets and rerun the deployment workflows.
2. Verify admin login, rate updates, contractor-market review, class registration/payment and floor-plan AI end to end.
3. Inventory the private legacy file store. The current class-registration JSON contains no student-document references; migrate any remaining objects to R2 before retiring the old store.
4. Run production E2E tests for legacy ID signup/login, Google/Facebook OAuth, sessions, workspace separation, quotation CRUD, Project Control, admin deletion, country/rate isolation, class flows and payment callbacks.
5. Verify there are no production requests to the old API runtime, then remove its deployment integration, legacy API source, configuration and unused dependencies.

Do not delete any legacy source data or account records before the final verification gates pass.
