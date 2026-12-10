---
id: RA2
title: Refactor and efficiency audit at 47k lines (write-up, baseline numbers, plan items)
status: done
priority: P1
rank: 0
size: M
area: quality
owner: audit
branch: claude/audit-1e128f
pr: 79
created: 2026-12-10
updated: 2026-12-10
---

Repeat the November audit (docs/REFACTOR-AUDIT.md) now the code has doubled: large files (XlsxRenderer.tsx 1.7k, rtf/parse.ts 1.5k, docx/parse.ts 1.1k, xlsx-structure.ts 1.1k), duplication, module boundaries, hook issues, dead code. Profile heavy cases (100k-row sheet, 500-page PDF, long Word document): load time, memory, main-thread blocking, bundle sizes; record a baseline in docs/benchmarks.md. Output: an audit doc plus one plan item per fix (PF2, PF3, XE1E already exist; PF4 gets the numbers). No large refactors in this item.

## Log

- 2026-12-10: claimed by audit
- 2026-12-10: WIP stop (paused at coordinator's request). Done: oxlint all-category run (3,395 diagnostics; 70 react exhaustive-effect-dependencies, 8 no-unmodified-loop-condition, XlsxRenderer WorkbookView is a 1,073-line function), tsc strict flags (exactOptionalPropertyTypes core 225/react 363, noPropertyAccessFromIndexSignature 115/322), scripts/audit/static.mjs (own duplication/import-graph/unused-export scanner: 0.3% exact / 1.5% renamed duplication, 0 import cycles, 75 non-public unused exports, formulaToNumber dead), scripts/audit/bundle.mjs (bundle composition from source maps). Lead to verify first: the consumer base chunk seems to hold core parsers (pptx/xlsx parse, drawingml presets, metafile); bundle.mjs sums pre-minify renderedLength, so scale shares to the chunk's minified size. Next: verify that base finding; read hotspots (exhaustive-effect 'missing' list, 4 worker clients, EditSession casts, 3 console.error bypassing warn); Playwright+CDP efficiency script (100k XLSX, 500-page PDF, long DOCX, big PPTX, large CSV/JSON); write docs/REFACTOR-AUDIT-2026-12.md, benchmarks section, plan items; PR. jscpd via npx was blocked by the permission classifier, hence the own scanner.
- 2026-12-10: Resumed. Base finding confirmed and sized (PF5); fixed the indexed-text join (M2, with a browser test); efficiency baseline in benchmarks.md; audit in docs/REFACTOR-AUDIT-2026-12.md; items PF5-PF8, RA3-RA7 added, numbers logged on PF2, PF3, PF4, XE1E.
- 2026-12-10: in review (#79)
- 2026-12-10: done (#79)
