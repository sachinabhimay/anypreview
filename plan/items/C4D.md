---
id: C4D
title: "W3C converters: SvgSelector for region polygons, and bottom-left regions given the page height"
status: done
priority: P1
rank: 9
size: S
area: citations
depends: [C4]
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small-816336
pr: 54
created: 2026-12-08
updated: 2026-12-09
---

`toW3C` gives a region's bounding box only, and returns undefined for regions measured from the bottom-left (a selector can't carry the page height). Add an `SvgSelector` for polygons, and a `pageHeight` option to convert bottom-left regions to `viewrect`.

Found while doing C4.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: in review (#54)
- 2026-12-09: done (#54)
