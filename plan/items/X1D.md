---
id: X1D
title: "Flaky: xlsx-overflow 'text in a frozen row spills as usual' (spill width off by ~34 px)"
status: todo
priority: P1
size: S
area: excel
created: 2026-12-10
updated: 2026-12-10
---

Found while checking C3I: tests/visual/xlsx-overflow.spec.ts:337 fails about 2 in 20 runs locally in Chromium (--repeat-each=20 --workers=4), on main without the C3I change too. mustSpill('B1').shown.width was 304.7 where the text width was 270.9 (33.8 px apart). The sheet is small (not windowed), with freeze(2, 0). Likely the spill box is measured before a font load or relayout; find the race and fix it in the code.
