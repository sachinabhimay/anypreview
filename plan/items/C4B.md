---
id: C4B
title: "Citations: a chars target with a quote fallback, so Claude char_location offsets are tried first and the quote used when they miss"
status: done
priority: P1
rank: 2
size: S
area: citations
depends: [C4]
spec: docs/specs/citations.spec.md
owner: citations-quality
branch: claude/citations-quality
pr: 51
created: 2026-12-08
updated: 2026-12-09
---

`fromClaude` maps `char_location` to a quote by default, because Claude's offsets are into the text the app sent, which is often not `extractText()`'s text. Add an optional `quote` to the `chars` target (or a `fallback`), have the resolver use the offsets when the text there matches the quote and fall back to matching the quote otherwise, then make that the `fromClaude` default.

Found while doing C4.

## Log

- 2026-12-09: claimed by citations-quality
- 2026-12-09: in review (#51)
- 2026-12-09: done (#51)
