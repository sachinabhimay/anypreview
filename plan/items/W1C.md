---
id: W1C
title: "Word: a table row taller than a page is not split across pages; what is below the page edge is cut off"
status: done
priority: P1
size: M
area: word
created: 2026-12-09
updated: 2026-12-11
---

Found while fixing W1B. The paginator never splits a table row: a row taller than the page's room is placed alone at the top of a page and overflows its bottom, so its content below the page edge is cut off. Word breaks such a row across pages ("Allow row to break across pages", on by default; `w:cantSplit` turns it off). This also covers a vertically merged cell whose last row grows past a page (W1B gives that row the rest of the merged content).

Done looks like: `placeTable` in `packages/react/src/renderers/docx/paginate.ts` cuts a row that does not fit between lines of its cells (each cell's line cuts, as W1B measures them for merged cells), draws the rest of the row on the next page, and keeps `w:cantSplit` rows whole. Playwright test with a DOCX built in the test: a row with a cell longer than a page shows all its text over two pages.

## Log

- 2026-12-11: done
- 2026-12-11: A row is cut on a fresh page when it doesn't fit, and where it starts when it is taller than any page; rows that would fit on the next page still move there whole. Not cut: cantSplit rows, exact-height rows, rows inside a vertical merge.
