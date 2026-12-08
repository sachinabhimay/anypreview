---
id: XE1H
title: "Excel: open XE1-edited workbooks in Excel and LibreOffice without a repair prompt, plus a CI check"
status: todo
priority: P1
size: S
area: excel
depends: [XE1]
spec: docs/specs/excel.spec.md
created: 2026-12-08
updated: 2026-12-08
---

XE1 is checked by re-parsing saved files with @anypreview/core and by XML assertions; no Excel or LibreOffice was available when it was built, so XL-24's "opens without a repair prompt" is not verified yet. Script insert/delete/hide on the corpus (`tests/corpus/xlsx`) and open the results in LibreOffice headless in CI; check a few in Excel by hand.
