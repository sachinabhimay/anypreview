---
id: C5D
title: "Citations: exact Word line positions for text on pages not drawn"
status: todo
priority: P3
size: S-M
area: citations
depends: [C5C]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

C5C places text on undrawn Word pages from the page model: each piece's place in its column is exact, but the line within a paragraph is estimated from the character's share of the paragraph's text across its measured line cuts. Paragraphs with mixed font sizes, inline pictures or very uneven lines can be a line or two off, and endnotes get no layout position (they fall back to the text-share estimate). Exact line starts would need text offsets per line cut, measured in the hidden measuring copy (cost: one offsetAtY per line at layout time); do it only for paragraphs on cited pages.
