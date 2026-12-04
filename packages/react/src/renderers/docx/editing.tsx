/**
 * Word editing in the viewer: text inside paragraphs (E4a); splitting and joining paragraphs, and
 * bold, italic and underline (E4b). Paragraphs made of plain runs (see `parseDocx` `sources`) open in
 * an editor laid over the page at their full height, with one span per run, so each run keeps its
 * formatting. On commit the editor's content goes back into the session as the paragraph's parts,
 * and the pages reflow.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react';
import type { Block, DocxDocument, Inline, Paragraph, RunStyle } from '@anypreview/core';
import type { BaseOp, DocxModel, DocxOp, DocxPart, DocxRun, DocxRunItem, EditSession } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../../types';
import { warn } from '../../util';
import { paragraphCss, runCss } from './blocks';

export interface DocxEditing {
  session: EditSession<DocxModel, DocxOp>;
  paragraphPart: typeof import('@anypreview/core/edit').paragraphPart;
}

/** Start editing when editing is on and the document was read with sources (DOCX only). */
export function useDocxEditing(data: Uint8Array, kind: string, editing: RendererEditing | undefined, onInfo: RendererProps['onInfo']): DocxEditing | undefined {
  const [state, setState] = useState<DocxEditing>();
  const options = editing?.sessionOptions;
  useEffect(() => {
    if (!options || kind !== 'docx') return;
    let alive = true;
    import('@anypreview/core/edit')
      .then(({ openDocxForEditing, createEditSession, paragraphPart }) => {
        if (!alive) return;
        const { model, driver } = openDocxForEditing(data);
        setState({ session: createEditSession(driver, data, model, options), paragraphPart });
      })
      .catch((err: unknown) => warn('this document cannot be edited', err));
    return () => {
      alive = false;
      setState(undefined);
    };
  }, [data, kind, options]);
  useEffect(() => {
    if (!state) return;
    onInfo?.({ editor: { session: state.session as unknown as EditSession<unknown, BaseOp> } });
    return () => onInfo?.({ editor: undefined });
  }, [state, onInfo]);
  return state;
}

const NO_EDITS: DocxModel = { paragraphs: new Map() };
const noSubscribe = () => () => {};
export function useDocxEdits(session: EditSession<DocxModel, DocxOp> | undefined): DocxModel['paragraphs'] {
  return useSyncExternalStore(session?.subscribe ?? noSubscribe, () => (session ? session.getState().model : NO_EDITS)).paragraphs;
}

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

interface Fmt {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/** Formatting set by markup between a node and its run span (what the browser's B/I/U commands add). */
function markupFormat(node: Node, root: Node): Fmt {
  const f: Fmt = {};
  for (let el = node.parentElement; el && el !== root && el.dataset.run === undefined; el = el.parentElement) {
    const tag = el.tagName;
    const st = el.style;
    if (f.bold === undefined) {
      if (tag === 'B' || tag === 'STRONG') f.bold = true;
      else if (st.fontWeight) f.bold = st.fontWeight === 'bold' || st.fontWeight === 'bolder' || Number(st.fontWeight) >= 600;
    }
    if (f.italic === undefined) {
      if (tag === 'I' || tag === 'EM') f.italic = true;
      else if (st.fontStyle) f.italic = st.fontStyle !== 'normal';
    }
    if (f.underline === undefined) {
      const deco = st.textDecorationLine || st.textDecoration;
      if (tag === 'U') f.underline = true;
      else if (deco.includes('underline')) f.underline = true;
      else if (deco.includes('none')) f.underline = false;
    }
  }
  return f;
}

/**
 * The editor's content (or a piece of it) back as runs. Text belongs to the run span it is in, or
 * the one before it; it is bold, italic or underlined as its run is, unless markup inside the span
 * switches that.
 */
function readRuns(root: Node, o: Originals, first: { at: number; k: number }): DocxRun[] {
  const runs: DocxRun[] = [];
  let current = first;
  const push = (item: DocxRunItem, node: Node) => {
    const base = o.style(current.at, current.k);
    const span = node.parentElement?.closest<HTMLElement>('[data-run]');
    const inSpan = span && root.contains(span) && span !== root;
    const own: Fmt = inSpan ? { bold: span.dataset.b === '1', italic: span.dataset.i === '1', underline: span.dataset.u === '1' } : { bold: !!base.bold, italic: !!base.italic, underline: !!base.underline };
    const m = markupFormat(node, root);
    const run: DocxRun = { at: current.at, k: current.k, items: [] };
    const bold = m.bold ?? own.bold!;
    const italic = m.italic ?? own.italic!;
    const underline = m.underline ?? own.underline!;
    if (bold !== !!base.bold) run.bold = bold;
    if (italic !== !!base.italic) run.italic = italic;
    if (underline !== !!base.underline) run.underline = underline;
    const last = runs[runs.length - 1];
    const target = last && last.at === run.at && last.k === run.k && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline ? last : (runs.push(run), run);
    const prevItem = target.items[target.items.length - 1];
    if (item.t === 'text' && prevItem?.t === 'text') prevItem.v += item.v;
    else target.items.push(item);
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const v = (node.textContent ?? '').replace(/​/g, '');
      if (v) push({ t: 'text', v }, node);
      return;
    }
    if (!(node instanceof HTMLElement)) return node.childNodes.forEach(visit);
    if (node.dataset.marker !== undefined) return; // the list marker is not text
    // Entering a run span: what follows belongs to that run (also text typed just after it).
    if (node.dataset.run !== undefined) current = { at: Number(node.dataset.at), k: Number(node.dataset.run) };
    if (node.dataset.tab !== undefined) return push({ t: 'tab' }, node.firstChild ?? node);
    // Line breaks that are content are marked; the browser's own (and our end-of-line filler) are not.
    if (node.tagName === 'BR') return node.dataset.br !== undefined ? push({ t: 'br' }, node) : undefined;
    node.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return runs;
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
}

type FormatCommand = 'bold' | 'italic' | 'underline';

/** The editor laid over a paragraph: the paragraph's own look, one span per run, and a B/I/U bar. */
export function ParagraphEditor({ paragraph, at, runs, originals, box, caret, canJoinPrev, canJoinNext, labels, onCommit }: ParagraphEditorProps) {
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
    el.focus({ preventScroll: true });
    // The browser's own command wraps or unwraps the selection; `readRuns` reads the markup back.
    el.ownerDocument.execCommand(cmd, false);
    setActive((a) => ({ ...a, [cmd]: el.ownerDocument.queryCommandState(cmd) }));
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
      const r = sel.getRangeAt(0);
      const before = doc.createRange();
      before.selectNodeContents(el);
      before.setEnd(r.startContainer, r.startOffset);
      const after = doc.createRange();
      after.selectNodeContents(el);
      after.setStart(r.endContainer, r.endOffset);
      const left = read(before.cloneContents());
      const right = read(after.cloneContents());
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
        {initial.map((run, i) => {
          const st = runStyleOf(originals, run);
          return (
            <span key={i} data-at={run.at} data-run={run.k} data-b={st.bold ? '1' : '0'} data-i={st.italic ? '1' : '0'} data-u={st.underline ? '1' : '0'} style={runCss(st)}>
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
          );
        })}
      </div>
    </>
  );
}
