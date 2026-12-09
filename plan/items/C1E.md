---
id: C1E
title: "Citations: a createMatchWorker option, so strict-CSP apps can match large texts in a worker"
status: done
priority: P3
size: S
area: citations
depends: [C1B]
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small-816336
pr: 54
created: 2026-12-09
updated: 2026-12-09
---

The citation matcher worker (C1B) is started from its bundled URL. Under a Content-Security-Policy that blocks it, matching falls back to the main thread (sliced, so still responsive, but slower). Add a createMatchWorker option like createParseWorker and createHighlightWorker, and a test with a CSP that blocks worker URLs.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: in review (#54)
- 2026-12-09: done (#54)
