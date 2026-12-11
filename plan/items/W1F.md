---
id: W1F
title: "Word: a cut table cell draws all its content on every page piece (5,000-deep corpus file stalls WebKit)"
status: todo
priority: P1
size: M
area: word
created: 2026-12-11
updated: 2026-12-11
---

Found after W1C (#84): poi/deep-table-cell.docx (5,000 nested levels; 32 nested tables then plain paragraphs) now paginates to 99 pages, as it should, but every page piece of the cut cell renders the whole cell (5,000 paragraphs, 32-deep tables) and clips it with a slice, so the 3 windowed pages hold 15,000 paragraphs. Chromium copes (160 ms a screenshot); WebKit takes over 60 s, so its corpus screenshot is skipped (SLOW_SCREENSHOT in tests/visual/corpus.spec.ts; remove the entry when fixed). Fix: measure block offsets at every depth in measure mode and render only the blocks (and nested rows) that intersect a piece's [from, to], with spacers for the rest. Test: the 3 drawn pages hold about one page's worth of paragraphs each; WebKit screenshot of the corpus file under 15 s.

## Log

- 2026-12-11: #90's screenshot-only skip wasn't enough: on CI the WebKit test times out (60 s) before the screenshot. The file is now skipped in WebKit entirely (TOO_SLOW in tests/visual/corpus.spec.ts); remove the entry with the fix.
