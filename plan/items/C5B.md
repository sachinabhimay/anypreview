---
id: C5B
title: "Citations: order region and page citations among text on the same page; re-announce a repeated citation"
status: done
priority: P1
rank: 4
size: S
area: citations
depends: [C5]
spec: docs/specs/citations.spec.md
owner: citations-quality
branch: claude/citations-quality
pr: 51
created: 2026-12-08
updated: 2026-12-09
---

Document order (panel, next/prev, Tab marks) sorts by page, then text offset. Region and page citations have no offset, so they come before every text citation on their page, even when the box is lower down. Order them by the region's top edge against the text's position on the page. Also: choosing the same citation twice in a row is announced once, because a live region does not repeat identical text. Both are known limits of C5.

## Log

- 2026-12-09: claimed by citations-quality
- 2026-12-09: in review (#51)
- 2026-12-09: done (#51)
