# Temporary GitHub Account API

`auth.js` is the temporary account bridge used by the Homeowner and Contractor Sign Up / Sign In pages.

Required deployment environment variables:

- `GITHUB_TOKEN` — a server-side GitHub token with repository Contents read/write permission.
- `GITHUB_REPO` — optional; defaults to `terajuciptabina-eng/terajuciptabina`.

The GitHub token must never be placed in frontend HTML or JavaScript.

API CORS allows both the production company domain (`https://terajuciptabina.hellogomogie.com`) and the separate TerajuWorks domain (`https://terajuworks.hellogomogie.com`), while retaining existing origins. Do not replace this allowlist with a wildcard.

The deployed API remains on the Vercel backend:
`https://terajuciptabina.vercel.app/api/auth`

The company website is hosted on GitHub Pages at `https://terajuciptabina.hellogomogie.com/`. TerajuWorks frontend is hosted separately at `https://terajuworks.hellogomogie.com/`. Both use this Vercel API; GitHub Pages does not serve `/api/*` functions.

`TERAJUWORKS_REPO` optionally selects the repository containing the TerajuWorks calculation-rule master files. It defaults to `terajuciptabina-eng/Terajuworks`. `GITHUB_REPO` remains the company repository for account, quotation, rate and project-control records.

This is a temporary authentication bridge. Replace it later with the proper authentication/database system and migrate the JSON account records.
