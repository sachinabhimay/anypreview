---
id: RA4
title: One worker-client helper for the parse, highlight, matcher and pdf workers
status: done
priority: P2
size: S
area: quality
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-13
---

RA2 m4. parse.ts, renderers/highlight.ts, citations/resolve.ts and renderers/pdf/worker.ts repeat the start-up, the pending map and the fall-back-in-place on worker error. One small workerClient helper (packages/react/src/worker-client.ts) with unit tests for the fallback; the protocols stay their own.

## Log

- 2026-12-13: done
- 2026-12-13: worker-client.ts, used by parse, useWorkbook, highlight and the citation matcher, with unit tests. The pdf.js worker stays apart: pdf.js owns its protocol.
