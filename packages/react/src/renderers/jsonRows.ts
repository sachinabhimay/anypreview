/** The rows the JSON tree view shows, from the flat tree and which containers are open. Pure. */
import type { JsonTree } from '@anypreview/core';
import { jsonKey, jsonText } from '@anypreview/core/internal/json/tree';
import type { Messages } from '../messages';

export const ARRAY = 4;

export const OBJECT = 5;

/**
 * The visible rows of the tree: node `i` opening (as `i`), and the closing bracket of each open
 * container with children (as `~i`, i.e. -i - 1).
 */
export function visibleRows(tree: JsonTree, open: Uint8Array): Int32Array {
  const rows: number[] = [];
  const closers: number[] = [];
  let i = 0;
  while (i < tree.count) {
    rows.push(i);
    const container = tree.kind[i] === ARRAY || tree.kind[i] === OBJECT;
    if (container && open[i] && tree.size[i]) {
      closers.push(i);
      i++;
    } else i = tree.end[i]!;
    while (closers.length && tree.end[closers[closers.length - 1]!] === i) rows.push(~closers.pop()!);
  }
  return Int32Array.from(rows);
}

/** Containers shallower than `depth` start open. */
export function openTo(tree: JsonTree, depth: number): Uint8Array {
  const open = new Uint8Array(tree.count);
  for (let i = 0; i < tree.count; i++) if (tree.depth[i]! < depth) open[i] = 1;
  return open;
}

/** "3 items" / "5 keys", in the viewer's language. */
export type Summarize = (tree: JsonTree, i: number) => string;

export const summarizer = (m: Messages): Summarize => (tree, i) => (tree.kind[i] === ARRAY ? m.jsonItems(tree.size[i]!) : m.jsonKeys(tree.size[i]!));

export const keyText = (tree: JsonTree, i: number) => {
  const k = jsonKey(tree, i);
  return k !== undefined ? `${JSON.stringify(k)}: ` : '';
};

/** A row's text as drawn (for the search index). */
export function rowText(tree: JsonTree, open: Uint8Array, row: number, summary: Summarize): string {
  if (row < 0) {
    const i = ~row;
    return `${tree.kind[i] === ARRAY ? ']' : '}'}${tree.last[i] ? '' : ','}`;
  }
  const i = row;
  const comma = tree.last[i] ? '' : ',';
  const kind = tree.kind[i]!;
  if (kind !== ARRAY && kind !== OBJECT) return `${keyText(tree, i)}${jsonText(tree, i)}${comma}`;
  const [o, c] = kind === ARRAY ? ['[', ']'] : ['{', '}'];
  if (!tree.size[i]) return `${keyText(tree, i)}${o}${c}${comma}`;
  return open[i] ? `${keyText(tree, i)}${o}` : `${keyText(tree, i)}${o}${summary(tree, i)}${c}${comma}`;
}
