---
id: PF3
title: DocxRenderer asks for the rtf parser by kind
status: done
priority: P1
rank: 16
size: S
area: perf
depends: [PF1]
created: 2026-12-07
updated: 2026-12-13
---

Instead of `PARSERS.docx` checking for `{\rtf`.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 16
- 2026-12-10: RA2 numbers: the docx parser chunk is 25.4 kB gzip, and RTF (28k minified) plus ODT (12k) are 54% of it, so asking by kind saves about 13 kB gzip when opening .docx. See docs/REFACTOR-AUDIT-2026-12.md m1.
- 2026-12-13: done
- 2026-12-13: The parser is asked for by kind (parsers.ts, parser-loaders.ts); RTF is its own chunk, fetched when an RTF file opens.
