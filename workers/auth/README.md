# TerajuWorks Auth Worker

Production authentication gateway: `https://auth.hellogomogie.com`

- D1 database: `terajuworks-auth`
- API Worker: `https://api.hellogomogie.com`
- Frontend origin: `https://terajuworks.hellogomogie.com`
- Auth Worker route: `auth.hellogomogie.com`

## Authentication routes

- `POST /auth/legacy-signup` — creates a legacy Homeowner/Contractor account in D1, stores the initial account record in D1 chunks and issues the `tw_session` cookie.
- `POST /auth/legacy-login` — verifies the role and legacy account ID, restores missing initial D1 data only for eligible new accounts and issues the same session cookie.
- `POST /auth/signup`, `POST /auth/login` — email/password account flow.
- `GET /auth/me`, `POST /auth/logout` — session status and logout.
- OAuth callbacks remain on `/auth/oauth/google/callback` and `/auth/oauth/facebook/callback`.

The browser must send `credentials: "include"` to the Auth Worker. It must never receive `AUTH_PROXY_SECRET`.

## Authenticated API proxy

The Auth Worker proxies authenticated browser requests for:

- `/api/auth`
- `/api/quotations`
- `/api/project-control`
- `/api/subscription` — account-level Detail Cost Estimate subscription status and payment requests

Before forwarding, it checks the D1 session, workspace role and account ID, then adds the server-only `X-Teraju-Auth-Proxy-Secret`, `X-Teraju-Account-Role` and `X-Teraju-Account-Id` headers. `DATA_API_BASE` is `https://api.hellogomogie.com`.

## Required Worker secrets

- `AUTH_PROXY_SECRET` — must exactly match the API Worker's secret.
- `MIGRATION_SECRET` — protects legacy migration administration.
- `RESEND_API_KEY` — transactional email.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET`.
- Optional WhatsApp signup confirmation: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_SIGNUP_TEMPLATE_NAME`, `WHATSAPP_SIGNUP_TEMPLATE_LANGUAGE`.

The deployment workflow syncs the optional WhatsApp values when matching GitHub Actions secrets are configured. Otherwise set Worker secrets through Cloudflare Dashboard → Workers & Pages → `terajuworks-auth` → Settings → Variables and Secrets. Never place secret values in source code, issues or chat.

## Production validation

Verify legacy ID signup/login, email/password login, Google/Facebook OAuth, session refresh/logout, profile updates, quotation CRUD, project-control CRUD, and cross-account/workspace isolation. Do not send activation or notification batches until the corresponding migration workflow and test delivery are verified.
