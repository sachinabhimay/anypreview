---
id: T-XLSMS
title: The .xls first-screen timing test goes over its second in full local runs
status: todo
priority: P2
size: S
area: testing
created: 2026-12-13
updated: 2026-12-13
---

legacy-xls.spec.ts:113 asserts the first screen of a 65,536-row .xls comes in under 1,000 ms. Alone it takes about 560-620 ms, but with five browsers running at once it took 1,049 and 1,084 ms in two of three full Chromium runs (13 Dec 2026), and main fails the same way when its copies run in parallel. Measure the best of several runs, as CONTRIBUTING.md asks of timing assertions.
