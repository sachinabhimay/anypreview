---
id: C3C
title: "Cell and slide citations: document order among other citations on the same sheet or slide"
status: done
priority: P2
size: S
area: citations
depends: [C3, C5B]
owner: citations-c3
pr: 52
created: 2026-12-09
updated: 2026-12-09
---

Cell and slide citations carry no start offset, so within one sheet or slide the panel and next/previous follow list order. Order them by top-left cell (row, then column) and by shape position, alongside C5B's ordering of region citations.

## Log

- 2026-12-09: done (#52)
- 2026-12-09: Done in #52 with C5B's ordering: cell citations carry top from their top-left cell (row, then column); shape citations order by their region's top edge.
