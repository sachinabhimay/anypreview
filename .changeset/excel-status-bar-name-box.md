---
"@anypreview/core": minor
"@anypreview/react": minor
---

Excel: a status bar with the selection's figures, and a name box with Go To.

- The status bar shows Average, Count and Sum, as Excel does, once two or more filled cells are selected, across every range of a multi-range selection. Values use the cells' number formats; text and booleans are counted but not added; an error leaves only Count. A menu (⋯ button or right-click) adds Numerical Count, Min and Max. Figures are computed over the packed cells only, so whole columns of large sheets stay fast. Screen readers hear them through a polite live region once the selection rests.
- The name box (a labelled combobox) shows the active cell, or the defined name the selection matches. Typing `B3`, `A1:C4`, `C:E`, `2:5`, `Sheet2!A1`, `'Q1 data'!B2`, `A1,C3:D4` or a defined name selects it and scrolls there, on another sheet or beyond the used range; its list offers the workbook's names. A reference it can't go to is explained.
- Ctrl+click (Cmd+click on a Mac) adds ranges to the selection. Delete in editing mode clears every selected range.
- The parser reads `<definedNames>` (workbook and sheet scope) into `workbook.definedNames`, with the cells each name refers to.
- New exports: `resolveGoTo`, `parseReference`, `parseAreaRef`, `splitSheetPrefix`, `formatReference`, `quoteSheetName`, `findDefinedName`, `definedNameLabel`, `definedNameAreas`, `readDefinedNames`, `sheetIndexByName`, `selectionStats`, `forEachCellIn`, `MAX_ROWS`, `MAX_COLS`, and the types `DefinedName`, `SheetArea`, `SelectionStats`, `GoToResult`.
