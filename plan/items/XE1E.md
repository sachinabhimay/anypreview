---
id: XE1E
title: "Excel: row/column changes within 200 ms on 100k-row sheets (no full re-parse on the main thread)"
status: todo
priority: P1
rank: 12
size: M
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-10
---

Today each row or column change re-reads the restructured file (in place, on the main thread) so the grid matches the save. Fine for normal workbooks; the spec's 200 ms for a 100,000-row sheet with 10,000 formulas is not met or measured. Transform the parsed model instead, or move the transform and parse to the worker without losing the view.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 12
- 2026-12-10: RA2 numbers: openXlsx plus the first sheet of a 100,000-row x 8-column workbook takes 0.68-0.74 s in Node on an Apple M5 (5 runs), so each row or column change at that size blocks the main thread for about 0.7 s (3.5x the 200 ms target).
