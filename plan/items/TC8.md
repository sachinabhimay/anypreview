---
id: TC8
title: "Tests: slideshow, theming and right-to-left"
status: todo
priority: P2
size: S
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Slideshow: start, next and previous by arrows, Space and clicks, Escape leaves, hidden slides skipped, full screen; media slides play.
- Speaker notes and transitions, if shown.
- theme=system follows prefers-color-scheme and changes live (emulateMedia).
- CSS custom properties override the chrome colours.
- Dark mode keeps document colours (page white, cell fills, slide backgrounds); only the chrome changes (computed styles).
- RTL while editing: arrows in the grid, caret in Word paragraphs, header menus open on the correct side.
- RTL documents: an Arabic or Hebrew Word file, a right-to-left sheet.
