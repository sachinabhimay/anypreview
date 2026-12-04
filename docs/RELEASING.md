# Releasing and hosting

## npm packages

`@anypreview/core` and `@anypreview/react` are versioned together with [Changesets](https://github.com/changesets/changesets) and staged from GitHub Actions with npm trusted publishing, so no npm token is stored anywhere and every release carries a provenance attestation. The trusted publisher may only stage: a staged version is published when a maintainer approves it with 2FA.

### Day to day

1. A pull request that changes a package includes a changeset (`npx changeset`).
2. When it merges, the Release workflow opens or updates a "Version packages" pull request with the version bumps and changelog entries.
3. Merging that pull request stages both packages on npm (`scripts/stage-release.mjs`, `npm stage publish` in each package folder), tags the release and creates the GitHub releases.
4. Approve the staged versions on npmjs.com → Staged Packages (core first; react depends on it), or with `npm stage list` and `npm stage approve <id>`. Until then they cannot be installed.

### First release (once)

Trusted publishing is configured per package on npmjs.com, which needs the package to exist, so the very first version is published by hand:

1. Create the `anypreview` organisation on npmjs.com (free for public packages), and turn on two-factor authentication for your account.
2. Locally: `npm login`, then `npx changeset version` (turns the pending changeset into version 0.1.0 and a changelog), commit, then `npm run release`.
3. On npmjs.com, for each package: Settings → Trusted publishing → GitHub Actions, repository `sachinabhimay/anypreview`, workflow `release.yml`, no environment. Allowed actions: leave "publish directly" and "manage dist-tags" off (staging is always allowed). Then set "Require two-factor authentication and disallow tokens".
4. From then on, releases only come from the workflow.

### Before each release

CI runs typecheck, unit tests, the library and site builds, `publint`, `@arethetypeswrong/cli` and `npm audit`, plus visual tests in three browsers.

## Docs and playground site (`apps/site`)

Live at **https://anypreview.pages.dev**, on the Cloudflare Pages project `anypreview` (a direct-upload project, production branch `main`). The site is a static export (`apps/site/out`).

### Deploying

```bash
npm run build -w @anypreview/core && npm run build -w @anypreview/react
NEXT_PUBLIC_SITE_URL=https://anypreview.pages.dev npm run build:site
npx wrangler pages deploy apps/site/out --project-name anypreview --branch main
```

`--branch main` publishes to production; any other branch name gives a preview URL. Then check the live site:

```bash
SITE_URL=https://anypreview.pages.dev npx playwright test -c playwright.site.config.ts
```

`apps/site/public/_headers` sets security headers and long caching for hashed build files.

### Custom domain

Cloudflare dashboard → Workers & Pages → `anypreview` → Custom domains. Then rebuild with `NEXT_PUBLIC_SITE_URL` set to the new domain, redeploy, and update `homepage` in both package.json files and the links in the READMEs.

### Deploying from CI

`.github/workflows/deploy-site.yml` deploys the site whenever something it is built from changes on `main` (the site, the library sources, the sample builders, the lockfile), and on demand from the Actions tab. It builds the packages and the site, uploads `apps/site/out` with wrangler, then runs the site smoke tests against https://anypreview.pages.dev.

The job runs in the `docs` environment, which only `main` may use. It needs:

- `CLOUDFLARE_ACCOUNT_ID`: an environment variable (already set).
- `CLOUDFLARE_API_TOKEN`: an environment secret. Create a token in the Cloudflare dashboard → My Profile → API Tokens → Create Token → Custom token, with the permission **Account → Cloudflare Pages → Edit** for your account only, then store it:

```bash
gh secret set CLOUDFLARE_API_TOKEN -R sachinabhimay/anypreview --env docs
```

`gh` asks for the value, so it never lands in your shell history. To deploy by hand, run the commands under "Deploying".
