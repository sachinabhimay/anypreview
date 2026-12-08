---
id: PF1
title: Split the parsers per format (each renderer loads only its own)
status: done
priority: P1
rank: 4
size: M
area: perf
owner: rtf-preview
pr: 27
created: 2026-12-07
updated: 2026-12-08
---

Adding RTF put 5–6 kB gzip on every format because `parsers.ts` imported every parser. PR #27: CSV 102→5 kB, base 158→112 kB gzip.

## Log

- 2026-12-08: done (#27)
