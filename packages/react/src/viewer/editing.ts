/**
 * The editing slice of the controller (ADR-0006): mode, undo/redo, saving and its status, autosave
 * and the leave guard, over the session an editable renderer reports. Storage stays with the app:
 * `onSave` gets the bytes; without it, saving downloads the file.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { BaseOp, ChangeSource, DraftStore, EditSession, EditSessionOptions, SessionState } from '@anypreview/core/edit';
import { DRAFT_SCHEMA, draftKey, usableDraft } from '@anypreview/core/internal/edit/drafts';
import type { EditMode, EditorHandle, EditTool, RendererEditing } from '../types';
import { downloadBytes, toError, warn } from '../util';

export type SaveStatus = 'clean' | 'unsaved' | 'saving' | 'saved' | 'error';

/** The `edit` option. */
export interface EditOptions {
  /** Named on every change (and, later, on annotations and tracked changes). */
  author?: string;
  /** Mode when a document opens (default `'view'`). */
  initialMode?: EditMode;
  /** Hand the file to `onSave` by itself: `'debounced'` after a quiet spell, `'immediate'` after every change. Default `'off'`. */
  autoSave?: 'off' | 'debounced' | 'immediate';
  /** Quiet spell for `'debounced'` autosave (default 2000 ms). */
  autoSaveDelay?: number;
  /** Ask before the page is closed or reloaded with unsaved changes (default false; apps with routers usually guard themselves). */
  confirmLeave?: boolean;
  /** Undo steps kept (default 100). */
  historyLimit?: number;
  /** Tables: Enter on a cell starts editing it (default, as in Google Sheets) or moves down (as in Excel). */
  enterBehavior?: 'edit' | 'moveDown';
  /**
   * Keep unsaved changes as a draft so they survive a reload or a crash (off by default: drafts hold
   * document content). On opening the same file again, the reader is offered to restore them.
   */
  drafts?: DraftOptions;
}

export interface DraftOptions {
  /** Where drafts are kept: `memoryDraftStore()`, `indexedDbDraftStore()` or your own. */
  store: DraftStore;
  /** Identifies the document in your app (default: the file name). The file's fingerprint is added. */
  documentId?: string;
  /** How long a draft is kept (default 7 days). */
  ttl?: number;
  /** Quiet spell before a draft is written (default 1000 ms). */
  delay?: number;
}

/** A draft found for this file, waiting for the reader to restore or discard it. */
export interface DraftOffer {
  savedAt: number;
  restore: () => void;
  discard: () => void;
}

export interface EditChange {
  source: ChangeSource;
  ops: BaseOp[];
}

export interface SaveInfo {
  fileName?: string;
  mime: string;
}

/** What the controller exposes while editing is on and the document can be edited. */
export interface EditingState {
  mode: EditMode;
  modes: EditMode[];
  setMode: (mode: EditMode) => void;
  /** Tools for this format (empty when it has none), the active one, and a way to choose. */
  tools: EditTool[];
  tool: EditTool;
  setTool: (tool: EditTool) => void;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** Save now (to `onSave`, or a download without it). Resolves with the file's bytes. */
  save: () => Promise<Uint8Array>;
  /** Drop all changes. */
  discard: () => void;
  saveStatus: SaveStatus;
  /** Why the last save failed, while `saveStatus` is `'error'`. */
  saveError?: Error;
  /** Every change since the original, as JSON operations. */
  exportChanges: () => BaseOp[];
  /** Apply changes exported earlier. */
  applyChanges: (ops: BaseOp[]) => void;
  /** The session itself, for custom editing UIs. */
  session: EditSession<unknown, BaseOp>;
  /** Set while a draft from earlier is waiting to be restored or discarded. */
  draft?: DraftOffer;
}

export interface EditingDeps {
  edit?: boolean | EditOptions;
  editor?: EditorHandle;
  resetKey: unknown;
  fileName?: string;
  mime?: string;
  onSave?: (bytes: Uint8Array, info: SaveInfo) => void | Promise<void>;
  onChange?: (change: EditChange) => void;
  onSaveStateChange?: (status: SaveStatus) => void;
  /** Fingerprint of the original bytes (needed for drafts). */
  fingerprint?: () => string;
}

const NO_STATE: SessionState<unknown> = { model: undefined, revision: 0, dirty: false, canUndo: false, canRedo: false };
const noSubscribe = () => () => {};

export function editOptions(edit: boolean | EditOptions | undefined): EditOptions | undefined {
  return edit ? (edit === true ? {} : edit) : undefined;
}

/** The props an editable renderer gets, or undefined when editing is off. */
export function useRendererEditing(edit: boolean | EditOptions | undefined, mode: EditMode): RendererEditing | undefined {
  const opts = editOptions(edit);
  const author = opts?.author;
  const historyLimit = opts?.historyLimit;
  const enterBehavior = opts?.enterBehavior ?? 'edit';
  const sessionOptions = useMemo<EditSessionOptions>(() => ({ author, historyLimit }), [author, historyLimit]);
  return useMemo(() => (opts ? { mode, sessionOptions, enterBehavior } : undefined), [!!opts, mode, sessionOptions, enterBehavior]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useEditMode(edit: boolean | EditOptions | undefined, resetKey: unknown) {
  const on = !!edit;
  const initial = editOptions(edit)?.initialMode ?? 'view';
  const [mode, setMode] = useState<EditMode>(initial);
  // A new document, editing being turned on, or a new `initialMode` starts in the initial mode.
  useEffect(() => setMode(initial), [resetKey, on, initial]);
  return [mode, setMode] as const;
}

export function useEditing(d: EditingDeps & { mode: EditMode; setMode: (m: EditMode) => void }): EditingState | undefined {
  const opts = editOptions(d.edit);
  const session = opts ? d.editor?.session : undefined;
  const state = useSyncExternalStore(
    useCallback((cb: () => void) => (session ? session.subscribe(cb) : noSubscribe()), [session]),
    () => (session ? session.getState() : NO_STATE),
  );
  const callbacks = useRef(d);
  callbacks.current = d;

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<Error>();
  const [everSaved, setEverSaved] = useState(false);
  useEffect(() => {
    setSaving(false);
    setSaveError(undefined);
    setEverSaved(false);
  }, [session]);

  // Every change, undo and redo goes to onChange.
  useEffect(() => {
    if (!session) return;
    return session.subscribe((e) => {
      if (e.type === 'change') callbacks.current.onChange?.({ source: e.source, ops: e.ops });
    });
  }, [session]);

  const inFlight = useRef<Promise<Uint8Array> | undefined>(undefined);
  const save = useCallback(async (): Promise<Uint8Array> => {
    if (!session) throw new Error('Nothing to save: this document is not being edited.');
    // One save at a time; a request during a save waits for it, then saves what changed since.
    while (inFlight.current) await inFlight.current.catch(() => undefined);
    const { onSave, fileName, mime = 'application/octet-stream' } = callbacks.current;
    setSaving(true);
    const run = session.save((bytes) => (onSave ? onSave(bytes, { fileName, mime }) : downloadBytes(bytes, fileName ?? 'document', mime)));
    inFlight.current = run;
    try {
      const bytes = await run;
      setSaveError(undefined);
      setEverSaved(true);
      return bytes;
    } catch (err) {
      setSaveError(toError(err));
      throw err;
    } finally {
      inFlight.current = undefined;
      setSaving(false);
    }
  }, [session]);

  const saveStatus: SaveStatus = saving ? 'saving' : state.dirty ? (saveError ? 'error' : 'unsaved') : everSaved ? 'saved' : 'clean';
  useEffect(() => {
    if (session) callbacks.current.onSaveStateChange?.(saveStatus);
  }, [saveStatus, session]);

  // Autosave: after changes, or retrying a failed save with growing pauses (2 s … 60 s).
  const autoSave = opts?.autoSave ?? 'off';
  const delay = autoSave === 'immediate' ? 0 : (opts?.autoSaveDelay ?? 2000);
  const failures = useRef(0);
  useEffect(() => {
    if (!saveError) failures.current = 0;
  }, [saveError]);
  useEffect(() => {
    if (!session || autoSave === 'off' || !d.onSave || !state.dirty || saving) return;
    const wait = saveError ? Math.min(60_000, 2000 * 2 ** failures.current) : delay;
    const timer = setTimeout(() => {
      if (saveError) failures.current++;
      save().catch(() => undefined);
    }, wait);
    return () => clearTimeout(timer);
  }, [session, autoSave, delay, state.revision, state.dirty, saving, saveError, save, d.onSave]);

  // Pending autosave is flushed when the page is hidden (tab switched, closed on mobile).
  useEffect(() => {
    if (!session || autoSave === 'off' || !d.onSave) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden' && session.getState().dirty) save().catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [session, autoSave, save, d.onSave]);

  // Leave guard: only while there are unsaved changes, and only when the app asked for it.
  const confirmLeave = !!opts?.confirmLeave;
  useEffect(() => {
    if (!session || !confirmLeave || !state.dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [session, confirmLeave, state.dirty]);

  // ---- drafts ----
  const drafts = opts?.drafts;
  const store = drafts?.store;
  const key = useMemo(
    () => (session && store && d.fingerprint ? draftKey(drafts?.documentId ?? d.fileName ?? 'document', d.fingerprint()) : undefined),
    [session, store, drafts?.documentId, d.fileName], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [offer, setOffer] = useState<{ savedAt: number; ops: BaseOp[] }>();
  // Look for a draft when a document opens for editing.
  useEffect(() => {
    setOffer(undefined);
    if (!session || !store || !key) return;
    let alive = true;
    Promise.resolve(store.get(key))
      .then((draft) => {
        if (!alive || !draft) return;
        if (usableDraft(draft, key.slice(key.lastIndexOf('#') + 1), session.format)) setOffer({ savedAt: draft.savedAt, ops: draft.ops });
        else void Promise.resolve(store.delete(key)).catch(() => undefined);
      })
      .catch((err: unknown) => warn('could not read the draft', err));
    return () => {
      alive = false;
    };
  }, [session, store, key]);
  // Write the draft after a quiet spell while there are unsaved changes; remove it once there are
  // none. Nothing is written while an earlier draft waits for the reader's decision.
  const writeDraft = useCallback(() => {
    if (!session || !store || !key) return;
    const s = session.getState();
    const now = Date.now();
    const job = s.dirty
      ? store.put(key, { schema: DRAFT_SCHEMA, fingerprint: key.slice(key.lastIndexOf('#') + 1), format: session.format, ops: session.exportChanges(), savedAt: now, expiresAt: now + (drafts?.ttl ?? 7 * 24 * 60 * 60 * 1000) })
      : store.delete(key);
    Promise.resolve(job).catch((err: unknown) => warn('could not keep the draft', err));
  }, [session, store, key, drafts?.ttl]);
  useEffect(() => {
    if (!session || !store || !key || offer) return;
    const timer = setTimeout(writeDraft, state.dirty ? (drafts?.delay ?? 1000) : 0);
    return () => clearTimeout(timer);
  }, [session, store, key, offer, state.revision, state.dirty, writeDraft, drafts?.delay]);
  useEffect(() => {
    if (!session || !store || !key || offer) return;
    const flush = () => {
      if (document.visibilityState === 'hidden') writeDraft();
    };
    window.addEventListener('pagehide', writeDraft);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('pagehide', writeDraft);
      document.removeEventListener('visibilitychange', flush);
    };
  }, [session, store, key, offer, writeDraft]);

  if (!session || !d.editor) return undefined;
  return {
    mode: d.mode,
    modes: d.editor.modes ?? ['view', 'edit'],
    setMode: d.setMode,
    tools: d.editor.tools ?? [],
    tool: d.editor.tool ?? 'select',
    setTool: (tool) => d.editor?.setTool?.(tool),
    dirty: state.dirty,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    undo: () => void session.undo(),
    redo: () => void session.redo(),
    save,
    discard: () => session.discard(),
    saveStatus,
    saveError: saveStatus === 'error' ? saveError : undefined,
    exportChanges: () => session.exportChanges(),
    applyChanges: (ops) => session.applyChanges(ops),
    session,
    draft: offer && {
      savedAt: offer.savedAt,
      restore: () => {
        setOffer(undefined);
        try {
          session.applyChanges(offer.ops);
        } catch (err) {
          // The draft no longer fits this document (a different library version): drop it.
          warn('could not restore the draft', err);
          if (store && key) void Promise.resolve(store.delete(key)).catch(() => undefined);
        }
      },
      discard: () => {
        setOffer(undefined);
        if (store && key) void Promise.resolve(store.delete(key)).catch(() => undefined);
      },
    },
  };
}
