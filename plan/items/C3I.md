---
id: C3I
title: "Citations: goTo cells that are not drawn yet (windowed grid) sometimes never scrolls them into view (flaky on main)"
status: done
priority: P1
rank: 5
size: S
area: citations
depends: [C3]
spec: docs/specs/citations.spec.md
owner: flaky-c3i
branch: claude/flaky-c3i-492f0d
pr: 71
created: 2026-12-09
updated: 2026-12-10
---

tests/visual/citations-cells.spec.ts:132 ('scrolls to rows and columns that are not drawn yet (windowing) and marks them as they mount') fails intermittently in CI: on main (f06cf4e, Chromium, passed on retry), #58 (WebKit, failed twice) and #63 (Chromium, failed twice). The failure is 'element(s) not found' for xlCell('CZ2948') after goTo, so the windowed grid never mounts the target rows/columns in time, or goTo scrolls before the grid has measured. 3,000 rows (windowed above 2,000) and 120 columns (windowed above 64). Find the race (goTo vs grid measure/mount, row and column windowing both needing a scroll), fix it in the code rather than by raising timeouts, and run the test 50 times per browser (--repeat-each) to show it is stable.

## Log

- 2026-12-10: claimed by flaky-c3i
- 2026-12-10: Cause: not a wrong scroll. goTo scrolled right, but the grid reached the range in re-renders, one per step (scroll event: column window, block 0 re-rendered with the new columns; then IntersectionObserver: row blocks 28–29), each a full render of every mounted row (~18k cells in dev-mode React). CI trace: no DOM change for the whole 5 s wait, 3 screencast frames in 5 s; the cell was there ~0.8 s after the timeout. Reproduced on macOS: unthrottled, mount took 2–3 s of the 5 s budget; with CDP Emulation.setCPUThrottlingRate 4 it took 10–11 s and failed every time. A MutationObserver on the grid shows the first commit after goTo lacks the range (fails 3/3 in Chromium before the fix). Fix: goTo mounts the row blocks in view (blocksIn) and the column window for the new position in the same update as the scroll, then shows the real cells once mounted; block 0 is pinned only when there are frozen rows.
- 2026-12-10: Verified: tests/visual/citations-cells.spec.ts:132 --repeat-each=50 passes 50/50 in chromium, firefox and webkit locally (workers 4, load average ~45 from parallel sessions). The commit assertion fails 3/3 in Chromium on the old code. Unit test: packages/react/test/xlsx-windowing.test.ts (blocksIn).
- 2026-12-10: in review (#71)
- 2026-12-10: done (#71)
