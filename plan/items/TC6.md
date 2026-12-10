---
id: TC6
title: "Tests: viewer controls (zoom, fit, rotate, page box, search bar, position)"
status: todo
priority: P2
size: M
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Zoom buttons, the zoom menu (Auto, Fit width, Fit page, 100%, steps) and Ctrl/Cmd+= / − / 0, for PDF, Word, PPTX, XLSX, TIFF, code: the reported scale and the drawn page size agree.
- Fit width and fit page at three window sizes; resizing the window refits.
- Zoom keeps the reading position (the same text stays in view).
- Rotate from the toolbar for PDF and a multi-page TIFF: page sizes swap; position kept; rotation remembered when position is remembered.
- Page box: type a number and Enter, out-of-range numbers, prev/next buttons, Home/End and PageUp/PageDown.
- Search bar: Ctrl/Cmd+F opens and focuses it, Enter/Shift+Enter step, the n of m count, No results, Escape closes and clears highlights; Match case and Whole words.
- PDF text selection and copy (text layer), including across two pages.
- PDF outline (bookmarks) in the stock sidebar.
- Position comes back for Word, PPTX and code files, and with rotation.
- Download button: the downloaded name and bytes; full-screen button toggles.
