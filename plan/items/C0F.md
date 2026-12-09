---
id: C0F
title: "Citations in HTML email bodies: mouse clicks on highlights inside the body frame"
status: done
priority: P3
size: S
area: citations
depends: [C0B]
spec: docs/specs/citations.spec.md
owner: citations-c6
branch: claude/citations-c6-ff93c5
pr: 58
created: 2026-12-09
updated: 2026-12-09
---

C0B lets search and citations read and highlight the HTML email body through its same-origin frame. Clicks inside the frame do not reach the viewer, so clicking a citation highlight in the body does not call onCitationClick (CIT-6). Keyboard marks (Tab, Enter) do work, since they sit in the viewer over the frame. Done when a click in the body frame on a highlighted citation fires onCitationClick (a click listener on the frame's document, added and removed with the citations), with a Playwright test.

## Log

- 2026-12-09: claimed by citations-c6
- 2026-12-09: done (#58)
