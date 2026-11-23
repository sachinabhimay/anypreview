# Releasing and hosting

## npm packages

`@openpreview/core` and `@openpreview/react` are versioned together with [Changesets](https://github.com/changesets/changesets) and published from GitHub Actions with npm trusted publishing, so no npm token is stored anywhere and every release carries a provenance attestation.

### Day to day

1. A pull request that changes a package includes a changeset (`npx changeset`).
2. When it merges, the Release workflow opens or updates a "Version packages" pull request with the version bumps and changelog entries.
3. Merging that pull request publishes to npm and tags the release.

### First release (once)

Trusted publishing is configured per package on npmjs.com, which needs the package to exist, so the very first version is published by hand:

1. Create the `openpreview` organisation on npmjs.com (free for public packages), and turn on two-factor authentication for your account.
2. Locally: `npm login`, then `npx changeset version` (turns the pending changeset into version 0.1.0 and a changelog), commit, then `npm run release`.
3. On npmjs.com, for each package: Settings → Trusted publishing → GitHub Actions, repository `sachinabhimay/doc-preview`, workflow `release.yml`. Then set "Require two-factor authentication and disallow tokens".
4. From then on, releases only come from the workflow.

### Before each release

CI runs typecheck, unit tests, the library and site builds, `publint`, `@arethetypeswrong/cli` and `npm audit`, plus visual tests in three browsers.

## Docs and playground site (`apps/site`)

Live at **https://openpreview.pages.dev**, on the Cloudflare Pages project `openpreview` (a direct-upload project, production branch `main`). The site is a static export (`apps/site/out`).

### Deploying

```bash
npm run build -w @openpreview/core && npm run build -w @openpreview/react
NEXT_PUBLIC_SITE_URL=https://openpreview.pages.dev npm run build:site
npx wrangler pages deploy apps/site/out --project-name openpreview --branch main
```

`--branch main` publishes to production; any other branch name gives a preview URL. Then check the live site:

```bash
SITE_URL=https://openpreview.pages.dev npx playwright test -c playwright.site.config.ts
```

`apps/site/public/_headers` sets security headers and long caching for hashed build files.

### Custom domain

Cloudflare dashboard → Workers & Pages → `openpreview` → Custom domains. Then rebuild with `NEXT_PUBLIC_SITE_URL` set to the new domain, redeploy, and update `homepage` in both package.json files and the links in the READMEs.

### Deploying from CI (optional)

Direct-upload projects cannot later be connected to Git, so deploy from GitHub Actions instead: create a Cloudflare API token with the "Cloudflare Pages: Edit" permission, store it and your account id as repository secrets, and run the commands above in a workflow on pushes to `main`.
