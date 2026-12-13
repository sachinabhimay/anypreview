---
id: RA5
title: Split SheetGrid (a 1,073-line function) and useCitationsState into hooks
status: done
priority: P2
size: L
area: quality
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-13
---

RA2 M5. XlsxRenderer.tsx is 1,699 lines; SheetGrid alone is one 1,073-line function. Split it as November's M3 split the file: selection and keyboard, in-cell editing, scrolling and windows, drawings and comments, header menus; pure parts get unit tests. Then viewer/citations.ts useCitationsState (450 lines): resolve, paint, regions, keyboard. No behaviour change; the Excel and citations browser tests pass unchanged. Coordinate with open Excel items (XE*, X*).

## Log

- 2026-12-13: done
- 2026-12-13: SheetGrid and useCitationsState split into modules and hooks; also the Word, PowerPoint and PDF views and the ODT and ODP readers. The map is docs/ARCHITECTURE.md.
