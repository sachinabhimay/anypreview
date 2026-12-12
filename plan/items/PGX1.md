---
id: PGX1
title: "Toolbar: drop the format badge when the file name already shows the same extension"
status: todo
priority: P3
size: S
area: react
created: 2026-12-12
updated: 2026-12-12
---

Since #96 the toolbar keeps a long file name's extension visible (report….docx), so in a narrow toolbar the DOCX badge beside it repeats it and takes room the stem could use. Hide the badge when the name ends with the detected extension (keep it when they differ, e.g. a renamed file).
