---
id: C0E
title: Parity test for HTML page text
status: in-progress
priority: P1
rank: 12
size: S
area: citations
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small
created: 2026-12-07
updated: 2026-12-09
---

HTML pages are drawn in an opaque-origin sandboxed iframe with search turned off, so there is no DOM search text to compare with. extractText reads the body of the parsed page (scripts, styles and templates left out) and is unit-tested only. Done when C6 decides how HTML citations are shown, and the parity test compares with what that view searches.

## Log

- 2026-12-09: claimed by citations-small
