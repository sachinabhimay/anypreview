---
id: XE1H-2
title: "Excel: renaming a table column by editing its header does not update structured references (Table1[Old])"
status: todo
priority: P1
size: S-M
area: excel
depends: [XE1H]
spec: docs/specs/excel.spec.md
created: 2026-12-09
updated: 2026-12-09
---

XE1H makes a header cell edit rename the table column, as Excel does. Excel also rewrites structured references to the old name in every formula, defined name, calculatedColumnFormula and totalsRowFormula; we don't, so those formulas break (show #REF! or #NAME? after a recalculation). Rename them with the formula tokeniser (packages/core/src/xlsx/refs.ts scanFormulaRefs), or refuse the header edit while a structured reference uses the column.
