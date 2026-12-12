---
id: XLS1
title: "Excel 97–2003 (.xls): read into the workbook model, shown by the Excel renderer"
status: done
priority: P0
rank: 4
size: L
area: excel
depends: [LEG0]
spec: docs/specs/legacy-office.spec.md
owner: legacy-xls
branch: claude/legacy-xls-359016
pr: 94
created: 2026-12-11
updated: 2026-12-12
---

Parse BIFF8 (MS-XLS: workbook globals, SST, XF/FONT/FORMAT, BOUNDSHEET, cell records incl. RK/MULRK/LABELSST/FORMULA cached results, MERGEDCELLS, COLINFO/ROW sizes, hidden rows/columns, DEFINEDNAME, hyperlinks, frozen panes, conditional formats where simple) into the workbook reader the Excel renderer uses (openWorkbook), so viewing, selection stats, search, extractText and cell citations work unchanged. Formulas show their cached values; BIFF5/Excel 95 files say so. Not in scope: editing and saving, charts (follow-up), pivot tables.

## Log

- 2026-12-11: in review (#94)
- 2026-12-12: done (#94)
