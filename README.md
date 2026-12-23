# Teraju Ciptabina Resources — Corporate Website

This repository is the source repository for the **Teraju Ciptabina Resources** corporate website.

- **Company:** Teraju Ciptabina Resources
- **Website:** https://terajuciptabina.hellogomogie.com/
- **Hosting:** GitHub Pages
- **Production branch:** `main`
- **Custom domain file:** `CNAME`
- **Primary entry point:** `index.html`

The company website represents the business, its services, corporate information, project portfolio, accreditations and contact channels. It is not the standalone TerajuWorks frontend repository.

## Company and services

Teraju Ciptabina Resources is a Malaysian design-and-build / construction services business. The website presents the company's work and service areas, including:

- Home renovation
- New house construction
- Renovation permit assistance
- Interior and design-and-build services
- Archicad training and related digital design capability

The live website and its page content are the authoritative source for current public-facing service descriptions. Do not add unverified company credentials, project claims, certifications or commercial promises to documentation.

## Website map

| Path / directory | Purpose |
|---|---|
| `index.html` | Corporate homepage and primary public landing page |
| `corporate.html` | Company / corporate management information |
| `careers.html` | Careers information |
| `contact/` | Contact-related pages and resources |
| `portfolio/` | Company project portfolio |
| `product/` | Company product and service-related pages |
| `investor/` | Investor information |
| `kelas-archicad/` | Archicad class information and related pages |
| `fbwa/`, `threadswa/` | Social / messaging-related web resources |
| `images/` | Website imagery and brand assets |
| `app-icons/` | PWA and device icon assets |
| `manifest.webmanifest` | Website progressive-web-app metadata |
| `404.html` | GitHub Pages not-found page |
| `CNAME` | Custom domain configuration |

The repository also contains the `TerajuWorks/` website subdirectory and a `workers/` directory. These are distinguished below so the corporate website and the separate TerajuWorks product are not confused.

## Relationship with TerajuWorks

**Teraju Ciptabina Resources is the company. TerajuWorks is a separate technology product developed and owned by the company.**

- Corporate website: https://terajuciptabina.hellogomogie.com/
- TerajuWorks product website: https://terajuworks.hellogomogie.com/
- Dedicated TerajuWorks frontend repository: https://github.com/terajuciptabina-eng/Terajuworks

The dedicated `terajuciptabina-eng/Terajuworks` repository is the source of the production TerajuWorks frontend. This repository is not a substitute for that frontend repository.

For historical and deployment reasons, this company repository also contains:
- `TerajuWorks/` — a product-related subdirectory retained in this repository.
- `workers/api/` — Cloudflare API Worker source used by the TerajuWorks application.
- `workers/auth/` — Cloudflare authentication gateway source used by the TerajuWorks application.
- `.github/workflows/terajuworks-*.yml` — CI, migration, backup and deployment workflows for those Workers.

Those folders are engineering/runtime components co-located in this repository; they do not change the primary identity of this repository as the Teraju Ciptabina Resources corporate website repository. Product feature documentation belongs in the dedicated TerajuWorks frontend README and the relevant Worker documentation.

## Hosting and deployment

The corporate website is a static website published through GitHub Pages.

1. Make and review website changes on a feature branch.
2. Preserve the existing custom-domain configuration in `CNAME`.
3. Merge approved changes into `main`.
4. Allow GitHub Pages to publish the updated static site.
5. Verify the affected public page at https://terajuciptabina.hellogomogie.com/.

Do not replace the corporate website domain with the TerajuWorks domain. Do not alter the corporate site's DNS, CNAME or routing while working on the TerajuWorks product unless the task explicitly concerns the corporate website.

## Repository conventions

- `main` is the production source branch.
- Keep company website content, assets and links aligned with the company's actual services and public identity.
- Keep TerajuWorks product frontend changes in the dedicated `terajuciptabina-eng/Terajuworks` repository.
- Keep Cloudflare Worker changes in their existing `workers/api` or `workers/auth` source folders when the task explicitly concerns those services.
- Never commit API keys, OAuth secrets, payment credentials, passwords, private customer data or other secrets.
- Avoid unrelated edits to production routing and domain configuration.
- Prefer correcting the actual source file over layering fixes or duplicating scripts.

## Important separation of production systems

| System | Production address | Source / responsibility |
|---|---|---|
| Company website | https://terajuciptabina.hellogomogie.com/ | This repository; GitHub Pages |
| TerajuWorks frontend | https://terajuworks.hellogomogie.com/ | `terajuciptabina-eng/Terajuworks`; GitHub Pages |
| TerajuWorks authentication | https://auth.hellogomogie.com | Cloudflare Auth Worker source in `workers/auth/` |
| TerajuWorks API | https://api.hellogomogie.com | Cloudflare API Worker source in `workers/api/` |

The company website must remain independent from TerajuWorks frontend deployments. A change to the TerajuWorks application must not unintentionally modify the corporate website.

## Documentation ownership

- This README documents the **company website repository** and its boundaries.
- `workers/api/README.md` documents the TerajuWorks API Worker.
- `workers/auth/README.md` documents the TerajuWorks authentication Worker.
- The dedicated TerajuWorks frontend repository README documents product pages, modules, frontend architecture and its deployment process.
