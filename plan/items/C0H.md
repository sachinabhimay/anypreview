---
id: C0H
title: Clicks on highlights inside script-less frames in WebKit
status: todo
priority: P3
size: S
area: citations
depends: [C0F]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

C0F goes to a citation when a highlight inside an HTML email body or HTML page frame is clicked, by listening on the frame's document. WebKit runs no event listeners on the document of a frame sandboxed without allow-scripts, so it does nothing there (the Playwright test is skipped on WebKit). Options: a transparent hit layer over the frame that forwards clicks it doesn't hit a highlight with, or listening on the frame element's pointer events.
