---
id: PF5
title: "Shrink base: react imports core through narrow subpath entries, not the barrel"
status: done
priority: P1
rank: 1
size: M
area: perf
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-11
---

RA2 M1. base (127.8 kB gzip, at its budget to the byte) holds every core parser because react's DocViewer, controller and helpers import from the @anypreview/core barrel, which statically reaches every parser; bundlers put modules reachable from the entry in the entry chunk. Experiment (deep imports in react dist): base 127.8 -> 62.0 kB gzip; opening CSV 134 -> 69, Word 192 -> 168, PowerPoint 154 -> 129, PDF 623 -> 557 kB.

Files: packages/core/package.json (exports) and new packages/core/src/<area>/index.ts entries (detect incl. load, fingerprint and the decrypt checks; xlsx; docx; pptx; odf; csv; json; email; notebook; tiff; heif; metafile; chart; extract; xml; zip; edit drafts); the core vite lib entries; every import of '@anypreview/core' and '@anypreview/core/edit' in packages/react/src; .oxlintrc.json (no-restricted-imports of the root barrel inside packages/react); scripts/bundle-size/budgets.json (npm run size:update); a CI guard that base holds no parser (npm run audit:bundle -- --why core/dist/pptx/parse, or a lowered budget). Keep the root barrel for applications and document that importing it statically pulls every parser into an app's entry. Check publint/attw and the site build. Done: base under 65 kB gzip, browser tests green.

## Log

- 2026-12-10: Related: SIZE2 (filed in #77) makes base's measured size independent of lazy chunks' hashes; the 28 hashed chunk names in base cost 454 B gzip of hash bytes (662 B for the names whole; audit m11). Land PF5's budget regeneration after SIZE2, or regenerate again once it lands.
- 2026-12-11: done
- 2026-12-11: Cause: rollup places a module in the entry chunk when the entry reaches it statically, whatever exports are used; react's static imports of the core barrel (and of the editing entry, for the draft helpers) reached every parser. Fix: @anypreview/core/internal/* (one module each), a codemod for react's value imports, extract/units.ts apart from the extractors, and an oxlint rule (no-restricted-imports, types allowed) against the barrel in packages/react/src. base 127.8 -> 61.9 kB gzip; budgets regenerated.
