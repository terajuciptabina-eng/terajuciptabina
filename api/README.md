# Legacy API source reference

Production TerajuWorks API runtime is the Cloudflare Worker at:

- API: `https://api.hellogomogie.com`
- Auth gateway: `https://auth.hellogomogie.com`
- Database: Cloudflare D1 database `terajuworks-auth`
- Private documents: Cloudflare R2 bucket `terajuworks-private-documents`

The handlers in this `api/` directory are retained temporarily as migration reference material while the Cloudflare Worker route parity and production regression checks are completed. Do not deploy or add new production routes here. All new runtime work belongs in `workers/api/` or `workers/auth/`.

Production account, quotation, project-control, rates, calculation-rule, contractor-market, class-registration and admin data is being moved to D1. Private class documents use R2. GitHub remains the source-code repository and is not the production application database.

Remove this legacy directory after all production callers have been verified against the Cloudflare Worker and the old runtime has been shut down.
