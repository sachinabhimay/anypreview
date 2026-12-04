---
'@anypreview/core': minor
'@anypreview/react': minor
---

Word editing (experimental): with `edit` on, click a paragraph to edit its text in place, keeping each run's formatting (Shift+Enter for a line break, paste as plain text). Saving rewrites only the edited paragraphs in `word/document.xml`; every run keeps its formatting XML and everything else is kept byte for byte. Paragraphs with links, fields, pictures, notes, comment ranges or tracked changes are not editable yet. Core: `parseDocx(bytes, { sources: true })`, `parseXml(xml, { positions: true })`, and `openDocxForEditing`, `paragraphPart`, `readParagraphXml`, `writeParagraphParts` in `@anypreview/core/edit`.
