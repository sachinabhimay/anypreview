---
id: C0C
title: Searchable chart text (titles, axis labels, data labels)
status: in-progress
priority: P1
rank: 13
size: S
area: citations
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small
created: 2026-12-07
updated: 2026-12-09
---

C0 marks chart SVGs (ChartView) data-search-skip: their labels are separate <text> nodes with no reading order, which search ran together into one meaningless string. Charts in Word, PowerPoint and Excel therefore add no search or extractText text. Done when chart titles, axis titles and data labels are read in a fixed order (title, axes, series), search and extractText (packages/core/src/extract/models.ts) agree, and extract-text.spec.ts covers a chart sample.

## Log

- 2026-12-09: claimed by citations-small
