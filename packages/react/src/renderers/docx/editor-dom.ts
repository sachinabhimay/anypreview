/** The paragraph editor's content: runs drawn as spans, read back from whatever the browser made of them, and the caret in them. */
import type { DocxRun, DocxRunItem } from '@anypreview/core/edit';
import { runCss } from './blocks';
import { runStyleOf, type Originals } from './editing';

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
export function readRuns(root: Node, o: Originals, first: { at: number; k: number }): DocxRun[] {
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
export function drawRuns(el: HTMLElement, runs: ReadonlyArray<DocxRun>, o: Originals) {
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
export function selectItems(el: HTMLElement, start: number, end: number) {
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
export const itemsLength = (runs: ReadonlyArray<DocxRun>) => runs.reduce((n, r) => n + r.items.reduce((m, i) => m + (i.t === 'text' ? i.v.length : 1), 0), 0);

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

export function placeCaret(root: HTMLElement, offset: number | undefined) {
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
export function textAfter(root: HTMLElement, node: Node): boolean {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  range.setStartAfter(node);
  return hasContent(range.cloneContents());
}

/** Whether there is content before (or after) a collapsed caret. */
export function contentBeside(root: HTMLElement, side: 'before' | 'after'): boolean {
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
export function insertAtCaret(root: HTMLElement, node: Node) {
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
