---
id: TC3
title: "Tests: Word editing and save round trips"
status: todo
priority: P1
size: M
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Edit text inside a table cell, a list item (marker and level kept), a heading; save; the XML diff touches only that paragraph.
- Saved DOCX reopens in the viewer with the edit in place (round trip), and passes an OOXML package check like XE1H's (no repair needed).
- Edit a paragraph on a page of a long document that was not drawn at first (scroll there, type, save).
- Editing with tracked changes in the file: editing a paragraph that holds an insertion keeps the other changes.
- Headers, footers, footnotes and text boxes are not editable (and say so), and their text survives a save.
- RTF, ODT and DOC: Editing is not offered.
- Suggest mode, if offered: what it records, or that it is hidden for Word.
- Drafts: a Word edit and an accepted change come back after a reload.
- Comments are shown with their anchors and authors (DOM).
