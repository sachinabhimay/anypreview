---
"@anypreview/react": minor
---

Excel: text overflows into neighbouring cells as Excel draws it. Report titles are no longer squeezed into one cell.

- Left-aligned and General text spills right, right-aligned text spills left, and centred text spills both ways, centred on its cell. Center Across Selection (`centerContinuous`) is centred across its run of empty cells.
- Overflow stops, and the text is clipped, at the next cell with a value (including a formula that returns `""`), at a merged cell and at the frozen-pane edge. Before, left-aligned text ran over the value next to it.
- Text formula results overflow too. Numbers, dates, booleans, errors, and wrapped, shrunk or rotated text never do.
- Overflow is computed from the sheet, not from the drawn cells, so it is the same at every zoom and in wide sheets whose columns are drawn only near the view: text from a column that isn't drawn still shows where it spills. Right-to-left sheets are mirrored.
- The active cell's frame is drawn above overflowing text, and clicks on a covered cell select that cell.
