---
id: C3B
title: "Cell and slide citations: group rotation for member shapes, goTo a hidden slide while presenting"
status: done
priority: P2
size: S
area: citations
depends: [C3]
owner: citations-small
branch: claude/citations-small-816336
pr: 54
created: 2026-12-09
updated: 2026-12-09
---

Known limits left by C3. (1) A defined name whose ranges span several sheets resolves as invalid; cite each sheet's range instead, or resolve to several cell ranges on different sheets. (2) goTo of a citation on a hidden slide while presenting shows the first shown slide; show the hidden slide or report it. (3) The rotation of a group is not applied to its member shapes' boxes, so a shape in a rotated group is outlined unrotated. (4) Children of graphic frames (SmartArt, charts) are not listed as citable shapes.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: Narrowed to group rotation and flips for member shapes, and goTo a hidden slide while presenting. Names over several sheets split to C3D (needs per-sheet cell results, M); graphic-frame children split to C3E (needs a SmartArt fixture and stable ids).
- 2026-12-09: in review (#54)
- 2026-12-09: done (#54)
