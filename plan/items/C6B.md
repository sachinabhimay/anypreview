---
id: C6B
title: "Citations: match quotes with swapped words or reformatted numbers"
status: todo
priority: P2
size: M
area: citations
depends: [C6]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

The misquote corpus (packages/react/test/fixtures/citation-corpus) misses quotes whose words were swapped and numbers reformatted (15,000 for 15000, 15k): edit distance on characters goes past 10%. Add a word-level fallback (bag of normalised words in a window, numbers compared by value) that reports approximate, then raise the recall threshold in citation-corpus.test.ts. Also: quotes merged from two distant passages resolve as not-found or one part; a model could get both highlighted.
