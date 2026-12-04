---
'@anypreview/core': minor
'@anypreview/react': minor
---

Excel editing (experimental): with `edit` on, XLSX cells can be edited like in Excel (type to replace, F2 or Enter to edit, the formula bar, Delete to clear), with values read as Excel reads them and formulas computed in the view so totals follow. Saving patches only the edited cells into the original package (inline strings, recalculation on open, calculation chain dropped); cells holding shared, array or data-table formulas are refused with a message. Core: `openXlsxForEditing`, `parseCellInput` and `patchSheetXml` in `@anypreview/core/edit`.
