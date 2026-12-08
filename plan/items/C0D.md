---
id: C0D
title: "Word: map extractText offsets to laid-out pages"
status: done
priority: P1
size: S
area: citations
depends: [C0]
spec: docs/specs/citations.spec.md
owner: citations-c1
branch: claude/citations-c1
pr: 36
created: 2026-12-07
updated: 2026-12-08
---

extractText gives Word, ODT and RTF as one 'document' unit: pages come from the layout. Each drawn body block now carries data-key="section:block" and table rows data-row, so C1 can map a flow offset to (block, offset in block) and then to the page that shows it (paragraphs split over pages: through the slice edges long.ts already measures; repeated header rows: the first piece). Done when a helper returns, for a laid-out document, each page's start and end in the extractText flow, with tests on report.docx and long.docx. Needed by C1's chars resolver.

## Log

- 2026-12-08: claimed by citations-c1
- 2026-12-08: done (#36)
