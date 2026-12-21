# TerajuWorks secure account authentication

## Legacy-account continuity

The legacy JSON records in `data/users/homeowners` and `data/users/contractors` remain the source records during migration. The importer reads them without deleting or rewriting them and preserves the profile separately in `profile_json` and the complete source JSON in ordered `tw_legacy_record_chunks` (120,000 Unicode characters per chunk). This avoids D1's per-row size limit; one existing account record is over 5 MB. The original `HME-...` / `CTR-...` ID is used as both the new account ID and `legacy_account_id`.

The migration is deliberately two-stage:

1. Call `POST /admin/legacy/preview` with `Authorization: Bearer $MIGRATION_SECRET`. It returns aggregate counts only; it never returns email addresses or names.
2. Review missing/invalid and duplicate email counts. Then call `POST /admin/legacy/import` with the same authorization and JSON body `{"confirm":true}`.
3. Call `POST /admin/legacy/notify` with `{"confirm":true,"limit":10}`. It sends at most 25 activation emails per request. Repeat until `remaining:0`. Each email contains a one-time link expiring in 72 hours. Failed deliveries remain eligible for retry.
4. Users choose their own password at `/activate-account.html`. No password is emailed. The original ID and source record are preserved.

Accounts with missing, invalid, or duplicate email addresses are imported with a non-routable placeholder address and `legacy_status='needs_review'`. They are not eligible for email notification or sign-in until the email conflict is resolved by an authorized support process.

## Required Cloudflare configuration

Create a D1 database named `terajuworks-auth`, then set its actual ID in `workers/auth/wrangler.toml`. Do not reuse another product's D1 database.

Set Worker secrets:
- `MIGRATION_SECRET` — long random secret used only for migration admin endpoints.
- `AUTH_PROXY_SECRET` — long random secret shared with the Vercel environment variable `TERAJU_AUTH_PROXY_SECRET`; this authenticates Worker-to-Vercel API proxy calls. Never expose it to browser code.

The Vercel API project must also have `TERAJU_AUTH_PROXY_SECRET` set to the exact same value. Without both copies, the authenticated proxy fails closed.
- `RESEND_API_KEY` — verified Resend API key authorized to send from the TerajuWorks domain.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` — Google OAuth credentials with callback `https://auth.terajuworks.hellogomogie.com/auth/oauth/google/callback`.
- `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET` — Facebook OAuth credentials with callback `https://auth.terajuworks.hellogomogie.com/auth/oauth/facebook/callback`.

The configured sender is `TERAJUWORKS <terajuworks@hellogomogie.com>`. Verify the sending domain in Resend before sending real activation email. OAuth provider setup and D1 deployment have not been performed by this change.

## Deployment sequence

1. Verify the Cloudflare zone has the custom hostname `auth.terajuworks.hellogomogie.com`.
2. Set D1 database ID and Worker secrets above.
3. Apply migrations in order with `wrangler d1 migrations apply terajuworks-auth --remote --config workers/auth/wrangler.toml`.
4. Deploy the Worker with `wrangler deploy --config workers/auth/wrangler.toml`.
5. Test signup, email verification, sign-in, logout, forgot/reset, Google and Facebook callbacks, migration preview/import, and one activation email before sending a batch.
6. Do not run the notification endpoint until preview counts, email sender verification, and a single test delivery are confirmed.

## Important remaining security boundary

This branch adds the authentication service and connects the account screens. The existing Vercel data APIs (including profile updates, quotations, planner/project records) still need server-side session/ownership enforcement or must be proxied through the authenticated Worker before this can be called production-complete. A client-side login alone is not authorization. Do not announce full rollout or email users until that work and an end-to-end security test are complete.
