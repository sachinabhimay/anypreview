/**
 * `@anypreview/core/edit`: editing building blocks (sessions, drivers, writers). Not part of the
 * main entry, so viewer-only apps never load it (ADR-0007).
 */
export { createEditSession } from './session';
export type { BaseOp, ChangeSource, EditSession, EditSessionOptions, FormatDriver, SessionEvent, SessionState } from './session';
export { patchZip } from '../zip/patch';
export type { PatchZipOptions, ZipChange } from '../zip/patch';
export { csvFromParsed, openCsv } from './csv';
export type { CsvFile, CsvModel, CsvOp } from './csv';
export { encodeText, EncodingError } from '../text/encode';
export { DRAFT_SCHEMA, draftKey, memoryDraftStore, usableDraft } from './drafts';
export type { Draft, DraftStore } from './drafts';
export { openXlsxForEditing, parseCellInput, patchSheetXml, XlsxEditError } from './xlsx';
export type { ParseInputOptions, XlsxCellInput, XlsxFile, XlsxModel, XlsxOp, XlsxRestoreOp, XlsxSetCellsOp, XlsxStructureOp } from './xlsx';
export { openDocxForEditing, paragraphPart, readParagraphXml, setRunFormat, writeParagraphParts } from './docx';
export type { DocxFile, DocxModel, DocxOp, DocxPart, DocxRun, DocxRunItem } from './docx';
export { resolveRevisions } from './docx-revisions';
export type { RevisionDecision } from './docx-revisions';
