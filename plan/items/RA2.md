---
id: RA2
title: Refactor and efficiency audit at 47k lines (write-up, baseline numbers, plan items)
status: in-progress
priority: P1
rank: 0
size: M
area: quality
owner: audit
branch: claude/audit
created: 2026-12-10
updated: 2026-12-10
---

Repeat the November audit (docs/REFACTOR-AUDIT.md) now the code has doubled: large files (XlsxRenderer.tsx 1.7k, rtf/parse.ts 1.5k, docx/parse.ts 1.1k, xlsx-structure.ts 1.1k), duplication, module boundaries, hook issues, dead code. Profile heavy cases (100k-row sheet, 500-page PDF, long Word document): load time, memory, main-thread blocking, bundle sizes; record a baseline in docs/benchmarks.md. Output: an audit doc plus one plan item per fix (PF2, PF3, XE1E already exist; PF4 gets the numbers). No large refactors in this item.

## Log

- 2026-12-10: claimed by audit
