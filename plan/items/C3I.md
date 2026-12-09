---
id: C3I
title: "Citations: goTo cells that are not drawn yet (windowed grid) sometimes never scrolls them into view (flaky on main)"
status: in-progress
priority: P1
rank: 5
size: S
area: citations
depends: [C3]
spec: docs/specs/citations.spec.md
owner: flaky-c3i
branch: claude/flaky-c3i
created: 2026-12-09
updated: 2026-12-10
---

tests/visual/citations-cells.spec.ts:132 ('scrolls to rows and columns that are not drawn yet (windowing) and marks them as they mount') fails intermittently in CI: on main (f06cf4e, Chromium, passed on retry), #58 (WebKit, failed twice) and #63 (Chromium, failed twice). The failure is 'element(s) not found' for xlCell('CZ2948') after goTo, so the windowed grid never mounts the target rows/columns in time, or goTo scrolls before the grid has measured. 3,000 rows (windowed above 2,000) and 120 columns (windowed above 64). Find the race (goTo vs grid measure/mount, row and column windowing both needing a scroll), fix it in the code rather than by raising timeouts, and run the test 50 times per browser (--repeat-each) to show it is stable.

## Log

- 2026-12-10: claimed by flaky-c3i
