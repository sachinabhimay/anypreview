---
id: TC1
title: "Test coverage map: every feature and scenario against the tests that cover it"
status: done
priority: P1
rank: 0
size: M
area: testing
owner: coverage-map
branch: claude/coverage-map-b48376
pr: 80
created: 2026-12-10
updated: 2026-12-10
---

Build docs/testing/coverage.md: for each format and viewer feature (open, navigate, search, zoom, rotate, print, text extraction, citations, editing and save, keyboard, accessibility, errors and corrupt files, large files, themes, i18n) list the scenarios and the Playwright/unit tests covering them, and mark gaps. Add a shared fixture that fails a test on React errors in the console (coordinate with IMG-ROT, which may add one). Output: the map plus one plan item per area of gaps (TC2…), each sized, to be written by area sessions. Fold T1B in.

## Log

- 2026-12-10: claimed by coverage-map
- 2026-12-10: paused and resumed: WIP has coverage-map.mjs, the console-guard fixture (tests/visual/fixtures/test.ts) with optional Chromium JS coverage, e2e-coverage.mjs and @vitest/coverage-v8; every spec imports from ./fixtures/test. img-rot filed no console-error items: the one it saw is W-PDIV.
- 2026-12-10: in review (#80)
- 2026-12-10: done (#80)
