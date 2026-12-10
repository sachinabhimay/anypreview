---
id: RA4
title: One worker-client helper for the parse, highlight, matcher and pdf workers
status: todo
priority: P2
size: S
area: quality
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-10
---

RA2 m4. parse.ts, renderers/highlight.ts, citations/resolve.ts and renderers/pdf/worker.ts repeat the start-up, the pending map and the fall-back-in-place on worker error. One small workerClient helper (packages/react/src/worker-client.ts) with unit tests for the fallback; the protocols stay their own.
