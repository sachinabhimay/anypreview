---
"@anypreview/core": patch
---

Excel row and column editing no longer leaves wrong references in saved workbooks:
- frozen panes grow and shrink with the rows and columns inside them;
- sparklines and other `extLst` ranges move, and so do form control and OLE object anchors and their linked cells;
- PivotTables move whole, and changes that would cut through one are refused, as in Excel;
- hyperlinks into deleted cells are removed.

Tables now behave as in Excel:
- deleting all of a table's rows or columns removes the table;
- deleting the total row turns totals off;
- a table left without data keeps one row;
- structured references to a deleted column or table (`Table1[Qty]`, `[@Qty]`) become `#REF!`.

`SUM`, `AVERAGE`, `MAX` and `MIN` now return an error found in their arguments, as Excel does.
