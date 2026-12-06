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
npm run test:docker  # the same tests in CI's Linux container, on a snapshot: run before pushing
npm run bench        # performance benchmarks (manual, see docs/benchmarks.md)
```

## Pull requests

CI runs only what a change needs: pull requests that touch only text (`docs/`, Markdown, changesets) skip the builds and browser tests, and changes to the docs site (`apps/site/`) skip the visual tests, and changes to the benchmark suite (`benchmarks/`) run only the checks. Everything runs on `main` and for any change to the library, tests, demo, dependencies or workflows. The rules are in `scripts/ci-changes.sh`; the "CI passed" check sums up the jobs that ran.


1. Branch from `main` and keep each pull request to one change.
2. Add or update tests. Rendering fixes need a sample file and a visual test. If the rendering changes on purpose, refresh the Linux baselines with `npm run test:docker:update` and commit them.
3. Run `npx changeset` and describe the change for the changelog, unless it only touches docs, tests or the apps.
4. Keep dependencies minimal: no deprecated or unmaintained packages, nothing under AGPL or non-commercial licences.

By contributing you agree that your contributions are licensed under the MIT licence.
