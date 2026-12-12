# Legacy Office: Word, PowerPoint and Excel 97–2003 (.doc, .ppt, .xls)

Status: planned (11 Dec 2026). Plan items LEG0 (this spec, test files, shared readers), WD97, PPT1, XLS1; LEG-ENC (encryption) later.

## 1. Overview and user value

Archives, email attachments and older line-of-business systems are full of 97–2003 Office files. Today
`detect()` recognises them (`doc`, `ppt`, `xls`, from the compound file's stream names) and the viewer
says "coming soon". The user's priority from 11 Dec 2026 is to show them next.

**Approach:** each binary format is read into the model its modern sibling already uses:

| File | Reads into | Shown by | Comes free |
| --- | --- | --- | --- |
| `.doc` (MS-DOC, Word 97–2003) | `DocxDocument` | the Word renderer | pagination, search, `extractText`, citations, print, outline |
| `.ppt` (MS-PPT, PowerPoint 97–2003) | `Presentation` | the PowerPoint renderer | slideshow, thumbnails, search, `extractText`, slide and shape citations, print |
| `.xls` (MS-XLS, BIFF8, Excel 97–2003) | the workbook reader behind `openWorkbook` | the Excel renderer | windowed grid, selection stats, Go To, search, `extractText`, cell citations |

So the work is three parsers, not three viewers. All three sit on the existing CFB reader
(`packages/core/src/cfb/reader.ts`).

**Scope:** viewing only. Editing and saving these formats is out of scope. Users who need to edit can
re-save the file as .docx, .pptx or .xlsx.

**Order:** LEG0 first. Then WD97, PPT1 and XLS1 in the order the user named. They are independent once
LEG0 lands, so two can run at once.

## 2. Functional requirements (EARS)

### Shared (LEG0)

- **L-1** When a file is detected as `doc`, `ppt` or `xls`, the viewer shall open it with the Word,
  PowerPoint or Excel renderer instead of the "coming soon" message.
- **L-2** The core package shall export `parseDoc`, `parsePpt` and `openXls` (and `parseXls`), each
  returning the same model as its OOXML counterpart, and `extractText` shall accept `doc`, `ppt` and `xls`.
- **L-3** The parsers shall read the compound file's streams only through bounds-checked readers. A
  record, sector chain, offset or length that points outside its stream shall end that part of the
  parse with a reported problem, never an exception from an out-of-range read.
- **L-4** Where a file is an older version (Word 6/95, PowerPoint 95, Excel 5/95 with a `Book`
  stream), the viewer shall say which version it is and that it isn't supported, instead of showing
  a broken document.
- **L-5** Where a file is encrypted (the FIB's `fEncrypted`, a `FILEPASS` record, or PowerPoint's
  `CryptSession10Container`), the viewer shall say the file is password-protected and not yet
  supported. LEG-ENC adds opening these files.
- **L-6** Strings shall be decoded from compressed (8-bit, code page) and uncompressed (UTF-16LE)
  forms. The code page comes from the file (Word: the FIB's `lid` and the piece's `fCompressed`;
  Excel: `CODEPAGE`), with Windows-1252 as the default.
- **L-7** Large files shall parse in the parse worker, as their OOXML siblings do (512 KB or more).
  The parser for a format shall load only when a file of that format opens (PF5's per-format chunks).

### Word (WD97)

- **D-1** The parser shall read the text through the piece table (CLX), so fast-saved files show
  their current text.
- **D-2** It shall apply character properties (font, size, bold, italic, underline, strike, colour,
  highlight, super- and subscript, small caps, hidden) and paragraph properties (alignment,
  indents, spacing, line spacing, keep-with-next, page break before, borders, shading). Properties
  come from the FKPs and the style sheet (STSH), with style inheritance.
- **D-3** It shall rebuild tables from the cell and row marks and the TAP properties: column widths,
  merges, borders, shading, nested tables.
- **D-4** It shall read lists (LST and LFO) into the numbering model, so numbers and bullets render
  as in Word.
- **D-5** It shall read sections (page size, margins, orientation, columns, header and footer
  distances), headers and footers (first, odd and even), footnotes and endnotes, and comments.
- **D-6** It shall show fields as their results; hyperlink fields become links.
- **D-7** It shall show inline and floating pictures (PICF/OfficeArt in the Data stream, and the
  BSE blip store in the table stream) as PNG, JPEG, EMF and WMF (EMF and WMF through `metafileToSvg`).

### PowerPoint (PPT1)

- **P-1** The parser shall follow the Current User stream to the newest user edit and its persist
  directory, so incrementally saved files show their latest state.
- **P-2** It shall read slides, their masters and title masters, with placeholder inheritance for
  text styles (TextMasterStyleAtom) and positions.
- **P-3** It shall read text (TextCharsAtom and TextBytesAtom) with paragraph and character runs
  (StyleTextPropAtom): font, size, colour, bold, italic, underline, alignment, bullets and indent
  levels.
- **P-4** It shall read OfficeArt shapes: preset geometries (mapped to the existing
  `presetGeometry` names), fills (solid, gradient, picture), lines, rotation, flips, groups and
  pictures from the Pictures stream.
- **P-5** It shall show tables (a group shape with table properties) as tables, and speaker notes
  as notes.
- **P-6** It shall honour hidden slides, the slide size and the background (master or slide).

### Excel (XLS1)

- **X-1** The parser shall read the workbook globals: BOUNDSHEET (sheet names, order, hidden and
  very hidden), SST, FONT, FORMAT, XF, PALETTE, DATEMODE (1904), CODEPAGE and DEFINEDNAME.
- **X-2** It shall read cells: NUMBER, RK, MULRK, LABELSST, LABEL, BOOLERR, BLANK, MULBLANK,
  FORMULA with its cached result (and STRING for string results). Formulas show their cached values.
- **X-3** It shall read the layout: COLINFO widths and hidden columns, ROW heights and hidden rows,
  DEFCOLWIDTH and DEFAULTROWHEIGHT, MERGEDCELLS, frozen panes (PANE and WINDOW2), gridlines, and
  the sheet's zoom (SCL).
- **X-4** It shall apply cell formats through XF (number format, font, fill, borders, alignment,
  wrap, indent, rotation) and the palette, so cells look as their XLSX equivalents do.
- **X-5** It shall read hyperlinks (HLINK) and cell comments (NOTE with its OfficeArt text box).
- **X-6** It shall read rows lazily per sheet where the record layout allows, using the row index
  (INDEX and DBCELL), so 65,536-row sheets open as fast as XLSX of the same size.

## 3. Non-functional requirements

- **N-1 Security:** every parser is fuzzed with truncated and bit-flipped versions of the test files
  (the existing hostile-input tests' pattern). No hang over 2 s, no exception except the documented
  errors, and memory bounded by the file size times a small factor. CFB sector chains are checked
  for cycles. Record lengths are checked before allocation.
- **N-2 Size:** each parser is its own lazy chunk, and base does not grow (the PF5 lint rule
  applies). Expected chunk sizes, gzip: DOC 25–35 kB, PPT 20–30 kB, XLS 15–25 kB. Each gets a budget.
- **N-3 Speed:** a 50-page .doc, a 40-slide .ppt and a 10,000-row .xls each show their first page,
  slide or screen in under 1 s on CI hardware (bench files added to `npm run bench`).
- **N-4 Dependencies:** no new runtime dependencies. The formats are documented openly
  (MS-DOC, MS-PPT, MS-XLS, MS-ODRAW and MS-CFB, under Microsoft's Open Specification Promise).
  Apache POI, LibreOffice and other implementations are not copied.
- **N-5 Accessibility:** unchanged from the renderers. Text stays real text, and pictures keep
  their alt text where the file has it.

## 4. Acceptance criteria

- **Given** a .doc with styles, a table, a numbered list and a picture, **when** it opens, **then**
  it shows as Word pages with the same text, numbering, table borders and picture as LibreOffice's
  rendering of the file. Text and page count are checked by DOM; one screenshot per browser.
- **Given** a fast-saved .doc, **when** it opens, **then** the text matches what Word shows (the
  piece table is applied), not the stale text in the stream.
- **Given** a .ppt with a title master, a text box with bullets, an autoshape and a picture, **when**
  it opens, **then** the slides show the inherited title style, bullets at their levels, the shape's
  geometry and fill, and the picture. The slideshow and slide citations work.
- **Given** an incrementally saved .ppt, **when** it opens, **then** the latest edit is shown.
- **Given** an .xls with two sheets (one hidden), merges, frozen panes, number and date formats and
  a formula, **when** it opens, **then** the tabs show only the visible sheet. The merges, the freeze
  and the formatted values match Excel, and the formula shows its cached value.
- **Given** an .xls whose sheet has 65,536 rows, **when** it opens, **then** the first screen shows
  in under 1 s and scrolling to the last row works.
- **Given** any of the three, **when** `extractText` runs on it, **then** the text matches the
  rendered text, with the same units as the OOXML sibling (document, slides, sheets).
- **Given** a Word 95, PowerPoint 95 or Excel 95 file, **when** it opens, **then** the viewer names
  the version and says it isn't supported.
- **Given** a password-protected file in any of the three formats, **when** it opens, **then** the
  viewer says it is protected (until LEG-ENC).
- **Given** a truncated or corrupted file, **when** it opens, **then** the viewer shows what it could
  read with a problem notice, or the standard error message. It never shows a blank page, hangs or
  throws.

## 5. Error handling

| Case | Detected by | What the user sees |
| --- | --- | --- |
| Older version (Word 6/95, PPT 95, Excel 5/95) | FIB `nFib`, missing `Current User`, `Book` stream / BIFF5 BOF | "This is a Word 95 document; only Word 97 and later are supported." |
| Encrypted | FIB `fEncrypted`, `FILEPASS`, `CryptSession10Container` | "This file is password-protected; opening protected .doc/.ppt/.xls files isn't supported yet." (LEG-ENC) |
| Truncated stream, bad offset or length | bounds-checked reader | What was read, with a "parts of this file couldn't be read" notice |
| Record or chain loop | visited set or step limit | Same as above |
| Unknown record | record type | Skipped silently (records are length-prefixed) |
| Unsupported content (OLE object, VBA, chart in .xls) | record or stream type | Its cached picture if any, else the existing "not shown yet" note |
| Out of memory risk (claimed sizes beyond the file's size) | length check before allocating | Parse stops for that part, with the notice |

## 6. Test files

- **Corpus (licence-checked, from Apache POI's test-data, Apache-2.0):** .doc, .ppt and .xls files
  covering: fast-saved Word, tables, lists, pictures, headers and footers, fields; PowerPoint
  masters, incremental saves, pictures, tables, notes; Excel formats, merges, frozen panes, many
  rows, hyperlinks, comments; plus the old-version and encrypted cases. Each is listed in
  `corpus/manifest.json` with what it exercises, hashed in `corpus/lock.json`, and covered by the
  corpus spec (renders, no page errors, a screenshot).
- **Demo samples:** generated from the existing `sample.docx`, `sample.pptx` and `sample.xlsx` with
  LibreOffice headless (`soffice --convert-to doc|ppt|xls`), committed under `apps/demo/public/samples`,
  so the demo shows each format. A script records how they were made.
- **Behaviour tests (Playwright, DOM assertions first):** one spec per format, modelled on the
  existing Word, PowerPoint and Excel specs. For XLS, the Excel behaviour suite's cases that make
  sense read-only run against the converted workbook.
- **Unit tests:** record readers, string decoding, the piece table, property inheritance, BIFF cell
  records, the persist directory; fuzzing per N-1.

## 7. Implementation checklist

LEG0
- [x] This spec; plan items WD97, PPT1, XLS1, LEG-ENC
- [x] Corpus entries from POI test-data, and LibreOffice-made demo samples
- [x] `packages/core/src/legacy/`: a record reader over CFB streams (bounds, loops) and the string decoders
- [x] CFB reader review against hostile files (sector chains, mini stream, sizes)
- [x] Old-version and encrypted messages (`detect()`'s `unsupportedVersion` and `encrypted`)
- [ ] Registry wiring: `doc`/`ppt`/`xls` → renderer plus parser group; remove them from `comingSoon` (with WD97, PPT1, XLS1)

WD97
- [x] FIB and table stream; piece table; text
- [x] STSH, CHPX/PAPX FKPs, SEPX → runs, paragraphs, styles, sections
- [x] Tables (TAP), lists (LST/LFO), headers and footers, notes, comments, fields, hyperlinks
- [x] Pictures (Data stream PICF, OfficeArt BSE)
- [x] `extractText`, parse worker, budget, corpus, spec, demo sample

PPT1
- [ ] Current User, UserEditAtom chain, persist directory
- [ ] Document, slide and master containers; text styles and inheritance
- [ ] Text atoms and style runs; OfficeArt shapes and geometry mapping; pictures
- [ ] Tables, notes, hidden slides, backgrounds
- [x] `extractText`, parse worker, budget, corpus, spec, demo sample

XLS1
- [x] BOF and globals; SST (with CONTINUE); FONT, FORMAT, XF, PALETTE
- [x] Cell records; lazy per-sheet reading (a 65,536-row sheet reads in under 200 ms in one pass, so INDEX/DBCELL row windows weren't needed: XLS3)
- [x] COLINFO, ROW, MERGEDCELLS, PANE/WINDOW2, HLINK, NOTE (SCL: XLS3)
- [x] Workbook reader for `openWorkbook`; `extractText`, parse worker, budget, corpus, spec, demo sample
- Charts and pictures in .xls: XLS2. Conditional formats, data validation, zoom: XLS3.

Later: LEG-ENC (RC4, RC4 CryptoAPI, XOR); .xls charts; editing (not planned).
