---
id: T-SLEEP
title: "Tests: replace the remaining fixed sleeps (waitForTimeout) with signals"
status: done
priority: P1
size: S-M
area: testing
created: 2026-12-10
updated: 2026-12-11
---

Found by T-LOAD. A fixed sleep long enough on a quiet machine is too short when every core is busy, and wastes time when it isn't. T-LOAD replaced the ones in the `open()` helpers of a11y, headless and i18n with `waitForStable` (tests/visual/fixtures/settle.ts). These remain and did not fail in T-LOAD's runs, but are the same hazard:

- position.spec.ts: `ready()` sleeps 800 ms; after scrolling, 700 ms "for the position to be saved" (poll localStorage `anypreview:positions` instead); `settledScroll` polls every 250 ms (fine, but could be `expect.poll`).
- drafts.spec.ts (500, 1500 ms), large.spec.ts, large2.spec.ts, large3.spec.ts (300–500 ms), print.spec.ts (1000 ms) and selection.spec.ts (300 ms).
- citations-cells.spec.ts and citations-order.spec.ts were left to C3I and C5E.

Done: `rg waitForTimeout tests/visual` finds none (or each remaining one says why a signal can't be used), and a full local run stays green.

## Log

- 2026-12-11: done
- 2026-12-11: One fixed wait stays in drafts.spec.ts: it checks that nothing is written, so there is no signal; a comment says why.
