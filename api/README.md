# Temporary GitHub Account API

`auth.js` is the temporary account bridge used by the Homeowner and Contractor Sign Up / Sign In pages.

Required deployment environment variables:

- `GITHUB_TOKEN` — a server-side GitHub token with repository Contents read/write permission.
- `GITHUB_REPO` — optional; defaults to `terajuciptabina-eng/terajuciptabina`.

The GitHub token must never be placed in frontend HTML or JavaScript.

API CORS explicitly allows the production company domain (`https://terajuciptabina.hellogomogie.com`) and retains the existing GitHub Pages and Vercel origins. Do not replace this allowlist with a wildcard.

The deployed API remains on the Vercel backend:
`https://terajuciptabina.vercel.app/api/auth`

The company website is hosted separately on GitHub Pages at `https://terajuciptabina.hellogomogie.com/`. GitHub Pages is static hosting and does not serve the `/api/*` functions.

This is a temporary authentication bridge. Replace it later with the proper authentication/database system and migrate the JSON account records.
