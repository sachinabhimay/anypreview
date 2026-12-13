/**
 * Editing paragraphs in place (E4): a paragraph opens in an editor over the page; splitting and
 * joining open the next one once the pages have reflowed.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import type { DocxDocument } from '@anypreview/core';
import type { DocxOp, DocxPart, DocxRun } from '@anypreview/core/edit';
import { caretLength, editableEntries, editKey, type DocxEditing, type EditableEntry, type EditKey, type Originals, type useDocxEdits } from './editing';
import { offsetAt } from './editor-dom';
import type { CommitAction } from './ParagraphEditor';

export interface DocxEditProps {
  dx: DocxEditing;
  edits: ReturnType<typeof useDocxEdits>;
  originals: Originals;
  writable: boolean;
}

/** The paragraph being edited: which, its content, where to draw the editor, where the caret goes. */
interface OpenParagraph {
  key: EditKey;
  runs: DocxRun[];
  box: { top: number; left: number; width: number };
  caret?: number;
}

interface Change {
  ops: DocxOp[];
  /** The paragraph to open next, with its caret. */
  next: { key: EditKey; caret: number };
}

const setParts = (at: number, parts: DocxPart[]): DocxOp => ({ type: 'docx.setParagraph', at, parts });

/** Split a paragraph at the caret: its second half becomes the part after it. */
function split(entry: EditableEntry, parts: DocxPart[], left: DocxRun[], right: DocxRun[]): Change {
  parts.splice(entry.part, 1, { runs: left }, { runs: right });
  return { ops: [setParts(entry.at, parts)], next: { key: editKey(entry.at, entry.part + 1), caret: 0 } };
}

/**
 * Join two neighbours: the earlier one keeps its place and the later one's runs move to its end.
 * `runsOf` gives a paragraph's runs when they are not the ones in its parts (the open editor's).
 */
export function join(first: EditableEntry, second: EditableEntry, partsOf: (at: number) => DocxPart[], runsOf: (e: EditableEntry) => DocxRun[] | undefined): Change {
  const firstParts = partsOf(first.at);
  // Parts of one paragraph (the second is the part right after the first) share one list.
  const secondParts = first.at === second.at ? firstParts : partsOf(second.at);
  const firstRuns = runsOf(first) ?? firstParts[first.part]!.runs;
  const secondRuns = runsOf(second) ?? secondParts[second.part]!.runs;
  firstParts[first.part] = { runs: [...firstRuns, ...secondRuns] };
  secondParts.splice(second.part, 1);
  const ops = first.at === second.at ? [setParts(first.at, firstParts)] : [setParts(first.at, firstParts), setParts(second.at, secondParts)];
  return { ops, next: { key: first.key, caret: caretLength(firstRuns) } };
}

interface Options {
  doc: DocxDocument;
  edit: DocxEditProps | undefined;
  pagesRef: RefObject<HTMLDivElement | null>;
  /** Changes when the pages were laid out or drawn anew. */
  pages: unknown;
  near: unknown;
  hasLayout: boolean;
  /** A new layout is on its way. */
  reflowing: boolean;
  scale: number;
  focusDocument: () => void;
}

export function useParagraphEditing({ doc, edit, pagesRef, pages, near, hasLayout, reflowing, scale, focusDocument }: Options) {
  const writable = !!edit?.writable;
  const editable = useMemo(() => (edit ? editableEntries(doc) : new Map<EditKey, EditableEntry>()), [doc, edit]);
  const [open, setOpen] = useState<OpenParagraph>();
  const [pendingOpen, setPendingOpen] = useState<{ key: EditKey; caret?: number }>();
  /** The parts of a paragraph as edited (or as in the file), as a copy that can be changed. */
  const partsOf = useCallback(
    (at: number): DocxPart[] => {
      const edited = edit?.edits.get(at);
      if (edited) return edited.map((p) => ({ runs: p.runs.map((r) => ({ ...r, items: [...r.items] })) }));
      const entry = editable.get(editKey(at, 0));
      return entry && edit ? [edit.dx.paragraphPart(entry.paragraph)] : [];
    },
    [edit, editable],
  );
  const openParagraph = useCallback(
    (key: EditKey, caret?: number) => {
      const root = pagesRef.current;
      const entry = editable.get(key);
      const el = root?.querySelector<HTMLElement>(`.dp-docx__page [data-source="${key}"]`);
      if (!edit || !root || !entry || !el) return;
      const base = root.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const runs = partsOf(entry.at)[entry.part]?.runs ?? [];
      setOpen({ key, runs, caret, box: { top: (r.top - base.top) / scale, left: (r.left - base.left) / scale, width: r.width / scale } });
    },
    [edit, editable, partsOf, scale, pagesRef],
  );
  // After a split or join: the paragraph opens again once the pages have reflowed.
  useLayoutEffect(() => {
    if (pendingOpen === undefined || reflowing) return;
    setPendingOpen(undefined);
    openParagraph(pendingOpen.key, pendingOpen.caret);
  }, [pendingOpen, reflowing, openParagraph]);
  // Leaving Editing mode keeps what was typed in the open paragraph.
  const flushEditor = useRef<() => void>(undefined);
  useEffect(() => {
    if (writable) return;
    flushEditor.current?.();
    setOpen(undefined);
  }, [writable]);
  useParagraphTabOrder({ pagesRef, writable, pages, near, hasLayout });

  const commit = (runs: DocxRun[], action: CommitAction) => {
    const cur = open;
    setOpen(undefined);
    const entry = cur && editable.get(cur.key);
    if (!cur || !edit || !entry) return;
    const { session } = edit.dx;
    const apply = ({ ops, next }: Change) => {
      session.dispatch(ops);
      setPendingOpen(next);
    };
    if (action.kind === 'split') return apply(split(entry, partsOf(entry.at), action.left, action.right));
    const neighbour = action.kind === 'joinPrev' ? entry.prev : action.kind === 'joinNext' ? entry.next : undefined;
    const other = neighbour !== undefined ? editable.get(neighbour) : undefined;
    if (other) {
      const [first, second] = action.kind === 'joinPrev' ? [other, entry] : [entry, other];
      return apply(join(first, second, partsOf, (e) => (e === entry ? runs : undefined)));
    }
    if (JSON.stringify(runs) !== JSON.stringify(cur.runs)) {
      const parts = partsOf(entry.at);
      parts[entry.part] = { runs };
      session.dispatch(setParts(entry.at, parts));
    }
    focusDocument();
  };

  const entry = open && editable.get(open.key);
  return {
    writable,
    /** The open editor's paragraph and place, for ParagraphEditor. */
    editor: open && entry && edit ? { open, entry, originals: edit.originals, flushRef: flushEditor, commit } : undefined,
    onClick: (e: ReactMouseEvent<HTMLDivElement>) => {
      if (!writable || open) return;
      const p = (e.target as Element).closest<HTMLElement>('.dp-docx__page [data-source]');
      if (p?.dataset.source) openParagraph(p.dataset.source, offsetAt(p, e.clientX, e.clientY));
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!writable || open || (e.key !== 'Enter' && e.key !== 'F2')) return;
      const p = e.target as HTMLElement;
      if (!p.matches('.dp-docx__page [data-source]') || !p.dataset.source) return;
      e.preventDefault();
      openParagraph(p.dataset.source);
    },
  };
}

/**
 * Keyboard: in Editing mode, editable paragraphs are in the tab order; Enter or F2 opens one. A new
 * layout (web fonts loaded, an edit) only adds paragraphs to the tab order: taking the attribute
 * off and on again would drop the focus of a paragraph the reader is on. If the layout replaced the
 * focused paragraph's element, the focus moves to its replacement.
 */
function useParagraphTabOrder({ pagesRef, writable, pages, near, hasLayout }: Pick<Options, 'pagesRef' | 'pages' | 'near' | 'hasLayout'> & { writable: boolean }): void {
  const focused = useRef<{ el: HTMLElement; key: string }>(undefined);
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || !writable || !pages) return;
    for (const p of root.querySelectorAll<HTMLElement>('.dp-docx__page [data-source]')) p.tabIndex = 0;
    const was = focused.current;
    if (was && !was.el.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      root.querySelector<HTMLElement>(`.dp-docx__page [data-source="${CSS.escape(was.key)}"]`)?.focus({ preventScroll: true });
    }
    // `near`: long documents draw pages as they scroll into view, and those join the tab order too.
  }, [pagesRef, writable, pages, near]);
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !writable) return;
    const onFocusIn = (e: FocusEvent) => {
      const p = e.target as HTMLElement;
      focused.current = p.matches('.dp-docx__page [data-source]') && p.dataset.source ? { el: p, key: p.dataset.source } : undefined;
    };
    root.addEventListener('focusin', onFocusIn);
    return () => {
      root.removeEventListener('focusin', onFocusIn);
      focused.current = undefined;
      for (const p of root.querySelectorAll<HTMLElement>('.dp-docx__page [data-source][tabindex]')) p.removeAttribute('tabindex');
    };
  }, [pagesRef, writable, hasLayout]);
}
