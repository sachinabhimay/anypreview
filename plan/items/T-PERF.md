---
id: T-PERF
title: "Unit tests: wall-clock bounds fail under load (selectionStats 'a million numbers within 50 ms')"
status: done
priority: P1
size: S
area: testing
created: 2026-12-10
updated: 2026-12-11
---

Found in SEC2 (#78): packages/core/test/xlsx-names.test.ts 'sums a million numbers within 50 ms' failed once in a full npm test run on a loaded machine (other sessions building), then passed 3 of 3 alone. A fixed 50 ms bound is a flaky signal. Options: compare against a baseline measured in the same run (e.g. at most N× a trivial loop over the same data), take the best of several runs, or move the bound to the benchmarks (npm run bench). Check the other timing-bounded unit tests the same way, including the SEC1/SEC2 hostile-input tests, which use a generous 500 ms bound.

## Log

- 2026-12-11: done
