---
id: XE1H-3
title: "Excel: open the XE1H checklist files in Excel for Windows and Mac once (a person, no Excel in CI)"
status: todo
priority: P1
size: S
area: excel
depends: [XE1H]
spec: docs/specs/excel.spec.md
created: 2026-12-09
updated: 2026-12-09
---

No Excel runs in CI. Follow 'Verifying XL-24 (XE1H)' in docs/specs/excel.spec.md: download the xlsx-verify artifact from a CI run on main, open the listed files in current Microsoft 365 Excel on Windows and on Mac, and record the versions and results here. Any repair prompt becomes a P1 bug. Repeat before each release (REL1).
