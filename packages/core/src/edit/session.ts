/**
 * The editing session for one open document (ADR-0001, ADR-0002): the original bytes, the current
 * model, and the history of operations that led to it. Undo applies an operation's inverse; the
 * unsaved state is derived from the history, so undoing back to the saved state is clean again.
 * Framework-free: React (or anything else) subscribes to it.
 */

/** Every edit is a plain-JSON operation. Drivers add their own fields. */
export interface BaseOp {
  /** Namespaced kind, e.g. `csv.setCell`. */
  type: string;
  /** When it was made (ms since epoch), filled in by the session. */
  at?: number;
  /** Who made it, from the session's `author`. */
  author?: string;
}

/** What one format knows: how to apply an operation, and how to write the file back. */
export interface FormatDriver<M, Op extends BaseOp> {
  /** Format id, e.g. `csv`. */
  format: string;
  /** Pure: the new model and the operation(s) that undo it. Throw to refuse an operation. */
  apply(model: M, op: Op): { model: M; inverse: Op | Op[] };
  /**
   * The edited file in its own format, patched from the original (ADR-0004). Only called when
   * there are changes; `ops` are all changes since the original, oldest first.
   */
  serialize(original: Uint8Array, model: M, ops: readonly Op[]): Uint8Array | Promise<Uint8Array>;
  /** Edits with the same key, close together in time, are undone as one step (typing in a cell). */
  groupKey?(op: Op): string | undefined;
}

export interface EditSessionOptions {
  /** Undo steps kept (default 100). Older steps can no longer be undone, but are still saved. */
  historyLimit?: number;
  /** Edits with the same group key less than this far apart are one undo step (default 500 ms). */
  groupMs?: number;
  /** Stamped on every operation. */
  author?: string;
  /** Clock, for tests. */
  now?: () => number;
}

export type ChangeSource = 'edit' | 'undo' | 'redo' | 'apply' | 'discard';

export type SessionEvent<Op extends BaseOp> =
  | { type: 'change'; source: ChangeSource; ops: Op[] }
  | { type: 'saved'; bytes: Uint8Array };

/** A snapshot for rendering; a new object after every change. */
export interface SessionState<M> {
  model: M;
  /** Increases with every change, undo and redo. */
  revision: number;
  /** There are changes that have not been saved. */
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
}

export interface EditSession<M, Op extends BaseOp> {
  readonly format: string;
  readonly original: Uint8Array;
  getState(): SessionState<M>;
  /** Apply an edit; an array is applied as one undo step. Throws (changing nothing) if refused. */
  dispatch(op: Op | Op[]): void;
  undo(): boolean;
  redo(): boolean;
  /**
   * The edited file; the original bytes when nothing has changed. `persist` (e.g. an upload) runs
   * before the state counts as saved: if it throws, the changes stay unsaved and the error is
   * passed on.
   */
  save(persist?: (bytes: Uint8Array) => void | Promise<void>): Promise<Uint8Array>;
  /** Back to the original document, dropping all changes and history. */
  discard(): void;
  /** Every change since the original, oldest first (to store as a draft or send elsewhere). */
  exportChanges(): Op[];
  /** Apply changes exported earlier, as one undo step. */
  applyChanges(ops: readonly Op[]): void;
  subscribe(listener: (event: SessionEvent<Op>) => void): () => void;
}

interface Entry<Op> {
  /** Identifies the state after this entry; a merged entry gets a new id. */
  id: number;
  ops: Op[];
  inverses: Op[];
  key?: string;
  at: number;
}

export function createEditSession<M, Op extends BaseOp>(driver: FormatDriver<M, Op>, original: Uint8Array, model: M, options: EditSessionOptions = {}): EditSession<M, Op> {
  const limit = Math.max(1, options.historyLimit ?? 100);
  const groupMs = options.groupMs ?? 500;
  const now = options.now ?? Date.now;
  const initial = model;

  let current = model;
  let revision = 0;
  let undoStack: Entry<Op>[] = [];
  let redoStack: Entry<Op>[] = [];
  /** Changes of steps dropped from the history (still part of the file). */
  let trimmed: Op[] = [];
  let nextId = 1;
  /** Id of the saved state (0: the original file). */
  let savedId = 0;
  /**
   * Id of the state with nothing left to undo: 0 for the original, or the last step dropped from
   * the history (undoing everything still leaves those changes, so it is not the original).
   */
  let baseId = 0;
  const listeners = new Set<(e: SessionEvent<Op>) => void>();

  const stateId = () => undoStack[undoStack.length - 1]?.id ?? baseId;
  let snapshot: SessionState<M> = makeState();
  function makeState(): SessionState<M> {
    return { model: current, revision, dirty: stateId() !== savedId, canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 };
  }
  const emit = (event: SessionEvent<Op>) => {
    snapshot = makeState();
    for (const l of listeners) l(event);
  };

  /** Applies ops in order; returns the new model and inverses (in undo order), or throws untouched. */
  const run = (start: M, ops: readonly Op[]) => {
    let m = start;
    const inverses: Op[] = [];
    for (const op of ops) {
      const r = driver.apply(m, op);
      m = r.model;
      inverses.unshift(...(Array.isArray(r.inverse) ? r.inverse : [r.inverse]));
    }
    return { model: m, inverses };
  };

  const push = (ops: Op[], source: ChangeSource) => {
    const at = now();
    const stamped = ops.map((op) => ({ ...op, at: op.at ?? at, ...(options.author && op.author === undefined ? { author: options.author } : {}) }));
    const { model: next, inverses } = run(current, stamped);
    current = next;
    revision++;
    redoStack = [];
    const key = stamped.length === 1 ? driver.groupKey?.(stamped[0]!) : undefined;
    const top = undoStack[undoStack.length - 1];
    if (source === 'edit' && key !== undefined && top && top.key === key && at - top.at < groupMs && top.id !== savedId) {
      top.ops.push(...stamped);
      top.inverses.unshift(...inverses);
      top.at = at;
      top.id = nextId++;
    } else {
      undoStack.push({ id: nextId++, ops: stamped, inverses, key, at });
      if (undoStack.length > limit) {
        const dropped = undoStack.shift()!;
        trimmed = trimmed.concat(dropped.ops);
        baseId = dropped.id;
      }
    }
    emit({ type: 'change', source, ops: stamped });
  };

  return {
    format: driver.format,
    original,
    getState: () => snapshot,
    dispatch(op) {
      const ops = Array.isArray(op) ? op : [op];
      if (ops.length) push(ops, 'edit');
    },
    undo() {
      const entry = undoStack.pop();
      if (!entry) return false;
      try {
        current = run(current, entry.inverses).model;
      } catch (err) {
        undoStack.push(entry);
        throw err;
      }
      redoStack.push(entry);
      revision++;
      emit({ type: 'change', source: 'undo', ops: entry.inverses });
      return true;
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return false;
      try {
        current = run(current, entry.ops).model;
      } catch (err) {
        redoStack.push(entry);
        throw err;
      }
      undoStack.push(entry);
      revision++;
      emit({ type: 'change', source: 'redo', ops: entry.ops });
      return true;
    },
    async save(persist) {
      const id = stateId();
      const ops = this.exportChanges();
      const bytes = ops.length ? await driver.serialize(original, current, ops) : original;
      await persist?.(bytes);
      savedId = id;
      emit({ type: 'saved', bytes });
      return bytes;
    },
    discard() {
      if (!undoStack.length && !redoStack.length && !trimmed.length) return;
      current = initial;
      undoStack = [];
      redoStack = [];
      trimmed = [];
      baseId = 0;
      // Back to the original: clean, unless an edited state was saved since (then the saved file
      // differs from what is shown, and no state matches it any more).
      savedId = savedId === 0 ? 0 : -1;
      revision++;
      emit({ type: 'change', source: 'discard', ops: [] });
    },
    exportChanges: () => trimmed.concat(...undoStack.map((e) => e.ops)),
    applyChanges(ops) {
      if (ops.length) push([...ops], 'apply');
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
