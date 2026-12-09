---
id: X1C
title: "Excel overflow: measure rich text and conditional-format fonts exactly"
status: todo
priority: P1
rank: 18
size: S
area: excel
spec: docs/specs/excel.spec.md
created: 2026-12-07
updated: 2026-12-09
---

X1 decides whether text overflows, and how far, by measuring the cell's text with its base font (canvas measureText). Rich-text runs with other sizes or fonts, and conditional formats that change the font, are measured with the base font, so such a title can stop a few px short or run one column too far. Measure run by run with each run's font, and use the CF font when it applies.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 18
