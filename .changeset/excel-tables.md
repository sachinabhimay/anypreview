---
"@anypreview/core": minor
"@anypreview/react": minor
---

Excel: tables (ListObjects) are drawn with their table styles.

- The parser reads `xl/tables/tableN.xml` (name, range, header and totals rows, columns, AutoFilter, style name and options) into `sheet.tables`, and custom table styles from `styles.xml` into `workbook.tableStyles`.
- All 60 built-in styles (`TableStyleLight1–21`, `Medium1–28`, `Dark1–11`) are generated from the workbook's theme colours, so a table follows its theme. Banded rows and columns, first and last column, header and totals rows, stripe sizes and the corner cells of custom styles are honoured.
- Formatting set on a cell (its fill, a border edge, a font colour or weight) wins over the table style, as in Excel.
- Header cells of tables with an AutoFilter show filter buttons. They are drawn only: filtering is not offered yet.
- New exports: `tableCellFormat`, `tableAt`, `builtinTableStyle`, `BUILTIN_TABLE_STYLES`, `TABLE_STYLE_ELEMENTS`.
