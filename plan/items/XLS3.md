---
id: XLS3
title: ".xls fidelity: conditional formats, data validation, style inheritance, zoom"
status: todo
priority: P3
size: M
area: excel
depends: [XLS1]
spec: docs/specs/legacy-office.spec.md
created: 2026-12-11
updated: 2026-12-11
---

Known limits of XLS1's .xls reader. 1) Conditional formatting (CONDFMT/CF, and CF12/CONDFMT12 from Excel 2007) isn't applied; the sheet notes 'conditional formatting'. Simple cell-value and expression rules could map onto ConditionalFormat with DiffStyle from the CF record's DXFN. 2) Data validation (DVAL/DV) isn't shown, as for .xlsx. 3) Cell XFs are taken as written; when an XF's fAtr* bits are clear Excel takes that attribute from the parent style XF, which isn't applied (Excel and LibreOffice write full XFs, so it rarely shows). 4) The sheet zoom (SCL) isn't applied; the workbook model has no zoom (zoomScale isn't read for .xlsx either). 5) Rows are read per sheet in one pass rather than in windows through INDEX/DBCELL: a 65,536-row sheet reads in under 200 ms, so row windows weren't needed; revisit if the model gains row windows. 6) Note text boxes keep their text but not its formatting runs (TXO runs). 7) Data-table cells (TABLE record) show their values without formula text; formulas that reference other workbooks show [book]Sheet!A1. 8) N-3 asks for a 10,000-row .xls in `npm run bench` (benchmarks/make-files.mjs builds files in plain Node; it needs a small BIFF8 + CFB writer like packages/core/test/xls-builder.ts). Today tests/visual/legacy-xls.spec.ts times a 65,536-row .xls against the same .xlsx: about 0.55 s against 0.67 s locally, about twice that on CI's shared runners.
