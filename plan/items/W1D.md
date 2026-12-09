---
id: W1D
title: "Word: merged cell whose last row has an exact height grows instead of clipping as Word does"
status: todo
priority: P2
size: S
area: word
created: 2026-12-09
updated: 2026-12-09
---

Found while fixing W1B. A vertically merged cell's content that needs more room than its rows makes the last row taller (`mergedRowHeights` in `packages/react/src/renderers/docx/paginate.ts`), also when that row has an exact height (`w:hRule="exact"`, RTF `\\trrh-N`). Word keeps an exact row at its height and clips the cell's content. No content is lost here (more is shown than in Word), so it is a fidelity issue.

Done looks like: the measurements say which rows are exact, `mergedRowHeights` and `mergedPiece` don't grow them, and the merged content is clipped at the cell's bottom. Unit test in `paginate.test.ts`.
