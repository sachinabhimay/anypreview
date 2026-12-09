---
id: C1C
title: "Citation highlight colours: contrast in light, dark and forced-colors themes"
status: in-progress
priority: P1
rank: 7
size: S
area: citations
depends: [C1]
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small
created: 2026-12-08
updated: 2026-12-09
---

C1 draws citations in one translucent blue (::highlight(dp-citation), dp-citation-active), with Mark/Highlight system colours in forced-colors mode. Not yet checked: WCAG 2.2 AA contrast of both colours against light and dark pages and against search highlights, and a dark-theme variant if needed. Done when the colours are checked (axe or a contrast test on the drawn highlight) in light, dark and forced-colors, and adjusted where they fail.

## Log

- 2026-12-09: claimed by citations-small
