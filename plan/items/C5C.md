---
id: C5C
title: "Citations: order text on pages that are not drawn by its real position"
status: done
priority: P3
size: S
area: citations
depends: [C5B]
spec: docs/specs/citations.spec.md
owner: citations-order
branch: claude/citations-order
pr: 59
created: 2026-12-09
updated: 2026-12-09
---

C5B orders region citations against text by how far down the page the text starts. On drawn pages that is measured; on pages not drawn when the citations resolved (long PDFs, windowed Word pages) it is estimated from the text's place in the page's text, which is off for pages with large headings, columns or figures. Use the layout's positions instead (pdf.js text item transforms, Word's laid-out lines), and re-measure once a page draws without reordering under the reader. Also measure when the page is rotated (C5B skips that).

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: Left out of the citations-small PR: bigger than S. The PDF text index keeps only strings, so pdf.js item positions need plumbing through the search index (base chunk, no size headroom), plus Word line positions, a stable re-measure on draw and rotation.
- 2026-12-09: claimed by citations-order
- 2026-12-09: in review (#59)
- 2026-12-09: done (#59)
