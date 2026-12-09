---
id: C3E
title: "Slide citations: SmartArt and other graphic-frame children as citable shapes"
status: done
priority: P3
size: S
area: citations
depends: [C3]
spec: docs/specs/citations.spec.md
owner: citations-sheets-slides
branch: claude/citations-sheets-slides
pr: 57
created: 2026-12-09
updated: 2026-12-09
---

Split from C3B. SmartArt is drawn from its stored drawing as a group, but its drawn shapes take their ids and names from the drawing part, which can collide with the slide's ids and are often empty. Give them stable ids (the drawing's modelId), check their boxes against the drawn diagram with a SmartArt fixture, and decide whether chart parts (plot area, series) are citable.

## Log

- 2026-12-09: claimed by citations-sheets-slides
- 2026-12-09: in review (#57)
- 2026-12-09: done (#57)
