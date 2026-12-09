---
"@anypreview/react": minor
"@anypreview/core": minor
---

Cell, slide and chart citations across sheets and diagrams.

- A defined name whose ranges are on several sheets resolves to one part a sheet: `CitationResult.sheets` lists them (`{ page, name, cells }`), each sheet's cells are marked, `goTo` opens the first and `next()` / `prev()` step through the others. The Citations panel names the sheets, e.g. "Totals (Summary, Detail)". Core's `resolveGoTo` takes `{ manySheets: true }` for this (C3D).
- SmartArt shapes can be cited by their `modelId` (braces and case don't matter); their ids no longer come from the drawing's `cNvPr`, which are all 0 (C3E).
- Excel chart titles, axis titles and data labels are searchable and part of `extractText`: after the sheet's cells, or as a chart sheet's text. Core exports `sheetCharts` (C0G).
