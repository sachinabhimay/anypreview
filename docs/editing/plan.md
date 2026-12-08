# Editing: delivery plan

Status: R done (0.3.0); E0, E1a, E1b, E2, E3, E4a, E4b and E5 built (December 2026; E1b's signatures dialog last). Architecture in [`architecture.md`](architecture.md), decisions
in [`adr/`](adr/), UX in [`ux.md`](ux.md). Sizes: S ≤ 2 days, M ≤ 1 week, L ≤ 2 weeks, XL > 2 weeks.

Every phase is a set of small PRs; each merges green (CI, Docker visual snapshots) and leaves the
viewer unchanged for apps that do not turn editing on.

## Phase R: refactors (no behaviour change)

| Step | What | Size | Done when |
| --- | --- | --- | --- |
| R1 | Typed `RendererInfo` (drop the index signature) | S | Typecheck passes with no `unknown` reads of renderer info |
| R3 | Split `controller.tsx` into composed hooks | M | Each hook has unit tests; `controller.tsx` < 250 lines; public API identical |
| R4 | Command registry and scoped keyboard map | M | All current shortcuts come from the registry; browser keyboard tests unchanged |
| R5 | Configurable toolbar items | S | Docs example of a custom toolbar; visual snapshots unchanged |
| R6 | PDF annotation layer (links, widgets) | M | Links in PDFs clickable through `safeHref`/`onLinkClick`; forms visible; 500-page sample still windowed |
| R7 | ZIP raw entry access and patcher | S | Round-trip test: every corpus ZIP rewritten with no changes is byte-identical |
| R8 | CSV source spans and dialect | S | Corpus CSVs re-emitted byte-identical |

R1, R3, R7 and R8 are independent and can run in parallel; R4 before R5. R2 became part of E0/E2
(see the ADR-0001 amendment).

## Phase E: editing

| Phase | What | Size | Depends on |
| --- | --- | --- | --- |
| E0 | `EditSession`, history, `editing` controller slice, mode control, undo/redo, save status, `onSave`, autosave, `confirmLeave`, size budget (done: 2.2 kB gzip) | M | R1, R3, R4, R5 |
| E1a | PDF: fill forms, save (`saveDocument`), PDF driver with delegated history | M | E0, R6 |
| E2 | CSV/TSV: cell modes, selection, clipboard, rows/columns, lossless save | M | E0, R8 |
| E5 | Drafts: `DraftStore`, memory and IndexedDB adapters, recovery bar | S–M | E0 |
| E1b | PDF: annotation tools, style popover, signatures dialog, Export flattened (after a 1-day spike, ADR-0003). Done: signatures are drawn, typed or uploaded in a dialog with a description (alt text), then placed and saved as Stamp annotations, the same path as the Image tool | L | E1a |
| E3 | XLSX: values and formulas, formula bar, patched save | L | E2, R7 |
| E4a | DOCX: edit text inside paragraphs of plain runs, keeping each run's formatting; patched save of the edited paragraphs | L | E0, R7 |
| E4b | DOCX: split and join paragraphs; bold, italic, underline | M | E4a |
| E4c | DOCX: show tracked changes (four markup modes), accept and reject them as saved edits (done, December 2026); Suggesting mode is E4C2 | L | E4a |
| E4d | DOCX: add and reply to comments | M | E4a |
| E3b | XLSX: insert/delete rows and columns, formatting. Split into XE1–XE5 in [../specs/excel.spec.md](../specs/excel.spec.md) | XL | E3 |
| E1c | PDF: page operations (delete, rotate, reorder) | M | E1a |

Suggested order: **R (parallel) → E0 → E1a → E2 → E5 → E1b → E3 → E4**, then E3b and E1c when
asked for. E0 through E2 deliver forms, CSV editing and the full save experience; each later phase
is a decision point.

## Definition of done (every E phase)

- Byte-identical no-op round trip for every corpus file of the format.
- Outside checks green: LibreOffice headless opens saved XLSX/DOCX without repair; `qpdf --check`
  for PDFs.
- Playwright: mouse and keyboard flows, undo/redo, save status, in Chromium, Firefox and WebKit;
  axe clean in edit mode; snapshots in light, dark and RTL.
- Performance budgets on the large samples (keystroke/commit ≤ 50 ms main thread).
- Docs page and demo toggle; changeset; ADRs updated if a decision changed.

## Risks

| Risk | Likelihood | Mitigation |
| --- | --- | --- |
| pdf.js editor APIs shift in the next major | High | Bridge module, pinned version, per-tool tests, upgrade as a dedicated PR |
| DOCX editing larger than estimated (layout, caret, IME) | High | E4 last; start with Suggesting on simple paragraphs; decide after E3 |
| IME / composition input bugs in grids and DOCX | Medium | Use native `<input>`/`contenteditable` for the active editor only; CJK test cases in Playwright |
| Writers produce files Office repairs | Medium | LibreOffice check in CI; patch, don't rewrite; corpus of real-world files |
| Bundle growth for viewer-only apps | Low | size-limit check on the main chunk in CI |

## Decisions for review

1. Packaging as subpath entries in the existing packages (ADR-0007), instead of `@anypreview/edit`.
2. Default UI: full editing toolbar in `DocViewer` (proposed), plus the headless `useEditing()`.
3. Signatures: drawn, typed and uploaded only; no certificate-based signing.
4. Forms fillable in Viewing mode when `edit` is on (as Acrobat and Preview do).
5. Start with Phase R now, or only after the E0 API has been reviewed as a draft PR.
