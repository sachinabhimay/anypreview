/**
 * PDF form filling as an edit session (E1a, ADR-0003). pdf.js keeps form values in the document's
 * `annotationStorage` and writes them into the file with `saveDocument()` (an incremental update:
 * the original bytes stay as they are, the changes are appended). This module is the only place
 * that reaches into that storage:
 *
 * - Values the reader changes (pdf.js calls `setValue` from the field's input, change or blur
 *   handler) become `pdf.field` operations holding exactly what pdf.js stored before and after,
 *   so undo restores it without knowing each field type's value format.
 * - Undo, redo, discard and applied changes write the model back into the storage, and the pages
 *   in view redraw their fields from it.
 * - `setValue` calls outside a reader's input (fields initialising while they render) are not
 *   edits and are ignored.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { BaseOp, EditSession, FormatDriver } from '@anypreview/core/edit';

type Stored = Record<string, unknown>;
/** Fields the reader changed: their stored value, by annotation id. Absent means "as in the file". */
export type FormModel = Readonly<Record<string, Stored>>;
export type FieldOp = BaseOp & { type: 'pdf.field'; id: string; value: Stored | null };

interface Storage {
  setValue(key: string, value: Stored): void;
  getRawValue(key: string): unknown;
  remove(key: string): void;
}

const clone = (v: unknown): Stored | null => (v && typeof v === 'object' && v.constructor === Object ? (structuredClone(v) as Stored) : null);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function formDriver(doc: PDFDocumentProxy): FormatDriver<FormModel, FieldOp> {
  return {
    format: 'pdf',
    apply(model, op) {
      const next: Record<string, Stored> = { ...model };
      const previous = model[op.id] ?? null;
      if (op.value === null) delete next[op.id];
      else next[op.id] = op.value;
      return { model: next, inverse: { type: 'pdf.field', id: op.id, value: previous } };
    },
    // pdf.js writes the stored values as an incremental update to the original file.
    serialize: () => doc.saveDocument(),
    groupKey: (op) => `field:${op.id}`,
  };
}

/** Whether the PDF has fillable form fields (AcroForm; XFA-only forms are not supported). */
export async function hasFormFields(doc: PDFDocumentProxy): Promise<boolean> {
  const fields = (await doc.getFieldObjects()) as Map<string, unknown[]> | Record<string, unknown[]> | null;
  if (!fields) return false;
  const lists = fields instanceof Map ? [...fields.values()] : Object.values(fields);
  return lists.some((list) => list.some((f) => !!(f as { type?: string }).type));
}

/**
 * Connect an edit session to the document's form storage. `root` is the element holding the
 * pages (user input inside it is what counts as an edit); `redraw` re-renders the fields of the
 * pages in view after the storage changed underneath them.
 */
export function bindForms(doc: PDFDocumentProxy, session: EditSession<FormModel, FieldOp>, root: HTMLElement, redraw: () => void): () => void {
  const storage = doc.annotationStorage as unknown as Storage;
  const setValue = storage.setValue;
  let applying = false;
  let pending: FieldOp[] = [];

  // A reader's input: from the capture phase on the page container until the event bubbles back
  // up to it, which spans the field's own handler. Browsers run microtasks between listeners of a
  // user event, so a microtask cannot mark that span; events that do not bubble (blur) are closed
  // by a timer instead.
  let userInput = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onCapture = (e: Event) => {
    if (!(e.target as Element | null)?.closest?.('.annotationLayer')) return;
    userInput = true;
    clearTimeout(timer);
    timer = setTimeout(() => (userInput = false));
  };
  const onBubble = () => {
    userInput = false;
  };
  const events = ['input', 'change', 'blur'] as const;
  for (const name of events) {
    root.addEventListener(name, onCapture, true);
    root.addEventListener(name, onBubble);
  }

  storage.setValue = function (key: string, value: Stored) {
    const before = clone(storage.getRawValue(key));
    setValue.call(storage, key, value);
    if (applying || !userInput) return;
    const after = clone(storage.getRawValue(key));
    if (!after || same(before, after)) return;
    // Several fields can change at once (a radio group): one undo step.
    if (!pending.length) {
      queueMicrotask(() => {
        const ops = pending;
        pending = [];
        session.dispatch(ops.length === 1 ? ops[0]! : ops);
      });
    }
    pending.push({ type: 'pdf.field', id: key, value: after });
  };

  // Undo, redo, discard, applied changes: the storage follows the model, then fields redraw.
  const off = session.subscribe((e) => {
    if (e.type !== 'change' || e.source === 'edit') return;
    const model = session.getState().model;
    const ids = e.source === 'discard' ? Object.keys(lastModel) : e.ops.map((op) => (op as FieldOp).id);
    applying = true;
    try {
      for (const id of new Set(ids)) {
        storage.remove(id);
        const value = model[id];
        if (value) setValue.call(storage, id, structuredClone(value));
      }
    } finally {
      applying = false;
    }
    redraw();
  });
  // Discard needs to know which fields had values before it.
  let lastModel = session.getState().model;
  const track = session.subscribe(() => {
    lastModel = session.getState().model;
  });

  return () => {
    off();
    track();
    storage.setValue = setValue;
    clearTimeout(timer);
    for (const name of events) {
      root.removeEventListener(name, onCapture, true);
      root.removeEventListener(name, onBubble);
    }
  };
}
