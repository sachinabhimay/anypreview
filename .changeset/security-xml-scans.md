---
'@anypreview/core': patch
---

Security: reading and editing Excel worksheets no longer slows down on crafted XML. Tag scans stop at the next tag instead of rescanning to the end of the part. Moving a cell when rows or columns are inserted or deleted now sets its reference correctly when the cell has no attributes (`<c>`).
