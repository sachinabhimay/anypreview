---
id: PF8
title: "Citations: cache the indexed text instead of rebuilding it on every paint"
status: todo
priority: P1
rank: 14
size: S
area: perf
depends: [PF5]
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-10
---

RA2 M3. With citations on a document that reports a search index (CSV, code and logs, sheets), source() -> indexText() joins the whole text on every paint (each scroll version, active change, zoom): 50 MB per call for a 1M-row CSV. Cache it per SearchIndex object (a WeakMap, or a memo keyed by info.searchIndex) in packages/react/src/viewer/citations.ts and citations/text.ts. Test: extend tests/visual/index-text.spec.ts so that with one citation the whole text is joined at most once while scrolling. Touches base, so after PF5.
