/**
 * Cell addresses: column letters, `B3` and `B3:D9`, with 0-based rows and columns. On its own, so
 * code that only names cells (the grid, the editors) does not load the workbook parser.
 */
import type { MergeRange } from './types';

/** Column letters → 0-based index ("A" → 0, "AA" → 26). */
export function columnIndex(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

/** 0-based index → column letters. */
export function columnLetters(index: number): string {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** "B3" → { row: 2, col: 1 }. Absolute markers ($) are ignored. */
export function parseCellRef(ref: string): { row: number; col: number } | undefined {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return undefined;
  return { col: columnIndex(m[1]!.toUpperCase()), row: Number(m[2]) - 1 };
}

export function parseRange(ref: string): MergeRange | undefined {
  const [a, b = a] = ref.split(':') as [string, string?];
  const s = parseCellRef(a);
  const e = parseCellRef(b!);
  if (!s || !e) return undefined;
  return { r1: Math.min(s.row, e.row), c1: Math.min(s.col, e.col), r2: Math.max(s.row, e.row), c2: Math.max(s.col, e.col) };
}
