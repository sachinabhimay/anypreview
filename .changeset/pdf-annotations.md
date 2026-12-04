---
'@anypreview/react': minor
---

PDF annotation tools (experimental): with `edit` on, every PDF can be annotated in Editing mode with pdf.js's own editors: highlight, free text, drawing and images, plus select to move, resize and delete. Annotations and form changes share one undo history and are saved as an incremental update. The editors' code and stylesheet load only when editing is on. New `tools`, `tool` and `setTool` on `controller.editing`, and a `tools` toolbar item.
