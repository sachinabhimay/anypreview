---
id: W1E
title: "Word long documents: a merged cell's text carried to the next page is indexed on its first page only"
status: todo
priority: P2
size: S
area: word
created: 2026-12-09
updated: 2026-12-09
---

Found while fixing W1B. Documents longer than `LONG_DOC` pages search a text index per page (`assembleLongIndex` in `packages/react/src/renderers/docx/long.ts`). A table piece's text is its rows' text, and a vertically merged cell's text belongs to the row where the merge starts, so the part W1B carries to the next page is found on the first page and not on the page that shows it. Short documents search the drawn pages and are right.

Done looks like: the index maps each piece's `cells` clips to text offsets (as paragraph slices do with `offsets`), so the carried text is indexed on the page that shows it. Test in `tests/visual/longdoc.spec.ts`.
