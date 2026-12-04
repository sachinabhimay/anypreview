---
'@anypreview/core': patch
'@anypreview/react': patch
---

Excel editing: after F2, the arrow keys move the caret and Ctrl+A selects the cell's text, instead of moving the grid selection. Text detection and spreadsheet parsing avoid regular expressions that slow down on long, unusual input. Empty corner and spacer cells in CSV and Excel tables are plain cells, so screen readers no longer meet hidden header cells.
