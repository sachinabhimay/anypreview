---
id: PF4
title: Decide React vs direct DOM/canvas for the heaviest views (WebAssembly only for hot spots)
status: todo
priority: P2
rank: 42
size: M
area: perf
spec: docs/benchmarks.md
created: 2026-12-07
updated: 2026-12-10
---

Use the benchmark suite (`npm run bench`) for evidence.

## Log

- 2026-12-10: RA2 numbers (docs/REFACTOR-AUDIT-2026-12.md, benchmarks.md Efficiency baseline): scrolling is 60 Hz in every format (p95 frame 17 ms); the heavy costs are parsing (100k-row workbook 0.7 s, already in the worker) and copying the model to the page; the main-thread heap is the data itself (1M-row CSV 251 MB). Canvas would change none of these. Recommendation: close as 'no rewrite'; reopen if a profile shows React render or commit work over 16 ms in a view. Next gains: PF2, XE1E, a transferable packed cell store for big sheets and CSV.
