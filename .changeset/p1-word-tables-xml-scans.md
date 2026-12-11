---
'@anypreview/core': patch
'@anypreview/react': patch
---

Word: a table row taller than a page now breaks across pages between its lines, as Word does, instead of being cut off at the page edge. Rows marked "Allow row to break across pages" off (`w:cantSplit`, now read as `TableRow.cantSplit`) stay whole. A paragraph holding a drawing or a text box is drawn as a `<div role="paragraph">`, so the markup is valid HTML and React no longer warns. Security: the remaining XML element scans in Excel and Word editing, and the HTML and email viewers' `<head>` insertion, are linear on crafted files.
