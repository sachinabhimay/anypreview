---
'@anypreview/core': patch
---

Excel editing: typing into a table's header cell now renames the table column too, as Excel does (a blank header becomes "ColumnN", a name another column has gets a number, and a number is stored as text). Before, the saved header and the column name disagreed and Excel offered to repair the file. A formula in a header cell is refused with a message.
