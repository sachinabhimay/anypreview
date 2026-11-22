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

A static export (`apps/site/out`), so any static host works. Recommended: **Cloudflare Pages** (free, unlimited bandwidth, commercial use allowed, global CDN, preview deployments for pull requests).

Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git, choose the repository, then:

| Setting | Value |
| --- | --- |
| Build command | `npm ci && npm run build -w @openpreview/core && npm run build -w @openpreview/react && npm run build:site` |
| Build output directory | `apps/site/out` |
| Environment variable | `NODE_VERSION=24`, and `NEXT_PUBLIC_SITE_URL=https://<your domain>` once you have one |

Add a custom domain (for example `openpreview.dev`) under the project's Custom domains, then update `NEXT_PUBLIC_SITE_URL` and the `homepage` field in both package.json files.

Alternatives: GitHub Pages (free, but needs a base path unless you use a custom domain) or Netlify. Avoid Vercel's free Hobby plan if the site will carry sponsorship or ads: that plan is for non-commercial use.
