---
id: X6H
title: Check X6 status bar figures against Excel
status: todo
priority: P1
rank: 14
size: S
area: excel
depends: [X6]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-09
---

X6 follows Excel's documented status bar rules (figures once two or more cells hold something; text and TRUE/FALSE counted but not added; only Count when an error is selected; Sum/Average in the first numeric cell's number format). Not checked in Excel itself (none installed). Compare a workbook with these cases in Excel for Windows and Mac and fix any difference.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 14
