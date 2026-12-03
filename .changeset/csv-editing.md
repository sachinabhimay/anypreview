---
'@anypreview/core': minor
'@anypreview/react': minor
---

CSV and TSV editing (experimental): with `edit` on, tables become a spreadsheet-style grid: select cells and ranges, type to replace or F2 to edit, Enter/Tab to commit and move, Alt+Enter for a line break, Delete to clear, copy, cut and paste (TSV and HTML), and insert or delete rows and columns. Saving copies untouched rows and line breaks byte for byte and writes edited rows in the file's delimiter, quoting, line ending, encoding and byte-order mark. New `enterBehavior` option. Core: `openCsv` and `csvFromParsed` in `@anypreview/core/edit`, `encodeText`, and `parseCsv`'s row positions are used for saving.
