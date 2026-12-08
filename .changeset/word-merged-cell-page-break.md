---
"@anypreview/react": patch
---

Word and RTF: a vertically merged table cell cut by a page break is drawn on both pages, as Word does, so the other cells of the continued rows stay in their own columns instead of shifting left. The piece on the next page continues the merge under any repeated header rows, with the same shading and borders.
