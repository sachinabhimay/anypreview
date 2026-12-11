---
id: PPT1
title: "PowerPoint 97–2003 (.ppt): read into the slide model, shown by the PowerPoint renderer"
status: done
priority: P0
rank: 3
size: L
area: pptx
depends: [LEG0]
spec: docs/specs/legacy-office.spec.md
owner: legacy-ppt
pr: 91
created: 2026-12-11
updated: 2026-12-11
---

Parse the binary PowerPoint format (MS-PPT: current user, persist directory, document and slide containers, master/layout inheritance, text atoms with style runs, Escher/OfficeArt shapes with preset geometry, fills, lines and pictures from the Pictures stream, tables as grouped shapes, notes) into the Presentation model, so the existing renderer, slideshow, search, extractText and citations work unchanged. Not in scope: editing, animations, embedded OLE/media beyond their picture, PowerPoint 95.

## Log

- 2026-12-11: in review (#91)
- 2026-12-11: done (#91)
