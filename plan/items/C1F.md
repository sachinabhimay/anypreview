---
id: C1F
title: "Flaky under load: unit test 'finds a 4,000-character quote with typos without holding the thread over 50 ms'"
status: done
priority: P1
size: S
area: citations
created: 2026-12-10
updated: 2026-12-11
---

Found while checking C3I: packages/react/test/citations.test.ts:237 (C1B) measured a 59 ms task with the machine at load average ~30 (parallel sessions); it passes on a quiet machine. A wall-clock budget in a unit test fails when the runner is busy. Measure what the budget is about (the size of a slice, e.g. work units or a count of yields) or retry the timing on a quiet thread, so the test is not load-dependent.

## Log

- 2026-12-11: done
