/**
 * `@anypreview/core/edit`: editing building blocks (sessions, drivers, writers). Not part of the
 * main entry, so viewer-only apps never load it (ADR-0007).
 */
export { createEditSession } from './session';
export type { BaseOp, ChangeSource, EditSession, EditSessionOptions, FormatDriver, SessionEvent, SessionState } from './session';
export { patchZip } from '../zip/patch';
export type { PatchZipOptions, ZipChange } from '../zip/patch';
