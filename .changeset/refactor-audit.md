---
"@anypreview/core": minor
"@anypreview/react": minor
---

Refactor audit (see docs/REFACTOR-AUDIT.md).

- Saved reading positions move to the storage key `anypreview:positions`; positions saved under the old `doc-preview:positions` key are carried over on first read.
- All viewer messages in the console use the `[anypreview]` prefix.
- The JSON tree's "N items" / "N keys" summaries are translatable (`jsonItems`, `jsonKeys` messages).
- `SearchIndex` is exported for custom renderers; `escapeHtml` is exported from core.
- Node 22 or later is required for tooling (`engines`); Node 18 and 20 are past end of life.
- Internal helpers that were exported but unused outside their own module are no longer exported from their modules (none were part of the public entry points).
