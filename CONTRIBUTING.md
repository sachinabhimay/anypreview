# Contributing to AnyPreview

Thanks for helping. The most valuable contribution is a file that renders wrongly: it becomes a regression test that protects everyone.

## Reporting a rendering problem

Open an issue with:

- The file, or a small file that shows the same problem. Remove anything private first.
- What you expected (a screenshot from Word, Excel, PowerPoint or Acrobat helps) and what you saw.
- Your browser and operating system.

## Development

```bash
npm install
npm run dev          # demo app at http://localhost:5173
npm run dev:site     # docs and playground at http://localhost:5300
npm run lint         # oxlint (warnings fail)
npm test             # unit tests (core and react)
npm run typecheck
npm run test:visual  # browser tests (run `npx playwright install` once)
npm run test:docker  # the same tests in CI's Linux container (optional; CI runs them on every PR)
npm run size         # bundle size per format against the budgets (build the packages first)
npm run bench        # performance benchmarks (manual, see docs/benchmarks.md)
```

### Bundle-size budgets

`npm run size` bundles a minimal app that renders `<DocViewer>` from the built `packages/react` and `packages/core`, the way a consumer's bundler would (minified, code-split, third-party dependencies included, React left out). It then reports the gzip and brotli size of what each format costs: `base` is what loads with the viewer, and each format (`pdf`, `docx`, `xlsx`, `csv`, …) is what opening that kind of file adds, workers included. On-demand chunks such as `pdf+editing` are listed on their own. Shiki's per-language grammars and themes are not counted.

CI fails when a format goes over its budget in `scripts/bundle-size/budgets.json` and prints the table in the job summary. If the growth is intended, run `npm run size:update` (today's sizes plus 5%, at least 512 bytes) and commit the budgets file with your change.

## Pull requests

CI runs only what a change needs: pull requests that touch only text (`docs/`, Markdown, changesets) skip the builds and browser tests, and changes to the docs site (`apps/site/`) skip the visual tests, and changes to the benchmark suite (`benchmarks/`) run only the checks. Everything runs on `main` and for any change to the library, tests, demo, dependencies or workflows. The rules are in `scripts/ci-changes.sh`; the "CI passed" check sums up the jobs that ran.

Changes to `.github/workflows/` are also linted with [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://docs.zizmor.sh/). To run them before pushing: `uvx zizmor@1.33.1 .github/workflows` and `uvx --from actionlint-py --with shellcheck-py actionlint`. Checkouts set `persist-credentials: false` unless a later step pushes with git.


1. Pick an item with `npm run plan -- next` (see [plan/README.md](plan/README.md)), claim it, branch from `main`, and keep each pull request to one change. Anything you leave for later becomes a plan item in the same change.
2. Add or update tests. Prefer behaviour and geometry checks (text, positions, sizes, saved file contents) over screenshots; rendering fixes need a sample file. Run the tests natively; CI runs them on Linux. If the rendering changes on purpose, refresh the Linux baselines with the "Update screenshots" workflow (below); `npm run test:docker:update` does the same locally if you have Docker.
3. Run `npx changeset` and describe the change for the changelog, unless it only touches docs, tests or the apps.
4. Keep dependencies minimal: no deprecated or unmaintained packages, nothing under AGPL or non-commercial licences.

By contributing you agree that your contributions are licensed under the MIT licence.

## Updating the Linux screenshot baselines

Screenshot baselines are kept per browser and per OS, and CI compares against the Linux ones in `tests/visual/__screenshots__/<browser>/linux/`. When a change alters the rendering on purpose, let CI write them:

1. Push your branch (a branch of this repository: the workflow cannot push to forks, so contributors from forks ask a maintainer, or use `npm run test:docker:update`). The branch needs the workflow file, so merge `main` first if it is older than the workflow.
2. Run the **Update screenshots** workflow **on your branch**: in the Actions tab, pick your branch under "Use workflow from", or with the GitHub CLI:

   ```bash
   gh workflow run update-screenshots.yml --ref my-branch -f specs="tests/visual/docx.spec.ts" -f browsers="chromium webkit"
   ```

   `specs` (spec files or filters) and `browsers` are optional; the default is every spec in all three browsers. Add `-f dry_run=true` to see the commit in the run summary without pushing it.
3. It runs `playwright test --update-snapshots=changed` in the same Playwright container CI uses (the version in the branch's `package-lock.json`), commits only the changed or new `linux/*.png` files to your branch as "Update Linux screenshot baselines (…)", and gets CI going on that commit: a push with the workflow token leaves the pull request's CI run waiting for approval, so the workflow approves that run itself (with no open pull request, it starts CI on the branch). Nobody needs to re-run anything. Pull, then look at the new images in the pull request before merging.

Running on the branch keeps its code out of `main`'s cache scope. It refuses `main`, the default branch, protected branches and tags, and pushes fast-forward only: if you push while it runs, it pushes nothing, so run it again. If a test fails for another reason than a screenshot, nothing is committed; the Playwright report is attached to the run.
