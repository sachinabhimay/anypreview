/**
 * Word editing in the viewer: text inside paragraphs (E4a); splitting and joining paragraphs, and
 * bold, italic and underline (E4b). Paragraphs made of plain runs (see `parseDocx` `sources`) open in
 * an editor laid over the page at their full height, with one span per run, so each run keeps its
 * formatting. On commit the editor's content goes back into the session as the paragraph's parts,
 * and the pages reflow.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { Block, DocxDocument, Inline, Paragraph, RunStyle } from '@anypreview/core';
import type { DocxModel, DocxOp, DocxPart, DocxRun, DocxRunItem, EditSession } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../../types';
import { useEditingSession, useSessionModel } from '../useEditingSession';
import { paragraphCss, runCss } from './blocks';

export interface DocxEditing {
  session: EditSession<DocxModel, DocxOp>;
  paragraphPart: typeof import('@anypreview/core/edit').paragraphPart;
}

const openDocx = (edit: typeof import('@anypreview/core/edit'), data: Uint8Array, options: RendererEditing['sessionOptions']): DocxEditing => {
  const { model, driver } = edit.openDocxForEditing(data);
  return { session: edit.createEditSession(driver, data, model, options), paragraphPart: edit.paragraphPart };
};

/** Start editing when editing is on and the file is a DOCX (it is then read with sources). */
export const useDocxEditing = (data: Uint8Array, kind: string, editing: RendererEditing | undefined, onInfo: RendererProps['onInfo']) => useEditingSession(kind === 'docx', data, editing, onInfo, openDocx);

const NO_EDITS: DocxModel = { paragraphs: new Map(), revisions: new Map() };
export const useDocxEdits = (session: EditSession<DocxModel, DocxOp> | undefined): DocxModel['paragraphs'] => useSessionModel(session, NO_EDITS).paragraphs;
/** Tracked changes accepted or rejected in the session, by `DocxRevision.at`. */
export const useDocxDecisions = (session: EditSession<DocxModel, DocxOp> | undefined): DocxModel['revisions'] => useSessionModel(session, NO_EDITS).revisions;

// ---- the file's own paragraphs and run styles ----

/** Run styles of the document as opened, by paragraph (`source.start`) and run. */
export interface Originals {
  style(at: number, k: number): RunStyle;
}

export function originalsOf(doc: DocxDocument): Originals {
  const styles = new Map<number, Map<number, RunStyle>>();
  const marks = new Map<number, RunStyle>();
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.source) {
        const own = new Map<number, RunStyle>();
        for (const i of b.inlines) if ((i.type === 'text' || i.type === 'tab') && i.run !== undefined && !own.has(i.run)) own.set(i.run, i.style);
        styles.set(b.source.start, own);
        marks.set(b.source.start, b.markStyle);
      } else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return {
    style(at, k) {
      const own = styles.get(at);
      if (own) {
        // A run with no text of its own (or new text, k = -1) looks like the run before it, or the first one.
        for (let j = k; j >= 0; j--) if (own.has(j)) return own.get(j)!;
        const first = own.values().next();
        if (!first.done) return first.value;
      }
      return marks.get(at) ?? {};
    },
  };
}

/** A run's style with its switched formatting. */
export function runStyleOf(o: Originals, run: Pick<DocxRun, 'at' | 'k' | 'bold' | 'italic' | 'underline'>): RunStyle {
  const base = o.style(run.at, run.k);
  if (run.bold === undefined && run.italic === undefined && run.underline === undefined) return base;
  const out: RunStyle = { ...base };
  if (run.bold !== undefined) out.bold = run.bold;
  if (run.italic !== undefined) out.italic = run.italic;
  if (run.underline !== undefined) out.underline = run.underline ? 'single' : undefined;
  return out;
}

function inlinesOf(o: Originals, part: DocxPart): Inline[] {
  const out: Inline[] = [];
  for (const run of part.runs) {
    const style = runStyleOf(o, run);
    for (const item of run.items) {
      if (item.t === 'text') out.push({ type: 'text', text: item.v, style });
      else if (item.t === 'tab') out.push({ type: 'tab', style });
      else out.push({ type: 'break' });
    }
  }
  return out;
}

/** The document as edited: edited paragraphs replaced by their parts (other blocks shared). */
export function applyEdits(doc: DocxDocument, o: Originals, edits: DocxModel['paragraphs']): DocxDocument {
  if (!edits.size) return doc;
  const walk = (blocks: Block[]): Block[] => {
    let changed = false;
    const out = blocks.flatMap((b): Block[] => {
      if (b.type === 'paragraph' && b.source && edits.has(b.source.start)) {
        changed = true;
        const parts = edits.get(b.source.start)!;
        return parts.map(
          (part, j): Paragraph => ({
            ...b,
            inlines: inlinesOf(o, part),
            source: { ...b.source!, part: j },
            // Later parts are new paragraphs in the same style: no bookmarks, and no page break before.
            ...(j > 0 ? { anchors: undefined, pageBreakBefore: undefined } : {}),
            // A section break stays with the last part.
            ...(j < parts.length - 1 ? { sectionBreak: undefined } : {}),
          }),
        );
      }
      if (b.type === 'table') {
        let rowsChanged = false;
        const rows = b.rows.map((row) => {
          let cellsChanged = false;
          const cells = row.cells.map((cell) => {
            const inner = walk(cell.blocks);
            if (inner === cell.blocks) return cell;
            cellsChanged = true;
            return { ...cell, blocks: inner };
          });
          if (!cellsChanged) return row;
          rowsChanged = true;
          return { ...row, cells };
        });
        if (!rowsChanged) return [b];
        changed = true;
        return [{ ...b, rows }];
      }
      return [b];
    });
    return changed ? out : blocks;
  };
  return { ...doc, sections: doc.sections.map((s) => ({ ...s, blocks: walk(s.blocks) })) };
}

// ---- what can be edited, and what it can join ----

/** A shown paragraph: `source.start` and part, as "at:part". */
export type EditKey = string;
export const editKey = (at: number, part = 0): EditKey => `${at}:${part}`;

export interface EditableEntry {
  key: EditKey;
  at: number;
  part: number;
  paragraph: Paragraph;
  /** The editable paragraph just before / after it in the same list of blocks (what it can join). */
  prev?: EditKey;
  next?: EditKey;
}

/** Every editable paragraph (or part) shown, in order, with what it can join. */
export function editableEntries(doc: DocxDocument): Map<EditKey, EditableEntry> {
  const out = new Map<EditKey, EditableEntry>();
  const walk = (blocks: Block[]) => {
    let prev: EditableEntry | undefined;
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.source) {
        const part = b.source.part ?? 0;
        const entry: EditableEntry = { key: editKey(b.source.start, part), at: b.source.start, part, paragraph: b };
        // Never across a section break: neither out of one, nor joining away the paragraph that holds one.
        const blocked = prev && (prev.paragraph.sectionBreak || (b.sectionBreak && prev.at !== entry.at));
        if (prev && !blocked) {
          entry.prev = prev.key;
          prev.next = entry.key;
        }
        out.set(entry.key, entry);
        prev = entry;
        continue;
      }
      prev = undefined;
      if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return out;
}

/** Caret length of runs (what `placeCaret` counts: text, and a tab as one). */
export const caretLength = (runs: ReadonlyArray<DocxRun>) => runs.reduce((n, r) => n + r.items.reduce((m, i) => m + (i.t === 'text' ? i.v.length : i.t === 'tab' ? 1 : 0), 0), 0);

// ---- reading the editor back ----

/**
 * Bold, italic and underline of text as the reader sees it: from the computed style of the element
 * holding it (underline from any element up to the editor, as text decorations are drawn by the
 * element that sets them). Whatever markup the browser's B/I/U commands used, this is what shows.
 */
function shownFormat(el: Element | null, root: Node): { bold: boolean; italic: boolean; underline: boolean } | undefined {
  if (!el?.isConnected) return undefined;
  const cs = getComputedStyle(el);
  let underline = false;
  for (let e: Element | null = el; e && !underline; e = e === root ? null : e.parentElement) underline = getComputedStyle(e).textDecorationLine.includes('underline');
  return { bold: Number.parseInt(cs.fontWeight, 10) >= 600, italic: cs.fontStyle !== 'normal', underline };
}

/**
 * The editor's content back as runs. Text belongs to the run span it is in, or the one before it
 * (text typed just after a run continues it); its bold, italic and underline are compared with the
 * run's own, and a difference is recorded on the run. Detached content (a cloned range) reads as
 * plain runs, which is enough for counting.
 */
function readRuns(root: Node, o: Originals, first: { at: number; k: number }): DocxRun[] {
  const runs: DocxRun[] = [];
  let current = first;
  const push = (item: DocxRunItem, el: Element | null) => {
    const base = o.style(current.at, current.k);
    const run: DocxRun = { at: current.at, k: current.k, items: [] };
    const shown = shownFormat(el, root);
    if (shown) {
      if (shown.bold !== !!base.bold) run.bold = shown.bold;
      if (shown.italic !== !!base.italic) run.italic = shown.italic;
      if (shown.underline !== !!base.underline) run.underline = shown.underline;
    }
    const last = runs[runs.length - 1];
    const target = last && last.at === run.at && last.k === run.k && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline ? last : (runs.push(run), run);
    const prevItem = target.items[target.items.length - 1];
    if (item.t === 'text' && prevItem?.t === 'text') prevItem.v += item.v;
    else target.items.push(item);
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const v = (node.textContent ?? '').replace(/\u200b/g, '');
      if (v) push({ t: 'text', v }, node.parentElement);
      return;
    }
    if (!(node instanceof HTMLElement)) return node.childNodes.forEach(visit);
    if (node.dataset.marker !== undefined) return; // the list marker is not text
    // Entering a run span: what follows belongs to that run.
    if (node.dataset.run !== undefined) current = { at: Number(node.dataset.at), k: Number(node.dataset.run) };
    if (node.dataset.tab !== undefined) return push({ t: 'tab' }, node.parentElement);
    // Line breaks that are content are marked; the browser's own (and our end-of-line filler) are not.
    if (node.tagName === 'BR') return node.dataset.br !== undefined ? push({ t: 'br' }, node.parentElement) : undefined;
    node.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return runs;
}

/** Replace the editor's content (not the list marker) with runs, drawn as the editor first drew them. */
function drawRuns(el: HTMLElement, runs: ReadonlyArray<DocxRun>, o: Originals) {
  const doc = el.ownerDocument;
  // Backwards, as removing changes the live list.
  for (let i = el.childNodes.length - 1; i >= 0; i--) {
    const child = el.childNodes[i]!;
    if (!(child instanceof HTMLElement && child.dataset.marker !== undefined)) child.remove();
  }
  for (const run of runs) {
    const span = doc.createElement('span');
    span.dataset.at = String(run.at);
    span.dataset.run = String(run.k);
    Object.assign(span.style, runCss(runStyleOf(o, run)));
    for (const item of run.items) {
      if (item.t === 'text') span.append(item.v);
      else if (item.t === 'br') {
        const br = doc.createElement('br');
        br.dataset.br = '';
        span.append(br);
      } else {
        const tab = doc.createElement('span');
        tab.dataset.tab = '';
        tab.contentEditable = 'false';
        tab.className = 'dp-docx__tab dp-docx__edit-tab';
        tab.textContent = '\t';
        span.append(tab);
      }
    }
    el.append(span);
  }
  // A line break at the very end needs a filler after it to show its empty line.
  if (runs.at(-1)?.items.at(-1)?.t === 'br') el.append(doc.createElement('br'));
}

/** Select from item `start` to item `end` (characters, tabs and line breaks), as `splitRuns` counts. */
function selectItems(el: HTMLElement, start: number, end: number) {
  const doc = el.ownerDocument;
  const point = (n: number): [Node, number] => {
    let left = n;
    const walk = (node: Node): [Node, number] | undefined => {
      for (const child of node.childNodes) {
        if (child instanceof HTMLElement && child.dataset.marker !== undefined) continue;
        if (child.nodeType === Node.TEXT_NODE) {
          const len = child.textContent!.length;
          if (left <= len) return [child, left];
          left -= len;
        } else if (child instanceof HTMLElement && (child.dataset.tab !== undefined || child.dataset.br !== undefined)) {
          if (left === 0) return [node, [...node.childNodes].indexOf(child)];
          left -= 1;
        } else {
          const found = walk(child);
          if (found) return found;
        }
      }
      return undefined;
    };
    return walk(el) ?? [el, el.childNodes.length];
  };
  const r = doc.createRange();
  r.setStart(...point(start));
  r.setEnd(...point(end));
  const sel = doc.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(r);
}

/** Length of runs counting each character, tab and line break as one. */
const itemsLength = (runs: ReadonlyArray<DocxRun>) => runs.reduce((n, r) => n + r.items.reduce((m, i) => m + (i.t === 'text' ? i.v.length : 1), 0), 0);

/** Runs cut in two after `n` characters, tabs and line breaks. */
export function splitRuns(runs: ReadonlyArray<DocxRun>, n: number): [DocxRun[], DocxRun[]] {
  const left: DocxRun[] = [];
  const right: DocxRun[] = [];
  let rest = n;
  for (const run of runs) {
    const l: DocxRunItem[] = [];
    const r: DocxRunItem[] = [];
    for (const item of run.items) {
      const len = item.t === 'text' ? item.v.length : 1;
      if (rest >= len) l.push(item);
      else if (rest <= 0) r.push(item);
      else if (item.t === 'text') {
        l.push({ t: 'text', v: item.v.slice(0, rest) });
        r.push({ t: 'text', v: item.v.slice(rest) });
      }
      rest -= len;
    }
    if (l.length) left.push({ ...run, items: l });
    if (r.length) right.push({ ...run, items: r });
  }
  return [left, right];
}

// ---- caret helpers ----

/** Character offset of a point in a rendered paragraph (for placing the caret where the reader clicked). */
export function offsetAt(p: HTMLElement, x: number, y: number): number | undefined {
  const doc = p.ownerDocument as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const pos =
    doc.caretPositionFromPoint?.(x, y) ??
    (() => {
      const r = doc.caretRangeFromPoint?.(x, y);
      return r ? { offsetNode: r.startContainer, offset: r.startOffset } : null;
    })();
  if (!pos || !p.contains(pos.offsetNode)) return undefined;
  let n = 0;
  const walker = doc.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if ((t.parentElement as HTMLElement | null)?.closest('.dp-docx__marker')) continue;
    if (t === pos.offsetNode) return n + pos.offset;
    n += (t.textContent ?? '').length;
  }
  return n;
}

const inMarker = (t: Node) => !!t.parentElement?.closest('[data-marker]');

function placeCaret(root: HTMLElement, offset: number | undefined) {
  const sel = root.ownerDocument.getSelection();
  if (!sel) return;
  const range = root.ownerDocument.createRange();
  let left = offset ?? Infinity;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Node | undefined;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (inMarker(t)) continue;
    const len = (t.textContent ?? '').length;
    last = t;
    if (left <= len && !t.parentElement?.closest('[data-tab]')) {
      range.setStart(t, left);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    if (left <= len) {
      // At a tab: before or after it.
      const tab = t.parentElement!.closest('[data-tab]')!;
      if (left === 0) range.setStartBefore(tab);
      else range.setStartAfter(tab);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    left -= len;
  }
  if (last && !last.parentElement?.closest('[data-tab]')) range.setStart(last, (last.textContent ?? '').length);
  else if (last) range.setStartAfter(last.parentElement!.closest('[data-tab]')!);
  else range.selectNodeContents(root.querySelector('[data-run]') ?? root); // no text yet: inside the first run
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Content (text, tab or marked line break) in a cloned range, without the list marker. */
function hasContent(frag: DocumentFragment): boolean {
  frag.querySelectorAll('[data-marker]').forEach((m) => m.remove());
  return !!frag.textContent?.replace(/​/g, '') || !!frag.querySelector('br[data-br],[data-tab]');
}

/** Whether there is content after `node` inside `root`. */
function textAfter(root: HTMLElement, node: Node): boolean {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setStartAfter(node);
  return hasContent(range.cloneContents());
}

/** Whether there is content before (or after) a collapsed caret. */
function contentBeside(root: HTMLElement, side: 'before' | 'after'): boolean {
  const sel = root.ownerDocument.getSelection();
  if (!sel?.rangeCount) return true;
  const r = sel.getRangeAt(0);
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  if (side === 'before') range.setEnd(r.startContainer, r.startOffset);
  else range.setStart(r.endContainer, r.endOffset);
  return hasContent(range.cloneContents());
}

/** Insert a node at the caret and put the caret after it. */
function insertAtCaret(root: HTMLElement, node: Node) {
  const sel = root.ownerDocument.getSelection();
  if (!sel?.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return;
  // A fragment empties itself when inserted: the caret goes after its last node.
  const after = node instanceof DocumentFragment ? node.lastChild : node;
  range.deleteContents();
  range.insertNode(node);
  if (after) range.setStartAfter(after);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

// ---- the editor ----

/** How the editor was left: done, split at the caret, or joined with the paragraph before / after. */
export type CommitAction = { kind: 'done' } | { kind: 'split'; left: DocxRun[]; right: DocxRun[] } | { kind: 'joinPrev' } | { kind: 'joinNext' };

export interface ParagraphEditorLabels {
  editor: string;
  formatting: string;
  bold: string;
  italic: string;
  underline: string;
}

export interface ParagraphEditorProps {
  paragraph: Paragraph;
  /** `source.start` of the paragraph (new text with no run of its own goes there). */
  at: number;
  runs: DocxRun[];
  originals: Originals;
  /** Where to draw the editor, in the pages' own (unscaled) pixels. */
  box: { top: number; left: number; width: number };
  caret?: number;
  canJoinPrev: boolean;
  canJoinNext: boolean;
  labels: ParagraphEditorLabels;
  onCommit: (runs: DocxRun[], action: CommitAction) => void;
  /** Set to a function that commits what was typed (when the editor is closed from outside). */
  flushRef?: React.RefObject<(() => void) | undefined>;
}

type FormatCommand = 'bold' | 'italic' | 'underline';

/** The editor laid over a paragraph: the paragraph's own look, one span per run, and a B/I/U bar. */
export function ParagraphEditor({ paragraph, at, runs, originals, box, caret, canJoinPrev, canJoinNext, labels, onCommit, flushRef }: ParagraphEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const first = runs[0] ? { at: runs[0].at, k: runs[0].k } : { at, k: -1 };
  // The content is built once; after that the browser owns it until commit.
  const [initial] = useState<DocxRun[]>(() => (runs.length ? runs : [{ at, k: -1, items: [] }]));
  const [active, setActive] = useState<Record<FormatCommand, boolean>>({ bold: false, italic: false, underline: false });

  const read = (root: Node) => readRuns(root, originals, first);
  const commit = (action: CommitAction) => {
    if (done.current || !ref.current) return;
    done.current = true;
    onCommit(read(ref.current), action);
  };
  if (flushRef) flushRef.current = () => commit({ kind: 'done' });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    placeCaret(el, caret);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Show whether the text at the caret is bold, italic or underlined.
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    if (!doc) return;
    const update = () => {
      const el = ref.current;
      const sel = doc.getSelection();
      if (!el || !sel?.rangeCount || !el.contains(sel.anchorNode)) return;
      setActive({ bold: doc.queryCommandState('bold'), italic: doc.queryCommandState('italic'), underline: doc.queryCommandState('underline') });
    };
    update();
    doc.addEventListener('selectionchange', update);
    return () => doc.removeEventListener('selectionchange', update);
  }, []);

  const format = (cmd: FormatCommand) => {
    const el = ref.current;
    if (!el) return;
    const doc = el.ownerDocument;
    el.focus({ preventScroll: true });
    const sel = doc.getSelection();
    const range = sel?.rangeCount ? sel.getRangeAt(0) : undefined;
    if (!range || range.collapsed || !el.contains(range.commonAncestorContainer)) {
      // No selection: the browser's command sets the formatting for what is typed next.
      doc.execCommand('styleWithCSS', false, 'true');
      doc.execCommand(cmd, false);
      setActive((a) => ({ ...a, [cmd]: doc.queryCommandState(cmd) }));
      return;
    }
    // A selection: switched on the runs themselves and the content drawn again, so it works the same
    // in every browser (they cannot all switch off formatting that comes from an enclosing element).
    const offsetOf = (node: Node, offset: number) => {
      const r = doc.createRange();
      r.selectNodeContents(el);
      r.setEnd(node, offset);
      return itemsLength(read(r.cloneContents()));
    };
    const start = offsetOf(range.startContainer, range.startOffset);
    const end = offsetOf(range.endContainer, range.endOffset);
    const [before, rest] = splitRuns(read(el), start);
    const [middle, after] = splitRuns(rest, end - start);
    const on = !middle.every((run) => run[cmd] ?? !!originals.style(run.at, run.k)[cmd]);
    for (const run of middle) {
      if (on === !!originals.style(run.at, run.k)[cmd]) delete run[cmd];
      else run[cmd] = on;
    }
    drawRuns(el, [...before, ...middle, ...after], originals);
    selectItems(el, start, end);
    setActive((a) => ({ ...a, [cmd]: on }));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = ref.current!;
    const doc = el.ownerDocument;
    const mod = e.ctrlKey || e.metaKey;
    const sel = doc.getSelection();
    const key = e.key.toLowerCase();
    if (mod && !e.altKey && !e.shiftKey && (key === 'b' || key === 'i' || key === 'u')) {
      e.preventDefault();
      format(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
      return;
    }
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      const br = doc.createElement('br');
      br.dataset.br = '';
      insertAtCaret(el, br);
      // At the very end a line break needs a filler after it, or the caret cannot sit on the new line.
      if (!textAfter(el, br)) {
        const filler = doc.createElement('br');
        br.after(filler);
        const r = doc.createRange();
        r.setStartBefore(filler);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
      }
      return;
    }
    if (e.key === 'Enter' && !mod) {
      // Split at the caret: the text before stays, the text after becomes a new paragraph.
      e.preventDefault();
      if (!sel?.rangeCount || done.current) return;
      // Selected text goes, as in Word; then the runs are cut where the caret is.
      const r = sel.getRangeAt(0);
      if (!r.collapsed) r.deleteContents();
      const before = doc.createRange();
      before.selectNodeContents(el);
      before.setEnd(r.startContainer, r.startOffset);
      const all = read(el);
      const [left, right] = splitRuns(all, itemsLength(read(before.cloneContents())));
      // An empty new paragraph keeps the formatting at the caret.
      const tail = left[left.length - 1] ?? right[0] ?? { at: first.at, k: first.k, items: [] };
      done.current = true;
      onCommit(left, { kind: 'split', left, right: right.length ? right : [{ ...tail, items: [] }] });
      return;
    }
    if (e.key === 'Backspace' && sel?.isCollapsed && canJoinPrev && !contentBeside(el, 'before')) {
      e.preventDefault();
      commit({ kind: 'joinPrev' });
      return;
    }
    if (e.key === 'Delete' && sel?.isCollapsed && canJoinNext && !contentBeside(el, 'after')) {
      e.preventDefault();
      commit({ kind: 'joinNext' });
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      commit({ kind: 'done' });
      return;
    }
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      const tab = doc.createElement('span');
      tab.dataset.tab = '';
      tab.contentEditable = 'false';
      tab.className = 'dp-docx__tab dp-docx__edit-tab';
      tab.textContent = '\t';
      insertAtCaret(el, tab);
      return;
    }
    // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
    if (mod && key === 's') commit({ kind: 'done' });
  };

  const barButton = (cmd: FormatCommand, label: string, text: string, css: CSSProperties) => (
    <button
      type="button"
      className="dp-btn dp-docx__format"
      aria-label={label}
      aria-pressed={active[cmd]}
      title={label}
      // Pressing a button must not take the selection out of the editor.
      onMouseDown={(e) => {
        e.preventDefault();
        format(cmd);
      }}
      onClick={(e) => {
        // Keyboard activation (mouse presses were handled on mousedown).
        if (e.detail === 0) format(cmd);
      }}
    >
      <span aria-hidden style={css}>
        {text}
      </span>
    </button>
  );

  return (
    <>
      <div className="dp-docx__formatbar" role="toolbar" aria-label={labels.formatting} style={{ top: box.top, left: box.left }}>
        {barButton('bold', labels.bold, 'B', { fontWeight: 700 })}
        {barButton('italic', labels.italic, 'I', { fontStyle: 'italic', fontFamily: 'Georgia, serif' })}
        {barButton('underline', labels.underline, 'U', { textDecoration: 'underline' })}
      </div>
      <div
        ref={ref}
        className="dp-docx__p dp-docx__editor"
        role="textbox"
        aria-multiline="true"
        aria-label={labels.editor}
        tabIndex={0}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        // Placed at the paragraph's own box, which already excludes its indents.
        style={{ ...paragraphCss(paragraph), margin: 0, position: 'absolute', top: box.top, left: box.left, width: box.width }}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          // Moving to the formatting bar is not leaving the editor.
          if ((e.relatedTarget as Element | null)?.closest?.('.dp-docx__formatbar')) return;
          commit({ kind: 'done' });
        }}
        onPaste={(e) => {
          // Plain text only: the run keeps its formatting.
          e.preventDefault();
          const doc = e.currentTarget.ownerDocument;
          const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
          const frag = doc.createDocumentFragment();
          text.split('\n').forEach((line, i) => {
            if (i) {
              const br = doc.createElement('br');
              br.dataset.br = '';
              frag.append(br);
            }
            if (line) frag.append(line);
          });
          insertAtCaret(e.currentTarget, frag);
        }}
      >
        {paragraph.marker && (
          <span data-marker="" contentEditable={false} className="dp-docx__marker" style={{ ...runCss(paragraph.marker.style), paddingRight: paragraph.marker.suffix === 'tab' ? 4 : undefined }}>
            {paragraph.marker.text}
            {paragraph.marker.suffix === 'space' ? ' ' : paragraph.marker.suffix === 'tab' ? '\t' : null}
          </span>
        )}
        {initial.map((run, i) => (
          <span key={i} data-at={run.at} data-run={run.k} style={runCss(runStyleOf(originals, run))}>
            {run.items.map((item, j) =>
              item.t === 'text' ? (
                item.v
              ) : item.t === 'tab' ? (
                <span key={j} data-tab="" contentEditable={false} className="dp-docx__tab dp-docx__edit-tab">
                  {'\t'}
                </span>
              ) : (
                <br key={j} data-br="" />
              ),
            )}
          </span>
        ))}
      </div>
    </>
  );
}
