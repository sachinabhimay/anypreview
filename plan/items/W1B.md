---
id: W1B
title: "Word: merged cell content taller than its rows on a page is not carried to the next page"
status: done
priority: P1
rank: 4
size: M
area: word
owner: word-w1b
branch: claude/word-w1b
pr: 61
created: 2026-12-08
updated: 2026-12-09
---

Found while fixing W1. A vertically merged cell (DOCX `w:vMerge`, RTF `\clvmrg`) cut by a page break now draws on both pages, but all of its content stays in the piece on the first page; the piece on the next page is empty. Row heights are measured on the whole table, where the merged content spreads over every row it spans. If the content is taller than the rows that fit on the first page, that piece grows past the measured height and overflows the page bottom. Word moves the overflowing lines into the continued piece on the next page.

Done looks like: the paginator knows how much of a merged cell's content each piece holds (line cuts inside the cell, as paragraphs have), the first piece is cut between lines and the rest drawn in the continued piece (`tableGrid.ts` / `TableView` in `packages/react/src/renderers/docx/`). Test with a merge whose text is longer than its rows on the first page.

## How Word lays it out (what this follows)

- Each row is as tall as its own cells need. A merged cell's content that needs more than the rows it spans makes the **last** of those rows taller; the other rows keep their height.
- When the merge crosses a page break, the rows on the first page keep their own heights. The content is cut between lines at the page edge (never through a floating picture) and the rest carries on in the merge's continuation on the next page, below any repeated header rows.
- If the rest needs more room than the merge's rows on that page, the merge's last row grows and pushes the rows after it down.

This is Word's model as described in its layout of `w:vMerge` and as observed in documents; it was not checked side by side against Word on this machine. Open edges, each a plan item: a row taller than a page is not split (W1C), an exact-height last row grows instead of clipping (W1D), long documents index carried text on the first page (W1E).

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 4
- 2026-12-09: claimed by word-w1b
- 2026-12-09: in review (#61)
- 2026-12-09: done (#61)
