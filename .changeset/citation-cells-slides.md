---
"@anypreview/react": minor
"@anypreview/core": minor
---

Citations of spreadsheet cells and of slides and shapes.

- `{ type: 'cells', sheet, range }` marks cells in Excel, ODS, CSV and TSV files: `B2`, `A1:C5`, whole columns `C:E` and rows `3:5`, several areas, sheet-qualified references (`'Q1 data'!B2:B9`) and defined names, workbook- or sheet-scoped. `sheet` is a name or the 1-based place among the sheet tabs. Ranges are clipped to the used range and widened to the merged cells they touch; results carry the cells as `cells`. `goTo` opens the sheet and scrolls the range into view, also in large windowed sheets, where cells get their highlight as they scroll in. An unknown sheet or name resolves as `not-found` (`no-match`), cells outside the sheet or an empty file as `not-found` (`out-of-range`), and a bad reference as `not-found` (`invalid`).
- `{ type: 'slide', slide, shape? }` outlines a slide, or a shape on it found by name, id or place (master and layout decorations are not counted), in PowerPoint and ODP decks. While the slideshow is on, `goTo` shows the cited slide in it.
- The Citations panel names these targets `Summary!B2:D4` and `Slide 3, Title 1`. `toW3C` / `fromW3C` map cells on the first sheet to RFC 7111 CSV fragments (`cell=2,2-4,4`, exported as `CSV_FRAGMENT`).
- Renderers report sheets and slides through `RendererInfo.citationCells` and `citationSlides`. Core's slide elements carry `shapeId`, `shapeName` and `inherited` (from the master or layout).
- Cell and shape citations take their place in document order on their sheet or slide: cells by their top-left cell, shapes by their top edge.
- Fix: quote and character citations in PowerPoint and ODP decks report the slide they are on (they reported slide 1).
