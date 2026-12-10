---
id: PF2
title: "Parse worker: lazy import per kind"
status: todo
priority: P1
rank: 15
size: S
area: perf
depends: [PF1]
created: 2026-12-07
updated: 2026-12-10
---

Follow-up from PR #27: the worker still loads every parser.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 15
- 2026-12-10: RA2 numbers: the parse worker is 98.9 kB gzip (284 kB minified) and holds every parser: RTF 29k, Word 21k, DrawingML presets 21k, PowerPoint 17k, ODT 12k, metafiles 12k (minified). A CSV or JSON of 512 KB or more loads all of it to use about 2 kB. Recommended: one self-contained worker per parser group (csv, json, sheet, word, slides) rather than dynamic imports inside the pre-built worker, so consumer bundlers need not follow them. See docs/REFACTOR-AUDIT-2026-12.md M6.
