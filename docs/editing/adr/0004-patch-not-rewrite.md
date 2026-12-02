# ADR-0004: Writers patch the original; they never regenerate files

## Status
Proposed

## Context
Our parsers read a subset of each format. A writer that regenerates XLSX or DOCX from our model
would silently drop everything we do not model (custom XML, extensions, VBA parts, unknown
attributes). Users would lose data without warning.

## Decision
Writers take the original bytes and the edits and replace only the affected spans:
- CSV: rewrite only edited rows, using recorded row spans, delimiter, quoting, line endings, BOM.
- XLSX: replace or insert `<c>` elements in the edited sheets' `<sheetData>`; new text as inline
  strings; when formulas change, drop `calcChain.xml` (and its relationship and content-type
  override) and set `fullCalcOnLoad`.
- DOCX: re-serialise only edited paragraphs (and `comments.xml` when used); untouched paragraphs
  keep their original XML text.
- A ZIP patcher in core writes a new archive and copies untouched entries' compressed bytes and
  headers without recompressing.
Saving with no edits returns the original `Uint8Array`. Anything lossy is labelled "Export".

## Alternatives Considered
- **Model-to-file serialisers** — simpler per format, lossy by construction.
- **fflate `zipSync` for the whole archive** — recompresses every entry: slower and not
  byte-identical.

## Consequences
- Positive: lossless by design; testable byte-for-byte; small diffs.
- Negative: writers must work with XML source offsets; parsers need to record spans (R7, R8).

## Trade-offs
More careful writer code, in exchange for never damaging a user's file.
