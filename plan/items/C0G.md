---
id: C0G
title: Excel chart text in sheet search and extractText
status: done
priority: P3
size: S
area: citations
depends: [C0C]
spec: docs/specs/citations.spec.md
owner: citations-sheets-slides
branch: claude/citations-sheets-slides
pr: 57
created: 2026-12-09
updated: 2026-12-09
---

C0C made chart titles, axis titles and data labels searchable in Word and PowerPoint (core chartText, read in the same order by search). Excel charts float over the grid (drawings, chart sheets) and the sheet's search reads cells through its index, so they pass searchable={false} and extractText leaves drawings out. Done when a sheet's charts add their chartText lines after the cells (or chart sheets get them as their unit text), search finds them, and extract-text.spec.ts covers budget.xlsx's charts.

## Log

- 2026-12-09: claimed by citations-sheets-slides
- 2026-12-09: in review (#57)
- 2026-12-09: done (#57)
