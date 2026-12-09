---
id: C0H
title: "Excel sheet shapes and text boxes: search reads them, extractText leaves them out"
status: todo
priority: P3
size: S
area: citations
depends: [C0G]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

Found in C0G. Shapes and text boxes floating over a sheet (SheetDrawing kind 'shapes') are drawn with ElementView and have no data-search-skip, so DOM search and citation text read their text, but extractText (core workbookTexts) leaves drawings out. Offsets past the cells then differ between the two. Either add their text after the cells in drawing order (as C0G does for charts, mirroring slideText for the elements) or mark them data-search-skip. Add a built-workbook case to extract-text.spec.ts.
