---
id: C1F
title: Citations unit test 'a 4,000-character quote … under 50 ms' (C1B) fails on a loaded machine
status: todo
priority: P1
size: S
area: citations
created: 2026-12-10
updated: 2026-12-10
---

`packages/react/test/citations.test.ts:237` ("resolving stays responsive › finds a 4,000-character quote with typos without holding the thread over 50 ms") measures wall-clock time between timer ticks. On a Mac with load average ~28 (several sessions running Playwright) the longest gap was 280 ms, on main as well as with the C5E change, so it fails for reasons outside the code. Found while working on C5E. Make it measure something that doesn't depend on load (for example, how often the matcher yields per unit of work, or a counted budget), or skip the wall-clock bound when the machine is visibly loaded. Don't just raise the number.
