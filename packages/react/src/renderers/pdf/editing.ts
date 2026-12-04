/**
 * PDF editing (E1a forms, E1b annotations), loaded only when editing is on. One undo history for
 * everything: pdf.js's own (ADR-0003). Annotation editors add their commands to it, and form changes
 * are added as commands too, so undo goes back through both in the order they happened.
 *
 * The session mirrors that history (pdf.js does not expose its position): every command goes
 * through the manager's public `addCommands`, `undo` and `redo`, which are wrapped here. That gives
 * an exact unsaved state (undoing back to the saved state is clean), as in the other formats.
 * Saving writes everything with `saveDocument()` as an incremental update.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { BaseOp, EditSession, SessionEvent, SessionState } from '@anypreview/core/edit';
import { createPdfEditors, type PdfEditors } from './editors';
import { bindForms, type FieldChange, type FieldOp, type FormModel } from './forms';

export type { PdfTool } from './editors';
export { PDF_TOOLS } from './editors';

interface Command {
  cmd: () => void;
  undo: () => void;
  post?: () => void;
  mustExec?: boolean;
  type?: unknown;
  overwriteIfSameType?: boolean;
  keepUndo?: boolean;
}

/** pdf.js's history size. */
const MAX_COMMANDS = 128;

export interface PdfEditing {
  session: EditSession<FormModel, BaseOp>;
  editors: PdfEditors;
  destroy(): void;
}

/**
 * Start editing a PDF: `container` holds the pages, `scroller` scrolls them; `redraw` re-renders
 * the pages in view after form values changed underneath them.
 */
export function createPdfEditing(doc: PDFDocumentProxy, original: Uint8Array, container: HTMLElement, scroller: HTMLElement, redraw: () => void): PdfEditing {
  const editors = createPdfEditors(doc, container, scroller);
  const ui = editors.ui as unknown as { addCommands(c: Command): void; undo(): void; redo(): void };
  const addCommands = ui.addCommands.bind(ui);
  const undo = ui.undo.bind(ui);
  const redo = ui.redo.bind(ui);

  // ---- the mirror of pdf.js's history: one id per state ----
  let ids: number[] = [];
  let position = -1;
  let nextId = 1;
  let savedId = 0;
  /** State with nothing left to undo: the original (0), or the last state dropped from the history. */
  let baseId = 0;
  let revision = 0;
  let replaying = false;
  let forms: FormModel = {};
  const stateId = () => (position >= 0 ? ids[position]! : baseId);
  const listeners = new Set<(e: SessionEvent<BaseOp>) => void>();
  let snapshot: SessionState<FormModel>;
  const makeState = (): SessionState<FormModel> => ({ model: forms, revision, dirty: stateId() !== savedId, canUndo: position >= 0, canRedo: position < ids.length - 1 });
  snapshot = makeState();
  const emit = (e: SessionEvent<BaseOp>) => {
    snapshot = makeState();
    for (const l of listeners) l(e);
  };
  /** Ops of the command being added, for onChange; annotation commands are opaque. */
  let pendingOps: BaseOp[] | undefined;

  ui.addCommands = (c: Command) => {
    addCommands(c);
    if (replaying) return; // pdf.js ignores commands added while it undoes or redoes
    const ops = pendingOps ?? [{ type: 'pdf.annotation' }];
    pendingOps = undefined;
    if (c.overwriteIfSameType && position >= 0 && lastType === c.type) {
      // pdf.js replaced its last command (typing in one field or box): a new state, same step.
      ids[position] = nextId++;
    } else {
      ids = ids.slice(0, position + 1);
      ids.push(nextId++);
      if (ids.length > MAX_COMMANDS) baseId = ids.shift()!;
      position = ids.length - 1;
    }
    lastType = c.type;
    revision++;
    emit({ type: 'change', source: 'edit', ops });
  };
  let lastType: unknown;
  const step = (dir: 'undo' | 'redo') => {
    if (dir === 'undo' ? position < 0 : position >= ids.length - 1) return false;
    replaying = true;
    try {
      if (dir === 'undo') undo();
      else redo();
    } finally {
      replaying = false;
    }
    position += dir === 'undo' ? -1 : 1;
    lastType = undefined;
    revision++;
    emit({ type: 'change', source: dir, ops: [] });
    return true;
  };
  ui.undo = () => void step('undo');
  ui.redo = () => void step('redo');

  // ---- form fields: changes become commands in the same history ----
  const storage = doc.annotationStorage as unknown as { setValue(k: string, v: unknown): void; remove(k: string): void };
  const write = (changes: Array<{ id: string; value: Record<string, unknown> | null }>) => {
    const next: Record<string, Record<string, unknown>> = { ...forms };
    for (const { id, value } of changes) {
      storage.remove(id);
      if (value) storage.setValue(id, structuredClone(value));
      if (value) next[id] = value;
      else delete next[id];
    }
    forms = next;
  };
  const recordFields = (changes: FieldChange[]) => {
    const after = changes.map((c) => ({ id: c.id, value: c.after }));
    const before = changes.map((c) => ({ id: c.id, value: c.before }));
    // The storage already has the new values (the field wrote them); the model follows.
    forms = { ...forms, ...Object.fromEntries(after.map((c) => [c.id, c.value])) };
    pendingOps = after.map((c): FieldOp => ({ type: 'pdf.field', id: c.id, value: c.value }));
    ui.addCommands({
      cmd: () => {
        write(after);
        redraw();
      },
      undo: () => {
        write(before);
        redraw();
      },
      mustExec: false,
      // Typing in one field is one step (pdf.js keeps the first undo).
      type: `field:${changes.map((c) => c.id).join(',')}`,
      overwriteIfSameType: true,
      keepUndo: true,
    });
  };
  const unbindForms = bindForms(doc, container, recordFields);

  const session: EditSession<FormModel, BaseOp> = {
    format: 'pdf',
    original,
    getState: () => snapshot,
    dispatch: () => {
      throw new Error('PDF changes come from the page (form fields and annotation tools).');
    },
    undo: () => step('undo'),
    redo: () => step('redo'),
    async save(persist) {
      const id = stateId();
      const bytes = id === 0 && savedId === 0 ? original : await doc.saveDocument();
      await persist?.(bytes);
      savedId = id;
      emit({ type: 'saved', bytes });
      return bytes;
    },
    discard() {
      while (position >= 0) step('undo');
    },
    // Drafts keep form values; annotations are not part of drafts yet.
    exportChanges: () => Object.entries(forms).map(([id, value]): FieldOp => ({ type: 'pdf.field', id, value })),
    applyChanges(ops) {
      const changes = (ops as FieldOp[]).filter((o) => o.type === 'pdf.field' && o.value).map((o) => ({ id: o.id, value: o.value }));
      if (!changes.length) return;
      const before = changes.map((c) => ({ id: c.id, value: forms[c.id] ?? null }));
      pendingOps = changes.map((c): FieldOp => ({ type: 'pdf.field', id: c.id, value: c.value }));
      ui.addCommands({
        cmd: () => {
          write(changes);
          redraw();
        },
        undo: () => {
          write(before);
          redraw();
        },
        mustExec: true,
        type: 'apply',
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };

  return {
    session,
    editors,
    destroy() {
      unbindForms();
      ui.addCommands = addCommands;
      ui.undo = undo;
      ui.redo = redo;
      editors.destroy();
    },
  };
}
