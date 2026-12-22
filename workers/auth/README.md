# TerajuWorks secure account authentication

## Legacy-account continuity

The legacy JSON records in `data/users/homeowners` and `data/users/contractors` remain the source records during migration. The importer reads them without deleting or rewriting them and preserves the profile separately in `profile_json` and the complete source JSON in ordered `tw_legacy_record_chunks` (120,000 Unicode characters per chunk). The original `HME-...` / `CTR-...` ID is used as both the new account ID and `legacy_account_id`.

Migration is deliberately staged:
1. Call `POST /admin/legacy/preview` with `Authorization: Bearer $MIGRATION_SECRET`. It returns aggregate counts only.
2. Review missing/invalid and duplicate email counts. Then call `POST /admin/legacy/import` with the same authorization and JSON body `{"confirm":true}`.
3. After verifying email delivery, call `POST /admin/legacy/notify` with `{"confirm":true,"limit":10}`. It sends at most 25 activation emails per request. Each link is one-time and expires in 72 hours.
4. Users choose their own password at `/activate-account.html`. No password is emailed. The original ID and source record are preserved.

Accounts with missing, invalid, or duplicate email addresses are imported with a non-routable placeholder address and `legacy_status='needs_review'`. They are not eligible for notification or sign-in until the email conflict is resolved.

## Required Cloudflare configuration

D1 database: `terajuworks-auth`. Its ID is configured in `workers/auth/wrangler.toml`. Do not reuse another product's D1 database.

Set Worker secrets:
- `MIGRATION_SECRET` — long random secret used only for migration admin endpoints.
- `AUTH_PROXY_SECRET` — long random secret shared with the API Worker's `AUTH_PROXY_SECRET`. Never expose it to browser code.
- `RESEND_API_KEY` — verified Resend API key authorized to send from the TerajuWorks domain.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` — Google OAuth credentials with callback `https://auth.hellogomogie.com/auth/oauth/google/callback`.
- `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` — Facebook OAuth credentials with callback `https://auth.hellogomogie.com/auth/oauth/facebook/callback`.

The API Worker must have `AUTH_PROXY_SECRET` set to exactly the same value as this Auth Worker. Without both copies, the proxy fails closed. The configured sender is `TERAJUWORKS <terajuworks@hellogomogie.com>`; verify the sender/domain in Resend before sending real activation email.

## Deployment sequence

1. Verify the Cloudflare zone has the custom hostname `auth.hellogomogie.com`.
2. Set Auth Worker secrets and the matching API Worker proxy secret.
3. Apply migrations in order with `wrangler d1 migrations apply terajuworks-auth --remote --config workers/auth/wrangler.toml`.
4. Deploy with `wrangler deploy --config workers/auth/wrangler.toml`.
5. Test signup, email verification, sign-in, logout, forgot/reset, OAuth callbacks, migration preview/import, and a single activation email before any batch.
6. Do not run the notification endpoint until preview counts, sender verification, and a test delivery are confirmed.

## Security status and limitations

The Worker gateway requires a valid D1 session for account reads/updates, quotation APIs, and project-control APIs; it checks the requested legacy account ID and workspace role before forwarding the request. The Cloudflare API Worker also rejects requests without the shared Worker secret, and the account handler checks the forwarded account context for reads and profile updates. Legacy account-ID signup and sign-in use the Auth Worker routes `/auth/legacy-signup` and `/auth/legacy-login`. They create D1 records and issue a D1-backed session cookie; account/profile reads and updates then pass through the authenticated API proxy.

These controls are implemented in this branch but are not yet production-verified. Test every API route for cross-account and cross-workspace access before rollout. OAuth currently links an existing account by email; it does not create a new account when the provider email is unknown. Do not announce full rollout or send legacy activation batches until D1 migrations, Worker deployment, secrets, email delivery, and end-to-end authorization tests are complete.
