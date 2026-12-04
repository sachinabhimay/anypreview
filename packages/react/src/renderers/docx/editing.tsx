/**
 * Word text editing in the viewer (E4a). Paragraphs made of plain runs (see `parseDocx` `sources`)
 * open in an editor laid over the page at their full height, with one span per run, so each run's
 * formatting is kept: what is typed at a run's end belongs to that run. On commit the editor's text
 * goes back into the session as the runs' new content, and the pages reflow.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react';
import type { Block, DocxDocument, Inline, Paragraph, RunStyle } from '@anypreview/core';
import type { BaseOp, DocxModel, DocxOp, DocxRunItem, EditSession } from '@anypreview/core/edit';
import type { RendererEditing, RendererProps } from '../../types';
import { warn } from '../../util';
import { paragraphCss, runCss } from './blocks';

export interface DocxEditing {
  session: EditSession<DocxModel, DocxOp>;
  paragraphRuns: typeof import('@anypreview/core/edit').paragraphRuns;
}

/** Start editing when editing is on and the document was read with sources (DOCX only). */
export function useDocxEditing(data: Uint8Array, kind: string, editing: RendererEditing | undefined, onInfo: RendererProps['onInfo']): DocxEditing | undefined {
  const [state, setState] = useState<DocxEditing>();
  const options = editing?.sessionOptions;
  useEffect(() => {
    if (!options || kind !== 'docx') return;
    let alive = true;
    import('@anypreview/core/edit')
      .then(({ openDocxForEditing, createEditSession, paragraphRuns }) => {
        if (!alive) return;
        const { model, driver } = openDocxForEditing(data);
        setState({ session: createEditSession(driver, data, model, options), paragraphRuns });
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

/** A paragraph's inlines from new run contents, each run keeping the style it had. */
function inlinesFor(p: Paragraph, runs: ReadonlyArray<ReadonlyArray<DocxRunItem>>): Inline[] {
  const styles = new Map<number, RunStyle>();
  for (const i of p.inlines) if ((i.type === 'text' || i.type === 'tab') && i.run !== undefined && !styles.has(i.run)) styles.set(i.run, i.style);
  const styleOf = (k: number): RunStyle => {
    for (let j = k; j >= 0; j--) if (styles.has(j)) return styles.get(j)!;
    return styles.values().next().value ?? p.markStyle;
  };
  const out: Inline[] = [];
  runs.forEach((items, k) => {
    for (const item of items) {
      if (item.t === 'text') out.push({ type: 'text', text: item.v, style: styleOf(k), run: k });
      else if (item.t === 'tab') out.push({ type: 'tab', style: styleOf(k), run: k });
      else out.push({ type: 'break', run: k });
    }
  });
  return out;
}

/** The document with edited paragraphs' text replaced (other blocks shared). */
export function applyEdits(doc: DocxDocument, edits: DocxModel['paragraphs']): DocxDocument {
  if (!edits.size) return doc;
  const walk = (blocks: Block[]): Block[] => {
    let changed = false;
    const out = blocks.map((b) => {
      if (b.type === 'paragraph' && b.source && edits.has(b.source.start)) {
        changed = true;
        return { ...b, inlines: inlinesFor(b, edits.get(b.source.start)!) };
      }
      if (b.type === 'table') {
        let rowsChanged = false;
        const rows = b.rows.map((row) => {
          let cellsChanged = false;
          const cells = row.cells.map((cell) => {
            const blocks2 = walk(cell.blocks);
            if (blocks2 === cell.blocks) return cell;
            cellsChanged = true;
            return { ...cell, blocks: blocks2 };
          });
          if (!cellsChanged) return row;
          rowsChanged = true;
          return { ...row, cells };
        });
        if (!rowsChanged) return b;
        changed = true;
        return { ...b, rows };
      }
      return b;
    });
    return changed ? out : blocks;
  };
  return { ...doc, sections: doc.sections.map((s) => ({ ...s, blocks: walk(s.blocks) })) };
}

/** Every editable paragraph by `source.start`, in document order. */
export function editableParagraphs(doc: DocxDocument): Map<number, Paragraph> {
  const out = new Map<number, Paragraph>();
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'paragraph' && b.source) out.set(b.source.start, b);
      else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return out;
}

/** The editor's content back as run contents (text goes to the run it is in, or the one before). */
function readRuns(root: HTMLElement, count: number): DocxRunItem[][] {
  const runs: DocxRunItem[][] = Array.from({ length: Math.max(count, 1) }, () => []);
  let current = 0;
  const push = (item: DocxRunItem) => {
    const list = runs[current]!;
    const last = list[list.length - 1];
    if (item.t === 'text' && last?.t === 'text') last.v += item.v;
    else list.push(item);
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const v = (node.textContent ?? '').replace(/​/g, '');
      if (v) push({ t: 'text', v });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.marker !== undefined) return; // the list marker is not text
    const run = node.dataset.run;
    if (run !== undefined) current = Math.min(Number(run), runs.length - 1);
    if (node.dataset.tab !== undefined) return push({ t: 'tab' });
    // Line breaks that are content are marked; the browser's own (and our end-of-line filler) are not.
    if (node.tagName === 'BR') return node.dataset.br !== undefined ? push({ t: 'br' }) : undefined;
    node.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return runs;
}

/** Character offset of a point in a rendered paragraph (for placing the caret where the reader clicked). */
export function offsetAt(p: HTMLElement, x: number, y: number): number | undefined {
  const doc = p.ownerDocument as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const pos = doc.caretPositionFromPoint?.(x, y) ?? (() => {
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

function placeCaret(root: HTMLElement, offset: number | undefined) {
  const sel = root.ownerDocument.getSelection();
  if (!sel) return;
  const range = root.ownerDocument.createRange();
  let left = offset ?? Infinity;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Node | undefined;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const len = (t.textContent ?? '').length;
    last = t;
    if (left <= len) {
      range.setStart(t, left);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    left -= len;
  }
  if (last) range.setStart(last, (last.textContent ?? '').length);
  else range.selectNodeContents(root);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** Whether any text or marked line break follows `node` inside `root`. */
function textAfter(root: HTMLElement, node: Node): boolean {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setStartAfter(node);
  const frag = range.cloneContents();
  return !!frag.textContent?.replace(/\u200b/g, '') || !!frag.querySelector('br[data-br]');
}

/** Insert a node at the caret and put the caret after it. */
function insertAtCaret(root: HTMLElement, node: Node) {
  const sel = root.ownerDocument.getSelection();
  if (!sel?.rangeCount) return;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return;
  range.deleteContents();
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

export interface ParagraphEditorProps {
  paragraph: Paragraph;
  runs: DocxRunItem[][];
  /** Where to draw the editor, in the pages' own (unscaled) pixels. */
  box: { top: number; left: number; width: number };
  caret?: number;
  label: string;
  onCommit: (runs: DocxRunItem[][], next: boolean) => void;
}

/** The editor laid over a paragraph: the paragraph's own look, one span per run. */
export function ParagraphEditor({ paragraph, runs, box, caret, label, onCommit }: ParagraphEditorProps) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  const commit = (next: boolean) => {
    if (done.current || !ref.current) return;
    done.current = true;
    onCommit(readRuns(ref.current, runs.length), next);
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    placeCaret(el, caret);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The content is built once; after that the browser owns it until commit.
  const [initial] = useState(() => runs);
  const styles = new Map<number, RunStyle>();
  for (const i of paragraph.inlines) if ((i.type === 'text' || i.type === 'tab') && i.run !== undefined && !styles.has(i.run)) styles.set(i.run, i.style);
  const styleOf = (k: number): CSSProperties => runCss(styles.get(k) ?? [...styles.values()][0] ?? paragraph.markStyle);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = ref.current!;
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      const br = el.ownerDocument.createElement('br');
      br.dataset.br = '';
      insertAtCaret(el, br);
      // At the very end a line break needs a filler after it, or the caret cannot sit on the new line.
      if (!textAfter(el, br)) {
        const filler = el.ownerDocument.createElement('br');
        br.after(filler);
        const r = el.ownerDocument.createRange();
        r.setStartBefore(filler);
        r.collapse(true);
        el.ownerDocument.getSelection()?.removeAllRanges();
        el.ownerDocument.getSelection()?.addRange(r);
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(true);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      commit(false);
      return;
    }
    if (e.key === 'Tab' && !mod) {
      e.preventDefault();
      const tab = el.ownerDocument.createElement('span');
      tab.dataset.tab = '';
      tab.contentEditable = 'false';
      tab.className = 'dp-docx__tab dp-docx__edit-tab';
      tab.textContent = '\t';
      insertAtCaret(el, tab);
      return;
    }
    // Saving while typing keeps what was typed: commit first, the viewer's save runs next.
    if (mod && e.key.toLowerCase() === 's') commit(false);
  };

  return (
    <div
      ref={ref}
      className="dp-docx__p dp-docx__editor"
      role="textbox"
      aria-multiline="true"
      aria-label={label}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      // Placed at the paragraph's own box, which already excludes its indents.
      style={{ ...paragraphCss(paragraph), margin: 0, position: 'absolute', top: box.top, left: box.left, width: box.width }}
      onKeyDown={onKeyDown}
      onBlur={() => commit(false)}
      onPaste={(e) => {
        // Plain text only: the run keeps its formatting.
        e.preventDefault();
        const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
        const frag = e.currentTarget.ownerDocument.createDocumentFragment();
        text.split('\n').forEach((line, i) => {
          if (i) {
            const br = e.currentTarget.ownerDocument.createElement('br');
            br.dataset.br = '';
            frag.append(br);
          }
          if (line) frag.append(line);
        });
        const last = frag.lastChild;
        insertAtCaret(e.currentTarget, frag);
        if (last) {
          const sel = e.currentTarget.ownerDocument.getSelection();
          const r = e.currentTarget.ownerDocument.createRange();
          r.setStartAfter(last);
          sel?.removeAllRanges();
          sel?.addRange(r);
        }
      }}
    >
      {paragraph.marker && (
        <span data-marker="" contentEditable={false} className="dp-docx__marker" style={{ ...runCss(paragraph.marker.style), paddingRight: paragraph.marker.suffix === 'tab' ? 4 : undefined }}>
          {paragraph.marker.text}
          {paragraph.marker.suffix === 'space' ? ' ' : paragraph.marker.suffix === 'tab' ? '\t' : null}
        </span>
      )}
      {initial.map((items, k) => (
        <span key={k} data-run={k} style={styleOf(k)}>
          {items.map((item, j) =>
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
  );
}
