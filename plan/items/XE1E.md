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
updated: 2026-12-09
---

Today each row or column change re-reads the restructured file (in place, on the main thread) so the grid matches the save. Fine for normal workbooks; the spec's 200 ms for a 100,000-row sheet with 10,000 formulas is not met or measured. Transform the parsed model instead, or move the transform and parse to the worker without losing the view.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 12
