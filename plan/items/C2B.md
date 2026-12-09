---
id: C2B
title: "Region citations: picture DPI for in/pt, and pages under the PDF page minimum size"
status: done
priority: P1
rank: 8
size: S
area: citations
depends: [C2]
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small-816336
pr: 54
created: 2026-12-08
updated: 2026-12-09
---

Known limits of C2. (1) On pictures, 'in' and 'pt' units use 96 px per inch; a picture's own resolution (JPEG/PNG/TIFF DPI) is ignored. TIFF has it (p.dpi), so a scan's inches could map exactly. (2) PDF pages smaller than .dp-pdf__page's min-width/min-height (200 × 260 px) at the current zoom get a page box larger than the bitmap, and the overlay (fractions of the box) is stretched. (3) Word pages that grow past their set height (min-height) put 'pt'/'in' boxes lower than the page's own coordinates.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: in review (#54)
- 2026-12-09: done (#54)
