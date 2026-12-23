# TerajuWorks API Worker

Cloudflare Worker entrypoint: `src/index.js`

- Worker: `terajuworks-api`
- D1: existing `terajuworks-auth` database
- R2: private `terajuworks-private-documents` bucket
- Auth service binding: `terajuworks-auth`
- Current deployment endpoint: `https://terajuworks-api.terajuciptabina.workers.dev`
- Production custom-domain routing and frontend cutover are intentionally pending until every dependency and regression gate is complete.

## Implemented routes

| Route | Current storage/runtime |
|---|---|
| `/api/auth` | D1 account/profile records; protected by Auth Worker proxy secret |
| `/api/quotations` | D1 account planner records |
| `/api/project-control` | D1 project-control and progress records |
| `/api/rates` | D1 rate records; GET and admin-key PUT |
| `/api/calculation-rules` | D1 calculation-rule source |
| `/api/contractor-market` | D1 contractor market records and account records |
| `/api/contractor-rate-market` | D1 account/rate snapshots |
| `/api/class-management`, `/api/class-slots`, `/api/class-registration`, `/api/class-payment` | D1 schedules/registrations; R2 private student uploads |
| `/api/subscription` | Authenticated account-level Detail Cost Estimate subscription; D1 entitlement and Admin-selected ToyyibPay Sandbox or Live environment |
| `/api/subscription-callback` | ToyyibPay callback signature validation; entitlement is only granted after server-side transaction verification |
| `/api/payment`, `/api/create-payment`, `/api/verify-payment`, `/api/payment-callback` | Retired legacy detailed-quotation payment aliases; return HTTP 410 |
| `/api/floor-plan-ai` | Worker-native provider calls; provider keys required |
| `/api/admin` | D1 account/admin data, Auth Worker admin bridge and protected Detail Cost Estimate payment environment settings |

The API Worker is an implementation stage, not evidence that production traffic has been switched. The Auth Worker still uses the previous `DATA_API_BASE` until the D1-only account reconciliation and production route tests are complete. Frontend callers still need to be changed to the Cloudflare hostname.

## Worker secrets

Only `AUTH_PROXY_SECRET` was present in the API Worker secret inventory during the initial deployment. Provision the remaining values through Cloudflare Worker secrets before enabling the associated routes:

- `ADMIN_KEY` — admin API, rate management, contractor market and class admin.
- `ADMIN_USERNAME` / `ADMIN_PASSWORD` — optional admin username/password pair where the admin/class handler uses it.
- `TOYYIBPAY_SECRET_KEY` and `TOYYIBPAY_CATEGORY_CODE` — existing Archicad Class payment only; these remain unchanged.
- `TOYYIBPAY_SANDBOX_SECRET_KEY` and `TOYYIBPAY_SANDBOX_CATEGORY_CODE` — Detail Cost Estimate Sandbox only; required for the default environment.
- `TOYYIBPAY_DETAIL_LIVE_SECRET_KEY` and `TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE` — dedicated Detail Cost Estimate Live credentials only. Optional until Admin explicitly activates Live; these are separate from Archicad Class credentials.
- `GROQ_API_KEY` — current default floor-plan AI provider.
- `OPENROUTER_API_KEY` — floor-plan AI fallback provider.
- `OPENAI_API_KEY` — only if `AI_PROVIDER=openai` is selected.

Do not put any of these values in this repository, frontend code, issues, or chat messages. The deployment workflow requires the two Sandbox secrets before deploying the subscription flow. Live remains unavailable until both dedicated Detail Cost Estimate Live secrets are configured and an Admin explicitly switches the environment. The deploy workflow syncs any matching GitHub Actions secrets to the Worker; otherwise set them using Cloudflare Dashboard → Workers & Pages → `terajuworks-api` → Settings → Variables and Secrets.

## Validation

The deployment workflow runs Node tests, deploys the Worker and checks D1/R2/Auth bindings plus protected API route smoke tests. Run `node --test tests/terajuworks-api-worker.test.js` locally for the isolated Worker tests.
