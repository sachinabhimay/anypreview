---
id: T1B
title: "Excel behaviour suite: complex sheets, formulas and 150+ tests"
status: todo
priority: P1
rank: 13
size: M
area: testing
depends: [T1]
spec: docs/specs/excel.spec.md
created: 2026-12-07
updated: 2026-12-10
---

T1 added the workbook builder (tests/visual/fixtures/xlsx.ts), the page helpers (fixtures/xlsx-page.ts) and 96 behaviour tests (overflow matrix, first editing checks). Grow it to 150+: complex sheets (many styles, merges across frozen edges, hidden rows, conditional formats with overflow, data bars and icons), more formula edits (references, recalculation chains, errors), multi-sheet saves, and a test per new X/XE item as it lands.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 13
- 2026-12-10: folded into TC2 (TC1 coverage map, docs/testing/coverage.md): its scenarios are listed there; done when TC2 is done
