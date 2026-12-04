/**
 * PDF form fields as edits (E1a). pdf.js keeps form values in the document's `annotationStorage`;
 * a field writes its value there from its input, change or blur handler. This module reports those
 * writes, with exactly what was stored before and after, so the editing session can add them to the
 * undo history without knowing each field type's value format. Writes outside a reader's input
 * (fields initialising while they render) are not edits and are ignored.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { BaseOp } from '@anypreview/core/edit';

type Stored = Record<string, unknown>;
/** Fields the reader changed: their stored value, by annotation id. Absent means "as in the file". */
export type FormModel = Readonly<Record<string, Stored>>;
export type FieldOp = BaseOp & { type: 'pdf.field'; id: string; value: Stored | null };
export interface FieldChange {
  id: string;
  before: Stored | null;
  after: Stored;
}

interface Storage {
  setValue(key: string, value: Stored): void;
  getRawValue(key: string): unknown;
}

const clone = (v: unknown): Stored | null => (v && typeof v === 'object' && v.constructor === Object ? (structuredClone(v) as Stored) : null);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Report the reader's changes to form fields inside `root`. Several fields changed by one input
 * (a radio group) come as one report. Returns a function that stops reporting.
 */
export function bindForms(doc: PDFDocumentProxy, root: HTMLElement, onChange: (changes: FieldChange[]) => void): () => void {
  const storage = doc.annotationStorage as unknown as Storage;
  const own = Object.prototype.hasOwnProperty.call(storage, 'setValue');
  const setValue = storage.setValue;
  let pending: FieldChange[] = [];

  // A reader's input: from the capture phase on the container until the event bubbles back up to
  // it, which spans the field's own handler. Browsers run microtasks between listeners of a user
  // event, so a microtask cannot mark that span; events that do not bubble (blur) are closed by a
  // timer instead.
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
    if (!userInput) return;
    const after = clone(storage.getRawValue(key));
    if (!after || same(before, after)) return;
    if (!pending.length) {
      queueMicrotask(() => {
        const changes = pending;
        pending = [];
        onChange(changes);
      });
    }
    pending.push({ id: key, before, after });
  };

  return () => {
    if (own) storage.setValue = setValue;
    else delete (storage as Partial<Storage>).setValue;
    clearTimeout(timer);
    for (const name of events) {
      root.removeEventListener(name, onCapture, true);
      root.removeEventListener(name, onBubble);
    }
  };
}
