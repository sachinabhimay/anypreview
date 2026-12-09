# Excel: the viewer and editor people expect

Status: planned (7 Dec 2026). Roadmap items X1–X7 (viewing) and XE1–XE5 (editing, replacing E3b).

## 1. Overview and user value

People compare our grid with Excel for the web. They notice two kinds of gap:
- **Wrong layout:** a report title squeezed into one cell instead of spanning the sheet.
- **Missing everyday actions:** inserting a row, formatting a header, sorting a column.

We don't aim for all of Excel. We aim for what a reader or light editor reaches for in the first ten
minutes, saved back into the same file without losing anything else (the E0 patched save).

### Found today (7 Dec 2026)

Reproduced with a test workbook (`titles.xlsx`, to become a demo sample):

| Title layout | Excel | AnyPreview now |
| --- | --- | --- |
| Left-aligned, empty cells to the right | Spills right | ✅ Spills right |
| Centred (`center`), empty both sides | Spills both ways, centred on its cell | ❌ Clipped to its own cell |
| Right-aligned | Spills left | ❌ Clipped |
| Center Across Selection (`centerContinuous`) over A:H | Centred across A:H | ❌ Clipped to A |
| Left-aligned, a value in D | Stops at D | ❌ Runs over D's value |
| Merged A:H | Centred across the merge | ✅ |

Cause (`XlsxRenderer.tsx`): only `cell.type === 'string'` with `textAlign === 'left'` may spill, and
`centerContinuous` is drawn as plain `center` (`styles.ts`). Spilled text is never clipped at the
next filled cell.

Not yet supported at all:
- tables (ListObjects) and their styles;
- AutoFilter;
- grouped rows and columns;
- data validation;
- the saved zoom (`zoomScale`);
- named ranges;
- any editing beyond cell values and formulas.

## 2. Functional requirements (EARS)

### X1. Text overflow (the title bug)

- **XL-1** Where a text cell (string, or a formula with a text result) is not wrapped, not shrink-to-fit, not rotated and not merged, the grid shall let its text overflow into neighbouring cells as Excel does:
  - **left or general:** to the right;
  - **right:** to the left;
  - **center:** both ways, centred on its own cell;
  - **fill and justify:** never.
- **XL-2** Overflow shall stop at the first cell in its direction that has a value (including a formula that returns ""), is merged, or is hidden by the frozen-pane edge. The text shall be clipped there.
- **XL-3** Where a cell is `centerContinuous`, the grid shall centre its text across the run made of that cell and the following cells in the row that are `centerContinuous` and empty. Clipping follows XL-2 at the run's edges.
- **XL-4** Overflow shall be computed from the sheet model, not from drawn cells, so it is the same in windowed rows and columns and at every zoom. Text spilling into a column that isn't drawn shall show when that column is drawn.
- **XL-5** Overflowing text shall draw above empty neighbouring cells' fills but below their borders, selection and comment markers. Copy, search and screen readers shall still read the text from its own cell.
- **XL-6** Numbers, dates, booleans and errors shall never overflow: numbers too wide shorten or show `####`, as today.

### X2. Tables (ListObjects)

- **XL-7** The parser shall read `xl/tables/tableN.xml`: name, ref, header and total rows, columns, style name and options (banded rows/columns, first/last column).
- **XL-8** The grid shall draw the built-in table styles (`TableStyleLight1–21`, `Medium1–28`, `Dark1–11`) and custom `tableStyles` from `styles.xml`. Cell formatting shall layer over the table style as in Excel.
- **XL-9** Where a table has AutoFilter, its header cells shall show filter buttons (see X3).

### X3. Sort and filter (view)

- **XL-10** The parser shall read sheet and table `autoFilter` (filters, custom filters, top 10, colour and dynamic filters) and `sortState`. Rows the saved filter hides shall stay hidden.
- **XL-11** When the reader opens a filter button, the viewer shall offer:
  - sort A→Z and Z→A;
  - a searchable list of distinct values with Select all;
  - clear filter.
  In viewing mode this changes only the view, as in Excel for the web, and isn't saved.
- **XL-12** Filtered views shall keep search, selection, copy (visible cells only) and keyboard movement consistent with what's shown.

### X4. Grouping (outline)

- **XL-13** The parser shall read row and column `outlineLevel`, `collapsed` and `hidden`, and the sheet's `outlinePr` (summary below/right).
- **XL-14** The grid shall show outline bars with +/− buttons and level buttons (1, 2, 3 …) beside the headers. Clicking them collapses or expands groups in the view.

### X5. Data validation and sheet view

- **XL-15** The parser shall read `dataValidations`: type, operator, formulas, list source (inline or a range), input message and error message.
- **XL-16** When a validated cell is selected, the viewer shall show its input message as a tooltip. In editing mode, list validation shall show a dropdown, and invalid input shall be rejected with the file's error message (stop, warning or information style).
- **XL-17** The viewer shall open each sheet at its saved zoom (`sheetView zoomScale`), unless the app sets a zoom. It shall also honour `showRowColHeaders` and right-to-left sheets (`rightToLeft`).

### X6. Status bar and Go To

- **XL-18** When two or more cells are selected, a status bar shall show Count, plus Sum, Average, Min and Max of the numeric cells. Values are computed over the whole selection, including rows that aren't drawn, within 50 ms for 1 million cells (worker beyond that).
- **XL-19** A name box shall show the selected reference. Typing an A1 reference, a range, `Sheet!A1` or a defined name and pressing Enter shall go there. The parser shall read `definedNames` (global and sheet-scoped) for this, for formulas and for citations (C3).

### X7. Smaller viewer gaps

- **XL-20** Draw these:
  - `fill` alignment: text repeated across the cell;
  - `justify` and `distributed`;
  - vertical text and stacked text;
  - shrink-to-fit (from "Held for later").

### XE1. Rows and columns (editing)

- **XL-21** In editing mode, the row and column header menus shall offer:
  - insert above/below (rows) or left/right (columns), for one or the selected count;
  - delete;
  - hide and unhide;
  - row height and column width.
  Shortcuts: Ctrl+Shift+= inserts, Ctrl+− deletes.
- **XL-22** When rows or columns are inserted or deleted, the editor shall shift, across the whole workbook:
  - cell references in formulas on every sheet (relative, absolute and mixed, ranges, whole rows and columns, 3-D references);
  - defined names;
  - merges;
  - conditional formatting and data validation ranges;
  - hyperlinks;
  - table and AutoFilter ranges;
  - comments;
  - drawing anchors;
  - print areas and titles;
  - row and column sizes and styles.
- **XL-23** Where a deleted row or column is referenced, the editor shall turn the reference into `#REF!`, as Excel does. Formulas using it shall show `#REF!`.
- **XL-24** The patched save shall rewrite only the parts that changed (sheet XML, `workbook.xml` names, tables, comments, drawings). After any sequence of edits, the saved file shall open in Excel without a repair prompt.
- **XL-25** Every row and column edit shall be one undo step.
- **XL-25a** (XE1G) The editor shall also move what lives outside cells. Where Excel's own behaviour is not documented, it takes the safe choice: never leave a reference pointing at cells other than the ones it named, and prefer `#REF!` or removal.
  - **Frozen panes:** rows or columns inserted inside the frozen area are frozen too; deleted ones leave it (`ySplit`/`xSplit` shrink). When an axis has none frozen any more, its panes merge (one selection per pane, the active pane's wins). When neither has, the `<pane>` goes. `topLeftCell` moves and never lands inside the frozen area. Split (unfrozen) panes are measured in points, not rows, and are left alone.
  - **Sparklines (x14):** data ranges shift as formulas. Data that is deleted becomes `#REF!`, as for any formula. A sparkline whose own cell is deleted is removed, and so is a group left empty, and an `<ext>` or `<extLst>` left empty.
  - **Other `extLst` ranges:** x14 ignored errors and protected ranges move like the main ones. Any other extension has its `<xm:f>` formulas shifted and its `<xm:sqref>` ranges moved. One that loses a range entirely is dropped: readers ignore extensions they don't know, so dropping one never breaks the file, while a range left on the wrong cells would.
  - **Form controls and OLE objects:** anchors in `<controls>` and `<oleObjects>` move like drawing anchors. Linked cells (`linkedCell`, `listFillRange`, and `fmlaLink`/`fmlaRange`/`fmlaTxbx`/`fmlaGroup` in `ctrlProp` parts and in VML) shift. A link into deleted cells is removed, leaving the control unlinked, rather than written as `#REF!`.
  - **Hyperlinks:** an internal link (`location`) into deleted cells is removed. A link that also has an external target keeps that target.
  - **PivotTables:** a PivotTable's layout is written for its exact size, so rows or columns can't be inserted into it or deleted from it, its page fields included. Excel refuses these too ("Cannot change this part of a PivotTable report"). It moves as a whole. Deleting all of a PivotTable's source data is refused: a cache source of `#REF!` may not open. Removing a whole PivotTable with its rows is left for later (XE1J).
  - **External link caches** describe another workbook, so changes here never move them. References into other workbooks (`[1]Sheet1!A1`) are kept as written.
- **XL-25b** (XE1C) Tables, as Excel handles them:
  - deleting all of a table's rows or columns removes the table: its part, its relationship, its `<tablePart>` and its content type;
  - deleting its total row turns totals off (`totalsRowCount` goes; column labels and functions stay for when totals come back);
  - a table left with no data rows keeps one, the row under its header, because Excel repairs a table with a header alone. When that row belongs to another table, or the total row is still there, the change is refused (XE1K);
  - its header row can't be deleted on its own (refused);
  - structured references to a deleted column (`Table1[Qty]`, `Table1[[#Headers],[Qty]]`, `[@Qty]` in the table's own cells and formulas) become `#REF!`. A column range (`[[A]:[C]]`) shrinks to the columns left, and becomes `#REF!` when none is left. Every reference to a removed table, including its bare name (`ROWS(Table1)`), becomes `#REF!`.

#### Verifying XL-24 (XE1H)

`tests/xlsx-verify/run.ts` applies every cell, row and column operation (insert, delete, hide, unhide at the start, middle and end, and at the edges and insides of merges, tables and frozen panes, plus a long mixed sequence with an undo) to the XLSX corpus and to built workbooks, and saves one file per scenario. Each saved file must:

- pass the package checks for what Excel repairs but LibreOffice tolerates (`tests/xlsx-verify/ooxml-check.ts`): content types and relationships, element order, rows and cells in order, shared string counts, merges that do not overlap, defined names, table refs, column counts, header text that matches the column names, unique table names and ids, a calculation chain that is not stale;
- validate against the ECMA-376 / ISO 29500 schemas with the Open XML SDK (MIT), without errors the original file did not have;
- open in LibreOffice headless with no messages, and keep every cell value through a round trip back to XLSX.

The CI job "Edited workbooks in LibreOffice and the OOXML schemas" runs it for changes to the XLSX parser, editor and renderer; the unit tests run the package checks on the built workbooks. The job's `xlsx-verify` artifact holds every saved file.

**Before a release, in real Excel** (no Excel runs in CI). Download the `xlsx-verify` artifact from the release commit's CI run and open each file below in Excel for Windows and Excel for Mac (current Microsoft 365). Pass: no "We found a problem with some content" prompt, no "Repaired Records" message, the values and formatting look as in AnyPreview, and the table, merges, frozen panes, chart and comments are where AnyPreview shows them.

| File (under `files/`) | What it covers |
| --- | --- |
| `built-report/s0-sequence.xlsx` | mixed inserts, deletes, hides, cell edits and an undo, on a sheet with a table, merges, a frozen pane, names, a chart and a second sheet's formulas |
| `built-report/s0-insert-row-4x1.xlsx`, `s0-delete-row-4x1.xlsx` | a row inserted and deleted inside a table body, with a totals formula and a print area |
| `built-report/s0-insert-col-3x1.xlsx`, `s0-delete-col-3x1.xlsx` | a column inserted (a new table column) and deleted inside the table |
| `built-report/s0-table-header-text.xlsx`, `s0-table-header-number.xlsx` | a table header cell edited (the column is renamed) |
| `built-report/s0-delete-row-0x1.xlsx` | a deleted row under a frozen pane and a merged title (references become `#REF!`) |
| `built-tables/s0-insert-col-1x1.xlsx`, `s0-delete-row-1x1.xlsx` | two tables side by side, one below, a merge between them |
| `built-frozen/s0-insert-row-1x1.xlsx`, `s0-delete-col-0x1.xlsx` | rows and columns inside a frozen area and through merges |
| `demo-tables/s0-insert-row-9x1.xlsx` | a row inserted at a table's totals row |
| `corpus-poi-WithChart/s0-insert-row-2x1.xlsx` | chart series references moved |
| `corpus-poi-commentTest/s0-delete-row-1x1.xlsx` | comments and their VML shapes moved |
| `corpus-poi-WithConditionalFormatting/s0-delete-col-1x1.xlsx` | conditional formatting ranges shrunk |
| `corpus-poi-WithDrawing/s0-insert-col-0x1.xlsx` | pictures and shapes anchored to moved cells |
| `corpus-poi-62629_toMerge/s0-sequence.xlsx` | many merges |
| `corpus-poi-sample.strict/s0-sequence.xlsx` | a Strict Open XML workbook |
| any `*/s0-cells.xlsx` | values, text with special characters, formulas across sheets |

Record the Excel versions and the result in the release's plan item. A file that needs repair is a P1 bug.

### XE2. Cell formatting

- **XL-26** In editing mode, a formatting bar shall offer:
  - bold, italic, underline, strikethrough;
  - font, size and colour;
  - fill colour;
  - borders (common presets);
  - horizontal and vertical alignment, wrap, indent;
  - number format (General, Number, Currency, Accounting, Percent, Date, Time, Text, Custom);
  - merge and centre, unmerge;
  - clear formats.
- **XL-27** Formatting shall add the fewest new entries to `styles.xml`: reuse an existing font, fill, border or `xf` when one matches, and never change existing ones in place.

### XE3. Clipboard and fill

- **XL-28** Within a workbook, cut, copy and paste shall carry values, formulas (with relative references adjusted), formats and merges. Paste Special shall offer values, formats and formulas.
- **XL-29** Pasting from Excel, Google Sheets or LibreOffice (HTML and TSV on the clipboard) shall bring values and basic formats.
- **XL-30** The fill handle, Ctrl+D and Ctrl+R shall copy or continue series: numbers with a step, dates by day, month or year, weekdays, month names, and "Item 1, Item 2".

### XE4. Sort and filter (editing)

- **XL-31** In editing mode, sorting a range or table (by one or more columns, values A→Z, Z→A, custom order) shall move whole rows with their formats. It shall keep formulas pointing at the same cells they did before, as Excel does.
- **XL-32** Adding or removing an AutoFilter, and filter choices made in editing mode, shall be saved (`autoFilter`, hidden rows).

### XE5. Sheets and panes

- **XL-33** In editing mode, the sheet tab menu shall offer:
  - add, delete (with a confirmation), rename, duplicate;
  - move (drag) a sheet;
  - hide and unhide;
  - tab colour.
  Renaming shall update references to the sheet in formulas and defined names.
- **XL-34** Freeze panes (top row, first column, at the selection) and unfreeze shall be saved in `sheetView`.

## 3. Non-functional requirements

- **Performance:**
  - Inserting or deleting a row in a 100,000-row sheet with 10,000 formulas shall finish within 200 ms, with the grid ready.
  - Overflow computation shall add no more than 2 ms per drawn row block.
  - Sort of 100,000 rows shall take 1 s or less, in a worker.
- **Fidelity:** every edit shall round-trip. Saving, re-parsing with `@anypreview/core` and comparing gives the same model, apart from the edit itself. A corpus of real workbooks (`tests/corpus/xlsx`) shall open in Excel without repair after scripted edits; this is checked manually before a release.
- **Security:** formulas are parsed, never executed as code. Pasted HTML is parsed with a DOM parser into values and a short list of styles, never inserted into the page. Defined names and sheet names are escaped in XML.
- **Accessibility:** menus and dialogs follow the WAI-ARIA menu and dialog patterns, every command has a keyboard path, and the status bar is a live region announced politely.
- **Bundle:** editing code stays in the lazy editing chunk; the viewing chunk grows by no more than its budget plus 10 kB brotli for X1–X7 together.

## 4. Acceptance criteria

1. Given `titles.xlsx`, then:
   - the centred title in D3 shows in full across C3:E3;
   - the right-aligned title in F5 extends to the left;
   - the Center Across Selection title is centred across A7:H7;
   - the title in A11 is clipped at D11, with 42 fully visible.
2. Given the same titles in a sheet with 3,000 columns (windowed),
   when the reader scrolls so that the title cell is not drawn but its neighbours are,
   then the spilled part of the title is still visible.
3. Given a table styled `TableStyleMedium2` with banded rows,
   then the header fill and alternating row fills match Excel's colours, and each header has a filter button.
4. Given a sheet with an AutoFilter hiding rows 5–9,
   then those rows are hidden when the sheet opens.
   When the reader selects all values, they appear, and nothing is saved in viewing mode.
5. Given grouped rows 2–10 collapsed,
   then they are hidden with a + button beside row 11, and clicking it expands them.
6. Given B2:B5 = 1, 2, 3, "x" selected,
   then the status bar reads "Average: 2  Count: 4  Sum: 6".
7. Given `=SUM(B2:B10)` in B11 and `=Sheet1!B5` on Sheet2,
   when row 5 is deleted,
   then B10 holds `=SUM(B2:B9)`, Sheet2 holds `=#REF!` and shows `#REF!`, and Undo restores both.
8. Given a merged A1:D1 and a conditional format on B2:B20,
   when a column is inserted before B,
   then the merge is A1:E1, and the rule applies to C2:C20 after saving and reopening.
9. Given a selection made bold with a yellow fill and saved,
   then `styles.xml` gains one font, one fill and one `xf`, and no existing `xf` changes.
10. Given cells copied from Excel (HTML clipboard) with bold headers,
    when pasted,
    then values and bold arrive, and no script or link from the clipboard is in the page.
11. Given 1, 3 in A1:A2,
    when the fill handle is dragged to A6,
    then A3:A6 holds 5, 7, 9, 11.
12. Given a sheet renamed from "Data" to "Data 2024",
    then formulas `=Data!A1` become `='Data 2024'!A1`.

## 5. Error handling

| Case | Behaviour |
| --- | --- |
| Insert would push data past row 1,048,576 or column XFD | Refused with Excel's message; nothing changes |
| Delete would split a merge or a table's header | Asks to confirm and adjusts as Excel does; refuses to delete only part of an array formula |
| Formula the shifter can't tokenise | Left unchanged and listed in a warning; the save still works |
| Sort across merged cells of different sizes | Refused with "All merged cells need to be the same size" |
| Paste larger than the sheet | Refused with a message |
| Rename to an existing or invalid sheet name | Refused inline (Excel's rules: ≤ 31 characters, no `[]:*?/\`) |
| Data validation rejects input (stop) | Edit cancelled with the file's message; "warning" and "information" ask to continue |
| Unknown table style | Drawn with `TableStyleMedium2`'s layout and no colours; a warning in the console |

## 6. Implementation plan

Order: **X1 now**, with the T1 test suite. Then:
- XE1 and X6;
- X2 + X3;
- XE2;
- X4 + X5 and X7;
- XE3;
- XE4 + XE5.

| Item | What | Size |
| --- | --- | --- |
| **X1** | Overflow model (left, right, centre, Center Across Selection, stop at filled cells, frozen edge), drawn in windowed rows and columns; `titles.xlsx` demo sample; T1 tests | M |
| **X2** | Tables: parse, built-in and custom table styles, header buttons | M |
| **X3** | AutoFilter and sort state: parse, hidden rows, view-only filter and sort menu | M |
| **X4** | Grouping: outline levels, bars, +/− and level buttons | S–M |
| **X5** | Data validation (tooltip; dropdown in editing), saved zoom, `showRowColHeaders`, right-to-left sheets | M |
| **X6** | Status bar (Sum/Average/Count/Min/Max) and name box with Go To and defined names | S |
| **X7** | Fill, justify and distributed alignment, vertical and stacked text, shrink-to-fit | S |
| **XE1** | Insert/delete/hide rows and columns with the reference shifter (formula tokeniser in core, shared with the evaluator), `#REF!`, patched save of every affected part | L |
| **XE2** | Formatting bar and minimal `styles.xml` additions | M |
| **XE3** | Clipboard within the workbook and from other apps, Paste Special, fill handle and series | M |
| **XE4** | Sort and AutoFilter editing, saved | M |
| **XE5** | Sheet add/delete/rename/duplicate/move/hide, tab colour, freeze panes | M |

Each item ships with:
- core unit tests (parser, shifter, styles) and behaviour-based Playwright tests (T1);
- a demo sample;
- a docs update and a changeset.

Use the react-expert, typescript-pro and playwright-expert skills; review with code-reviewer before each PR.
