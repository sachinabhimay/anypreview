---
'@anypreview/core': minor
'@anypreview/react': minor
---

Word editing: Enter splits a paragraph at the caret, Backspace at its start joins it to the paragraph before and Delete at its end joins the next; Ctrl/⌘+B, I and U (or the small formatting bar over the paragraph) make text bold, italic or underlined. New paragraphs keep the paragraph's style and numbering; a section break stays with the last part and is never joined away. Saving still rewrites only the edited paragraphs: runs keep their own formatting XML with only the switched properties changed. Core: `DocxModel` now holds each edited paragraph as parts of runs (`DocxPart`, `DocxRun`), and `setRunFormat` switches bold, italic and underline in a `<w:rPr>`.
