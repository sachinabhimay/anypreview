/**
 * Drafts (ADR-0005): unsaved changes kept somewhere the app chooses, so they survive a reload or a
 * crash. Off unless the app passes a store. A draft holds the operations since the original file
 * (not the file), keyed by the app's document id and a fingerprint of the original bytes, so a
 * draft is only ever offered for the exact file it was made from.
 */
import type { BaseOp } from './session';

/** Bumped when the draft format changes; older drafts are ignored. */
export const DRAFT_SCHEMA = 1;

export interface Draft {
  schema: number;
  /** Fingerprint of the original file's bytes. */
  fingerprint: string;
  /** The format driver's id (`csv`, `pdf`, …). */
  format: string;
  /** Every change since the original, oldest first (`EditSession.exportChanges()`). */
  ops: BaseOp[];
  /** When the draft was written (ms since epoch). */
  savedAt: number;
  /** After this it is ignored and removed (ms since epoch). */
  expiresAt: number;
}

/** Where drafts are kept. All methods may be asynchronous; errors are reported, never thrown at the reader. */
export interface DraftStore {
  get(key: string): Draft | undefined | Promise<Draft | undefined>;
  put(key: string, draft: Draft): void | Promise<void>;
  delete(key: string): void | Promise<void>;
  /** Remove every draft (e.g. when the user signs out). */
  clear?(): void | Promise<void>;
}

/** Drafts in memory: they survive unmounting the viewer, not a reload. Useful for tests and SPAs. */
export function memoryDraftStore(): DraftStore & { size: () => number } {
  const map = new Map<string, Draft>();
  return {
    get: (key) => map.get(key),
    put: (key, draft) => void map.set(key, structuredClone(draft)),
    delete: (key) => void map.delete(key),
    clear: () => map.clear(),
    size: () => map.size,
  };
}

/** The key a document's draft is stored under. */
export const draftKey = (documentId: string, fingerprint: string) => `${documentId}#${fingerprint}`;

/** Whether a stored draft can be offered for this file and format now. */
export function usableDraft(draft: unknown, fingerprint: string, format: string, now = Date.now()): draft is Draft {
  if (!draft || typeof draft !== 'object') return false;
  const d = draft as Partial<Draft>;
  return d.schema === DRAFT_SCHEMA && d.fingerprint === fingerprint && d.format === format && Array.isArray(d.ops) && d.ops.length > 0 && typeof d.expiresAt === 'number' && d.expiresAt > now;
}
