---
id: XE1G
title: "Excel: shift what XE1 leaves alone (frozen pane splits, sparklines and other extLst ranges, form control/OLE anchors, pivot table internals)"
status: done
priority: P1
rank: 1
size: M
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
owner: excel-structure
branch: claude/excel-structure
pr: 63
created: 2026-12-08
updated: 2026-12-09
---

Not moved by XE1: frozen pane `xSplit`/`ySplit` when rows are inserted inside the frozen area, x14 sparkline groups and other extLst ranges (CF and DV extLst are done), form control and OLE object anchors in the sheet XML, pivot table field/item layout (only its location moves), external link caches.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 1
- 2026-12-09: claimed by excel-structure
- 2026-12-09: in review (#63)
- 2026-12-09: done (#63)
