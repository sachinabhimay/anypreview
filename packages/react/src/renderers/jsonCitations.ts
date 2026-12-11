/**
 * Citations in the JSON view (C6). The citation text is the tree fully expanded, one row per line
 * without indentation (as `extractText` gives it), whatever is open: a citation of a value inside
 * a collapsed node resolves all the same, and going to it opens the nodes around it.
 */
import type { JsonTree } from '@anypreview/core';
import { jsonKey, jsonTreeToText } from '@anypreview/core/internal/json/tree';
import { collectText } from '../search';
import { rangeFromText } from '../citations/text';
import type { CitationText } from '../citations/types';
import { ARRAY, OBJECT, visibleRows } from './jsonRows';

/** Every row of the tree fully expanded (node `i`, or `~i` for its closing bracket), and where each line starts. */
export interface JsonLines {
  text: string;
  rows: Int32Array;
  starts: Uint32Array;
}

export function jsonLines(tree: JsonTree): JsonLines {
  const text = jsonTreeToText(tree, 0);
  const rows = visibleRows(tree, new Uint8Array(tree.count).fill(1));
  const starts = new Uint32Array(rows.length);
  let at = 0;
  for (let l = 0; l < rows.length; l++) {
    starts[l] = at;
    const nl = text.indexOf('\n', at);
    at = nl < 0 ? text.length : nl + 1;
  }
  return { text, rows, starts };
}

/** 0-based line of `offset`. */
export function lineOf(lines: JsonLines, offset: number): number {
  const { starts } = lines;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The containers around node `i`, outermost first. */
export function ancestors(tree: JsonTree, i: number): number[] {
  const out: number[] = [];
  let d = tree.depth[i]!;
  for (let j = i - 1; j >= 0 && d > 0; j--) {
    if (tree.depth[j]! < d) {
      out.push(j);
      d = tree.depth[j]!;
    }
  }
  return out.reverse();
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Node `i` as a path from the root: `$.orders[0].note`, `$["first name"]`. */
export function jsonPath(tree: JsonTree, i: number): string {
  let path = '$';
  const chain = [...ancestors(tree, i), i];
  for (let s = 1; s < chain.length; s++) {
    const parent = chain[s - 1]!;
    const node = chain[s]!;
    if (tree.kind[parent] === ARRAY) {
      let n = 0;
      for (let j = parent + 1; j < node; j = tree.end[j]!) n++;
      path += `[${n}]`;
    } else {
      const k = jsonKey(tree, node) ?? '';
      path += IDENTIFIER.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`;
    }
  }
  return path;
}

/** Where line `l` is drawn: an element holding it, the text before it there, and what is drawn of it. */
export type LineElement = (l: number) => { el: Element; before: number } | undefined;

/**
 * The citation text of a JSON tree. `drawn(l)` finds where line `l` is drawn (in the tree, its
 * row; in the raw view, its block of lines, with the line's indentation counted in `before`);
 * `show(l)` brings line `l` into view, opening the nodes around it.
 */
export function jsonCitationText(tree: JsonTree, lines: JsonLines, drawn: LineElement, show: (l: number) => void): CitationText {
  const { text, rows, starts } = lines;
  const lineEnd = (l: number) => (l + 1 < starts.length ? starts[l + 1]! - 1 : text.length);
  return {
    text,
    spans: [{ page: 0, start: 0, end: text.length }],
    ranges: (start, end) => {
      const out: Range[] = [];
      if (end <= start) return out;
      for (let l = lineOf(lines, start); l < rows.length && starts[l]! < end; l++) {
        const at = drawn(l);
        if (!at) continue;
        const t = collectText(at.el);
        const a = at.before + Math.max(0, start - starts[l]!);
        const b = at.before + Math.min(lineEnd(l), end) - starts[l]!;
        const r = rangeFromText(t, a, Math.min(b, t.text.length));
        if (r) out.push(r);
      }
      return out;
    },
    reveal: (offset) => show(lineOf(lines, offset)),
    locate: (start) => {
      const row = rows[lineOf(lines, start)]!;
      return { kind: 'path', path: jsonPath(tree, row < 0 ? ~row : row) };
    },
  };
}

/** Nodes to open so line `l` of the expanded tree is shown: the containers around its node (and the node, for a closing bracket). */
export function nodesToOpen(tree: JsonTree, lines: JsonLines, l: number): number[] {
  const row = lines.rows[l]!;
  const i = row < 0 ? ~row : row;
  const out = ancestors(tree, i);
  if (row < 0 && (tree.kind[i] === ARRAY || tree.kind[i] === OBJECT)) out.push(i);
  return out;
}
