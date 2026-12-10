/**
 * Cell citations as RFC 7111 fragments (URI fragment identifiers for text/csv), the one standard
 * `FragmentSelector` the W3C model lists for cells: `cell=4,1-6,2`, `row=5-7`, `col=2`, several
 * selections joined by `;`. Rows and columns count from 1, and a header line is row 1, as in a
 * cell citation. RFC 7111 has no sheets, so only citations of the first sheet map (`sheet: 1`).
 * Hand-written scanners: no regular expressions over user input.
 */
import type { CellsTarget } from '../types';

// An identifier (W3C Web Annotation `conformsTo`), compared as a string and never fetched: it must stay http.
export const CSV_FRAGMENT = 'http://tools.ietf.org/rfc/rfc7111'; // NOSONAR typescript:S5332

const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;

type End = { row?: number; col?: number };
/** One area of an A1 reference, 1-based; a whole row or column leaves the other axis out. */
type Area = { kind: 'cell' | 'row' | 'col'; a: End; b: End };

const isDigit = (ch: number) => ch >= 48 && ch <= 57;
const isLetter = (ch: number) => (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);

/** `$B$3`, `C`, `12` → an end, or undefined. */
function parseEnd(s: string): End | undefined {
  let i = 0;
  if (s.charCodeAt(i) === 36) i++;
  let col = 0;
  const c0 = i;
  while (i < s.length && isLetter(s.charCodeAt(i)) && i - c0 < 4) col = col * 26 + ((s.charCodeAt(i++) | 32) - 96);
  const letters = i - c0;
  if (letters && s.charCodeAt(i) === 36) i++;
  let row = 0;
  const r0 = i;
  while (i < s.length && isDigit(s.charCodeAt(i)) && i - r0 < 8) row = row * 10 + (s.charCodeAt(i++) - 48);
  const digits = i - r0;
  if (i !== s.length || (!letters && !digits) || letters > 3 || col > MAX_COL || (digits && (row < 1 || row > MAX_ROW))) return undefined;
  return { ...(letters ? { col } : {}), ...(digits ? { row } : {}) };
}

/** `A1,C3:D4`, `C:E`, `2:5` (no sheet, no names) → areas, or undefined. */
function parseAreas(range: string): Area[] | undefined {
  const out: Area[] = [];
  for (const part of range.split(',')) {
    const [x, y, extra] = part.trim().split(':');
    if (extra !== undefined || !x) return undefined;
    const a = parseEnd(x);
    const b = y === undefined ? a : parseEnd(y);
    if (!a || !b) return undefined;
    const kind = a.row !== undefined && a.col !== undefined ? 'cell' : a.row !== undefined ? 'row' : 'col';
    const kindB = b.row !== undefined && b.col !== undefined ? 'cell' : b.row !== undefined ? 'row' : 'col';
    if (kind !== kindB || (kind !== 'cell' && y === undefined)) return undefined;
    out.push({ kind, a, b });
  }
  return out;
}

/** The RFC 7111 fragment for a cell citation of the first sheet, or undefined when there is none. */
export function cellsToFragment(t: CellsTarget): string | undefined {
  if (t.sheet !== 1 || typeof t.range !== 'string' || t.range.length > 2000 || t.range.includes('!')) return undefined;
  const areas = parseAreas(t.range);
  // One fragment speaks of one kind of selection.
  if (!areas?.length || areas.some((x) => x.kind !== areas[0]!.kind)) return undefined;
  const span = (p: number, q: number) => (p === q ? `${p}` : `${Math.min(p, q)}-${Math.max(p, q)}`);
  const kind = areas[0]!.kind;
  const specs = areas.map(({ a, b }) => {
    if (kind === 'row') return span(a.row!, b.row!);
    if (kind === 'col') return span(a.col!, b.col!);
    const r1 = Math.min(a.row!, b.row!), r2 = Math.max(a.row!, b.row!);
    const c1 = Math.min(a.col!, b.col!), c2 = Math.max(a.col!, b.col!);
    return r1 === r2 && c1 === c2 ? `${r1},${c1}` : `${r1},${c1}-${r2},${c2}`;
  });
  return `${kind}=${specs.join(';')}`;
}

/** Column letters for a 1-based column. */
function letters(col: number): string {
  let s = '';
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** A 1-based position, or `*` (the last row or column). */
function position(s: string, max: number): number | undefined {
  if (s === '*') return max;
  if (!s || s.length > 8) return undefined;
  for (let i = 0; i < s.length; i++) if (!isDigit(s.charCodeAt(i))) return undefined;
  const n = Number(s);
  return n >= 1 && n <= max ? n : undefined;
}

/** `5`, `5-7`, `5-*` → [from, to], or undefined (an inverted range is ignored, as RFC 7111 says). */
function single(s: string, max: number): [number, number] | undefined {
  const dash = s.indexOf('-');
  const a = position(dash < 0 ? s : s.slice(0, dash), max);
  const b = dash < 0 ? a : position(s.slice(dash + 1), max);
  return a !== undefined && b !== undefined && a <= b ? [a, b] : undefined;
}

/** An RFC 7111 fragment (`cell=…`, `row=…`, `col=…`) as a cell citation of the first sheet. */
export function fragmentToCells(value: string): CellsTarget | undefined {
  const v = value.startsWith('#') ? value.slice(1) : value;
  const eq = v.indexOf('=');
  const kind = v.slice(0, eq);
  if (eq < 0 || (kind !== 'row' && kind !== 'col' && kind !== 'cell') || v.length > 2000) return undefined;
  const parts: string[] = [];
  // Each selection stands alone: a bad one is skipped (RFC 7111 section 4).
  for (const spec of v.slice(eq + 1).split(';')) {
    if (kind === 'row') {
      const r = single(spec, MAX_ROW);
      if (r) parts.push(`${r[0]}:${r[1]}`);
    } else if (kind === 'col') {
      const c = single(spec, MAX_COL);
      if (c) parts.push(`${letters(c[0])}:${letters(c[1])}`);
    } else {
      const dash = spec.indexOf('-');
      const ends = (dash < 0 ? [spec] : [spec.slice(0, dash), spec.slice(dash + 1)]).map((e) => {
        const comma = e.indexOf(',');
        const row = comma < 0 ? undefined : position(e.slice(0, comma), MAX_ROW);
        const col = comma < 0 ? undefined : position(e.slice(comma + 1), MAX_COL);
        return row !== undefined && col !== undefined ? `${letters(col)}${row}` : undefined;
      });
      if (ends.every((e) => e)) parts.push(ends.join(':'));
    }
  }
  return parts.length ? { type: 'cells', sheet: 1, range: parts.join(',') } : undefined;
}
