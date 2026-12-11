---
"@anypreview/core": patch
"@anypreview/react": patch
---

PowerPoint 97–2003 presentations (.ppt) open in the PowerPoint viewer. `parsePpt` reads them into the same slide model as .pptx, following the newest saved edit. It reads masters and title masters with their text styles, text with its paragraph and character runs, OfficeArt shapes mapped to the preset geometries, freeforms, fills, lines, rotation, flips and groups, pictures from the Pictures stream (EMF and WMF as SVG), tables, hyperlinks, backgrounds, hidden slides and speaker notes. The slideshow, search, `extractText` (`type: 'ppt'`) and slide and shape citations work as they do for .pptx. A .ppt's parser is its own lazy chunk. Password-protected and PowerPoint 95 files throw `PptUnsupportedError`.
