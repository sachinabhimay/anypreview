---
id: TC4
title: "Tests: PDF forms and annotations round trips"
status: todo
priority: P1
size: S
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Form fields beyond text: checkbox, radio group, combo and list boxes, multi-line text, read-only and required fields; each saved value reopens.
- Annotations (ink, free text, highlight) on page 2+ and on a page with /Rotate 90: saved, reopened, and drawn in the same place (bounding box within 2 px).
- Annotation and signature on a remote (range-loaded) PDF: saving fetches the whole file first.
- Save after undoing some, not all, changes: only the remaining ones are in the incremental update.
- An encrypted PDF: editing tools are not offered (or saving works with the password), and what the viewer says.
