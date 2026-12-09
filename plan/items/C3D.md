---
id: C3D
title: "Cell citations: defined names whose ranges span several sheets"
status: done
priority: P3
size: M
area: citations
depends: [C3]
spec: docs/specs/citations.spec.md
owner: citations-sheets-slides
branch: claude/citations-sheets-slides
pr: 57
created: 2026-12-09
updated: 2026-12-09
---

Split from C3B. A defined name whose ranges are on several sheets resolves as invalid today. Resolve it to one cell range per sheet: the result needs cells grouped by sheet (CitationResult.cells is one sheet's today), the panel and goTo need to choose a sheet, and the grid paints each sheet's part. Until then, cite each sheet's range.

## Log

- 2026-12-09: claimed by citations-sheets-slides
- 2026-12-09: in review (#57)
- 2026-12-09: done (#57)
