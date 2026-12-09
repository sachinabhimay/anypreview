---
id: XPERF1
title: "Excel grid: re-render only the row blocks that changed (memoize per block)"
status: todo
priority: P2
size: M
area: excel
created: 2026-12-10
updated: 2026-12-10
---

Found in C3I: every SheetGrid render (selection, a mounted block's height, a citation paint, a column window change) re-renders every mounted row, ~6k cells per 100-row block in a 60-column window; in dev-mode React a 300-row window takes 0.6–1.6 s per commit on a loaded Mac and longer on CI. Memoize each block's rows on what they read (layout, column window, styles, selection/range rows, cited rows, sizes), so a change re-renders only the blocks it touches. Measure with the C3I repro (CDP Emulation.setCPUThrottlingRate 4 on tests/visual/citations-cells.spec.ts:132) before and after.
