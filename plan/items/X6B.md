---
id: X6B
title: Excel status bar leaves out rows hidden by a filter, as Excel does
status: todo
priority: P2
size: S
area: excel
depends: [X3, X6]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-08
---

X6's status bar adds up every cell in the selection, hidden rows included. Excel leaves out rows hidden by an AutoFilter (but keeps manually hidden rows). Once X3 hides filtered rows, skip them in selectionStats (core/src/xlsx/aggregate.ts).
