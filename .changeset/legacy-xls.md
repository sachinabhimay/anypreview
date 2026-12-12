---
"@anypreview/core": patch
"@anypreview/react": patch
---

Excel 97–2003 workbooks (.xls) open in the Excel viewer. `openXls` and `parseXls` read BIFF8 into the same workbook model as .xlsx: sheets with their hidden and very hidden states, shared strings with rich text, fonts, number formats, cell formats (alignment, wrap, indent, rotation, borders, fills) and the palette, 1904 dates, defined names, numbers, text, booleans, errors and formulas with their cached results (and their text in the formula bar, shared formulas included), column widths, row heights, hidden rows and columns, merged cells, frozen panes, gridlines, tab colours, hyperlinks and notes. Selection figures, Go To, search, `extractText` (`type: 'xls'`) and cell citations work as they do for .xlsx. Sheets are read when first shown; an .xls's parser is its own lazy chunk. Password-protected and Excel 5/95 workbooks throw `XlsUnsupportedError`, and the viewer names them.
