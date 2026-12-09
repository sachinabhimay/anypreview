---
id: TC1
title: "Test coverage map: every feature and scenario against the tests that cover it"
status: in-progress
priority: P1
rank: 0
size: M
area: testing
owner: coverage-map
branch: claude/coverage-map
created: 2026-12-10
updated: 2026-12-10
---

Build docs/testing/coverage.md: for each format and viewer feature (open, navigate, search, zoom, rotate, print, text extraction, citations, editing and save, keyboard, accessibility, errors and corrupt files, large files, themes, i18n) list the scenarios and the Playwright/unit tests covering them, and mark gaps. Add a shared fixture that fails a test on React errors in the console (coordinate with IMG-ROT, which may add one). Output: the map plus one plan item per area of gaps (TC2…), each sized, to be written by area sessions. Fold T1B in.

## Log

- 2026-12-10: claimed by coverage-map
- 2026-12-10: paused (WIP on claude/coverage-map-b48376). Done: scripts/coverage-map.mjs (lists Playwright and Vitest titles, tags by format and feature, `--check` validates doc links), tests/visual/fixtures/test.ts (console guard, auto: fails on pageerror and React errors and warnings; ALLOWED list with W-PDIV; optional PW_COVERAGE=1 Chromium JS coverage), scripts/e2e-coverage.mjs (merges it), every spec imports from ./fixtures/test, @vitest/coverage-v8 added. Next: run the unit coverage (vitest --coverage per package) and the Chromium suite with the guard (limited workers); file the console errors not already filed by img-rot (see img-rot-react-errors.md in the session notes), allow-listing them with ids; write docs/testing/coverage.md (gaps seen so far: password prompt and wrong password, zoom and fit buttons, image and TIFF rotation, download, archive navigation, media playback, empty and corrupt files per format, search match case and whole words, Ctrl+F, full screen, custom renderers, crypto unit tests); add the TC2… gap items and fold in T1B; npm script for coverage; open the PR.
