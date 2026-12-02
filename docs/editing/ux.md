# Editing: UX specification

Status: proposal (December 2026). Based on the research in
`reports/Document editor UX conventions.md` (Acrobat, Preview, Apryse WebViewer, Nutrient, Excel
for the web, Google Sheets, Word for the web, Google Docs, Fluent 2, Spectrum 2, Material 3,
WAI-ARIA APG, WCAG 2.2). Items marked *(weak)* rest on thin evidence and are confirmed by usability
checks before we freeze them.

**Principle: copy what users already know, and be more conservative than standalone apps.**
The viewer lives inside someone else's page, so it never takes over keys, dialogs or storage that
belong to the host.

## 1. Shared conventions (all formats)

| # | Convention |
| --- | --- |
| S1 | **Mode control at the top right** of the toolbar, labelled with the current mode: *Viewing* / *Editing* (/ *Suggesting* for DOCX). Viewing is the default. Hidden when the format cannot be edited; shows Viewing only when the host passes `edit: false` at runtime. |
| S2 | **Escape backs out one level**: close popover → cancel the cell or text edit → return to Select tool → (in Editing, with nothing active) nothing. It never discards saved work and never leaves the mode. |
| S3 | **Undo/redo** buttons in the toolbar; Ctrl/⌘+Z, and both Ctrl+Y and Ctrl/⌘+Shift+Z for redo. 100 steps; edits to one target within 500 ms are one step. |
| S4 | **Save**: Ctrl/⌘+S only while focus is inside the viewer and in an editing mode; the browser's "Save page" never opens then. Save button set apart at the end of the toolbar; "Download original" in the overflow menu while there are unsaved changes. |
| S5 | **Save status text** next to the file name: *Unsaved changes* / *Saving…* / *Saved* / *Couldn't save*, in a `role="status"` region (announced politely). Failure also shows a banner under the toolbar with **Retry** (`role="alert"`), dismissible, never a self-closing toast. |
| S6 | **Toolbar**: one line, never wraps; overflow into a *More* menu (icon + label). Groups split by dividers; destructive actions apart. `role="toolbar"`, one Tab stop, arrow keys move inside; toggles use `aria-pressed`; the tool set is a `radiogroup`. Targets ≥ 24×24 px (32 px default). Tooltips show the shortcut. F6 moves focus between toolbar, document and side panel. |
| S7 | **Shortcuts scoped to the viewer**: nothing fires unless focus is inside. Single-letter tool keys off by default (`edit.letterShortcuts: true` turns them all on). |
| S8 | **Remember choices**: author name (from `edit.author`) and the last style per tool, for the session; persisted only through the host's store (WCAG 3.3.7). |
| S9 | **No drag-only actions**: every drag (move, resize, draw a shape, place a signature) has a click or keyboard alternative (WCAG 2.5.7). Sticky toolbars and banners never hide focus (`scroll-padding`, WCAG 2.4.11). |
| S10 | **Leaving with unsaved changes**: the library exposes `dirty`; a `beforeunload` guard only with `edit.confirmLeave`, attached while dirty and removed after save. |
| S11 | **Draft recovery** (only with a `DraftStore`): a non-modal bar under the toolbar: "Unsaved changes from {time} — **Restore** · Discard". Never restored automatically. |
| S12 | **Lossy actions say Export**: "Export flattened PDF", never "Save". |

### Layout

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ☰  report.xlsx · Saved      [tools…]  ↶ ↷  │ 🔍 ⋯ │      [Editing ▾]  [Save] │  toolbar (one line)
├───────────────────────────────────────────────────────────────────────────────┤
│ ⚠ Couldn't save. [Retry] [×]                                                 │  banner (only on error / draft)
├───────────────────────────────────────────────────────────────────────────────┤
│ format sub-bar (formula bar / style popover anchor / review bar)              │
│                                                                               │
│                         document surface                                      │
│                                                                    side panel │
└───────────────────────────────────────────────────────────────────────────────┘
```

In Viewing mode the toolbar is today's toolbar plus the mode control; tools, undo/redo and Save
appear only in Editing. Narrow widths (< 600 px): tools collapse into one tool button with a
menu; mode control and Save stay visible.

## 2. PDF: forms, annotations, signatures

| Area | Behaviour |
| --- | --- |
| Forms | Fields are fillable in **Viewing** mode too when `edit` is on (as in Acrobat and Preview): click and type; Tab follows the document's field order *(weak)*. Filling marks the document unsaved. |
| Tool order | Select/Pan · Highlight, Underline, Strikeout · Note · Free text · Ink · Shapes (rectangle, ellipse, line, arrow) · Stamp/Image · Signature · ↶ ↷ · Save. Comments and signatures in a collapsible side panel. |
| Tool model | Select is the default. Tools are one-shot with a lock (pin) toggle; Escape returns to Select. Holding Space pans temporarily. |
| Text markup | Select text, then choose from a small floating menu (Highlight, Underline, Strikeout, Comment); or arm the tool, then select text. |
| Point annotations | Arm the tool, then click. Shapes: drag, or click one corner and then the other. Keyboard: with a tool armed, Enter places it at the focused point of the page. |
| Selected annotation | Handles to move and resize; arrow keys nudge (Shift = 10 px); X/Y/W/H fields in the properties popover; Delete/Backspace removes *(weak)*; Ctrl/⌘+C/X/V/D for copy, cut, paste and duplicate. |
| Style | A floating popover per tool: stroke colour, fill, opacity, width/font size, with numeric inputs as well as sliders. The last style per tool is remembered. |
| Signatures | A dialog with Draw / Type / Upload tabs and a description field (alt text). Placing works like a stamp. Saved signatures exist only if the host passes a store. |
| Save | **Save** = incremental update (annotations stay editable). **Export flattened PDF** in the overflow menu. No changes → the original bytes. |
| Letter keys (opt-in) | H highlight, U underline, K strikeout, N note, T free text, F freehand ink, R rectangle, S signature, Esc select. |

## 3. CSV/TSV and XLSX: cells

Cell modes follow Excel's (Ready, Enter, Edit), which the APG grid pattern calls navigation and
editing modes.

| Key / action | Ready (navigation) | Enter (typing replaced the cell) | Edit (F2 / double-click) |
| --- | --- | --- | --- |
| Printable character | Replace content and enter **Enter** mode | Types | Types |
| Arrows | Move the selection | Commit and move | Move the caret |
| F2 | → Edit | → Edit | → Enter |
| Enter / Shift+Enter | `enterBehavior: 'edit'` (default) starts Edit; `'moveDown'` moves | Commit, move down / up | Commit, move down / up |
| Tab / Shift+Tab | Move right / left | Commit, move right / left | Commit, move right / left |
| Escape | Clear the copy marquee | Cancel | Cancel |
| Delete | Clear the selected cells | Deletes a character | Deletes a character |
| Backspace | Clear the cell and start Enter mode | Deletes a character | Deletes a character |
| Alt/⌥+Enter | — | Line break in the cell | Line break in the cell |
| Ctrl/⌘+Enter | Fill the selection with the active value *(weak)* | Commit and stay | Commit and stay |

- **Selection**: Shift+Arrow extends; Ctrl+Space selects the column, Shift+Space the row,
  Ctrl/⌘+A everything; click and Shift+click; drag selects.
- **Formula bar** (XLSX, and optionally CSV) above the grid, sharing one edit buffer with the
  in-cell editor; the name box shows the address. Sheet tabs at the bottom (as today).
- **Entry parsing (XLSX)**: a leading `'` forces text; a leading `=` is a formula (stored; shown
  computed where our evaluator can, otherwise as the formula until Excel recalculates); numbers,
  `%` and locale dates are recognised; cells formatted as Text skip parsing. **CSV**: what you
  type is stored as typed; no coercion.
- **Clipboard**: copy writes TSV and an HTML table; paste splits TSV across cells from the active
  cell; pasting past the last row or column asks before adding rows (never silently).
  Ctrl/⌘+Shift+V pastes values only.
- **Rows and columns (CSV first; XLSX in E3b)**: context menu and header menus (insert above,
  below, delete), with keyboard access via Shift+F10 / the Menu key.
- **Undo**: each commit, paste, fill or clear-range is one step.
- **ARIA**: `role="grid"`, roving tabindex, `aria-selected`, `aria-readonly="true"` in Viewing,
  `aria-rowindex`/`aria-colindex` with windowing; the cell address and value are announced
  politely on move; the editor is a labelled text field ("B6, edit").

## 4. DOCX: text, tracked changes, comments

| Area | Behaviour |
| --- | --- |
| Modes | Viewing / Editing / Suggesting in the mode control. Suggesting records every edit as `w:ins`/`w:del` with the configured author; there is no separate Track Changes toggle. |
| Toolbar (Editing) | ↶ ↷ · paragraph style picker · **B** *I* U · bulleted / numbered list · alignment · review group (Comment, Previous, Next, Accept, Reject, Markup: Simple / All). |
| Tracked changes | Insertions underlined and deletions struck through in the author's colour; margin cards with author, date, ✓ Accept and ✗ Reject; Accept all / Reject all in the review menu. Existing tracked changes are shown in Viewing too (read-only cards). |
| Comments | Ctrl+Alt+M (⌘+⌥+M) on a selection; side panel or margin cards; Ctrl/⌘+Enter posts, Esc cancels; the selected comment highlights its range. |
| Keys | Ctrl/⌘+B/I/U; Ctrl/⌘+Z; Ctrl+Y and Ctrl/⌘+Shift+Z; Ctrl/⌘+Shift+V pastes as plain text; Ctrl+Alt+1–6 headings. |
| Layout | Paged view as today; the caret stays visible while pages reflow. |
| Save | Patches `word/document.xml` (and `comments.xml`); everything else byte for byte. |

## 5. Copy and messages

All new strings go through `messages.ts` (i18n, pseudo-locale tests, RTL). Initial English:

| Key | Text |
| --- | --- |
| `edit.mode.view` / `edit` / `suggest` | Viewing / Editing / Suggesting |
| `edit.status.unsaved` / `saving` / `saved` / `error` | Unsaved changes / Saving… / Saved / Couldn't save |
| `edit.banner.error` | Couldn't save your changes. |
| `edit.banner.retry` | Retry |
| `edit.draft.found` | You have unsaved changes from {time}. |
| `edit.draft.restore` / `discard` | Restore / Discard |
| `edit.save` / `downloadOriginal` / `exportFlattened` | Save / Download original / Export flattened PDF |
| `edit.tool.lock` | Keep tool selected |

## 6. Things we deliberately do not copy

- Ribbons and multi-row toolbars (too heavy for an embedded viewer).
- Single-letter shortcuts on by default (they steal keys from the host page).
- Our own `beforeunload` dialog by default (the host owns navigation).
- Silent autosave to browser storage, or "Saved" for anything that only reached a draft.
- Modal "Are you sure?" dialogs for undoable actions; undo is the safety net.

## 7. UX validation

- Hallway tests of the three main flows (fill and sign a PDF, fix cells in a CSV, suggest an edit
  in DOCX) with people who use Acrobat, Excel and Word daily; note any "where is…" moments.
- Screen-reader passes (VoiceOver + Safari, NVDA + Firefox) on each flow.
- Confirm the *(weak)* items above against current product behaviour before E1b, E2 and E4 freeze.
