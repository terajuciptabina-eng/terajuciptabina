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

## Relationship with TerajuWorks

**Teraju Ciptabina Resources is the company. TerajuWorks is a separate technology product developed and owned by the company.**

- Corporate website: https://terajuciptabina.hellogomogie.com/
- TerajuWorks product website: https://terajuworks.hellogomogie.com/
- Complete TerajuWorks source repository: https://github.com/terajuciptabina-eng/Terajuworks

The TerajuWorks repository is the sole source repository for the product: frontend, API Worker, Auth Worker, D1 migrations, tests, product assets and deployment/operations workflows. This corporate repository retains only company-level references to the product, such as marketing links, investor information and brand assets. It does not contain TerajuWorks application or backend source.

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
- Keep all TerajuWorks product changes, including frontend and Cloudflare Workers, in the dedicated `terajuciptabina-eng/Terajuworks` repository.
- Never commit API keys, OAuth secrets, payment credentials, passwords, private customer data or other secrets.
- Avoid unrelated edits to production routing and domain configuration.
- Prefer correcting the actual source file over layering fixes or duplicating scripts.

## Important separation of production systems

| System | Production address | Source / responsibility |
|---|---|---|
| Company website | https://terajuciptabina.hellogomogie.com/ | This repository; GitHub Pages |
| TerajuWorks frontend | https://terajuworks.hellogomogie.com/ | `terajuciptabina-eng/Terajuworks`; GitHub Pages |
| TerajuWorks authentication | https://auth.hellogomogie.com | Cloudflare Auth Worker maintained in the dedicated TerajuWorks repository |
| TerajuWorks API | https://api.hellogomogie.com | Cloudflare API Worker maintained in the dedicated TerajuWorks repository |

The company website must remain independent from TerajuWorks frontend deployments. A change to the TerajuWorks application must not unintentionally modify the corporate website.

## Documentation ownership

- This README documents the **company website repository** and its boundaries.
- The dedicated TerajuWorks repository README documents the complete product, including frontend, Workers, migrations, tests and deployment.
