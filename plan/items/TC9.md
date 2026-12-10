---
id: TC9
title: "Tests: headless and custom-renderer API, prop changes, load failures"
status: todo
priority: P2
size: S
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- A custom renderer for a new kind, and one that overrides a built-in renderer (priority).
- The imperative handle: getState fields after each call, download, print, search, citations.
- Changing the file prop while one is loading shows only the last file (no stale render, no console error); unmount while loading; two viewers on one page with separate state.
- onError/onLoad (or the equivalents) get the right payloads.
- A renderer chunk that fails to load (route abort) shows a message and can be retried.
- Blob, File, ArrayBuffer and URL sources give the same result.
