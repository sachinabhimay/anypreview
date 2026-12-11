---
'@anypreview/core': patch
'@anypreview/react': patch
---

Smaller start-up download: `<DocViewer>` no longer loads every parser before a document opens. The viewer's entry is down from 128 kB to 62 kB (gzip), and each format loads its own parsers when it opens, so every format is smaller to open in total (Word 192 → 168 kB, PowerPoint 154 → 129 kB, Excel 169 → 163 kB, CSV 134 → 68 kB). `@anypreview/react` imports single core modules through `@anypreview/core/internal/*`, which is not public API.
