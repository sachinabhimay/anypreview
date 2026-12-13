# Contributing to AnyPreview

Thanks for helping. The most valuable contribution is a file that renders wrongly: it becomes a regression test that protects everyone.

## Reporting a rendering problem

Open an issue with:

- The file, or a small file that shows the same problem. Remove anything private first.
- What you expected (a screenshot from Word, Excel, PowerPoint or Acrobat helps) and what you saw.
- Your browser and operating system.

## Development

How the code is organised, and the steps to add a format, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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

### Running the browser tests locally

```bash
npx playwright install                           # once: the browsers
npm run corpus:fetch                             # once: the real-file corpus (corpus/README.md)
npx playwright test --project=chromium --update-snapshots=missing   # first run in a checkout
npx playwright test --project=chromium           # then: compare
npx playwright test tests/visual/rtf.spec.ts     # one spec, every browser
```

- **Local baselines.** Screenshots are compared against per-OS baselines. Only the Linux ones are committed; the macOS and Windows ones are git-ignored and written on the first run in each checkout (a new worktree too). Until they exist, every screenshot test fails with "A snapshot doesn't exist". Run once with `--update-snapshots=missing`, look at what it wrote, then compare. The same applies after `npm run corpus:fetch` brings new files.
- **A dev server per checkout.** Playwright starts the demo's Vite dev server on a port derived from the checkout's path (CI uses 5199; set `PW_PORT` to choose one). It only reuses a server already running on that port when it serves the same checkout (it checks `/__checkout/<id>.txt`). Two worktrees therefore never test against each other's code. If two paths happen to hash to the same port, the second run stops with "port already in use" instead of testing the wrong code; set `PW_PORT` for one of them.
- **Workers and load.** Playwright uses half the CPU cores by default. A full Chromium run takes 5 to 9 minutes on a 10-core Mac and is expected to be green. Other heavy work on the machine (another checkout's test run, a build) makes tests time out, not fail on their own: a load average far above the core count is the sign. Then run one suite at a time, or pass `--workers=2`.
- **Writing tests that hold under load.** Wait for a signal, never a fixed time. `waitForStable(page)` in `tests/visual/fixtures/settle.ts` waits until the viewer has loaded, fonts and images are in, PDF pages are painted and the DOM has stopped changing. Use `expect(...).toHave…` and `expect.poll` for anything after that. Renderers lay out again when web fonts arrive, so measure geometry, or click by position, only after the page has settled. Timing assertions (long tasks, durations) compare the best of several runs.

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
