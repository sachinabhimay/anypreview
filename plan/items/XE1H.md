---
id: XE1H
title: "Excel: open XE1-edited workbooks in Excel and LibreOffice without a repair prompt, plus a CI check"
status: done
priority: P1
rank: 3
size: S
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
owner: excel-verify
branch: claude/excel-verify
pr: 62
created: 2026-12-08
updated: 2026-12-09
---

XE1 is checked by re-parsing saved files with @anypreview/core and by XML assertions; no Excel or LibreOffice was available when it was built, so XL-24's "opens without a repair prompt" is not verified yet. Script insert/delete/hide on the corpus (`tests/corpus/xlsx`) and open the results in LibreOffice headless in CI; check a few in Excel by hand.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 3
- 2026-12-09: claimed by excel-verify
- 2026-12-09: in review (#62)
- 2026-12-09: done (#62)
