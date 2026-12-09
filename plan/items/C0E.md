---
id: C0E
title: Parity test for HTML page text
status: done
priority: P1
rank: 12
size: S
area: citations
depends: [C6]
spec: docs/specs/citations.spec.md
owner: citations-c6
branch: claude/citations-c6-ff93c5
pr: 58
created: 2026-12-07
updated: 2026-12-09
---

HTML pages are drawn in an opaque-origin sandboxed iframe with search turned off, so there is no DOM search text to compare with. extractText reads the body of the parsed page (scripts, styles and templates left out) and is unit-tested only. Done when C6 decides how HTML citations are shown, and the parity test compares with what that view searches.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: Left out of the citations-small PR: blocked on C6 deciding how HTML pages show citations. The frame is opaque-origin and search is off for HTML (registry search: false). One option, with C0B's frame support in place: for pages without allowScripts, sandbox with allow-same-origin plus data-search-frame (as email bodies) and turn search on per options; pages with scripts keep search off. That is a sandbox decision for C6, not this item.
- 2026-12-09: claimed by citations-c6
- 2026-12-09: done (#58)
