import { describe, expect, it } from 'vitest';
import { blocksIn } from '../src/renderers/xlsx/layout';

/** Line tops for `n` lines of height `h` under a header of `header` px, as the Excel grid's rowTops. */
function tops(n: number, h: number, header = 0) {
  const out = new Float64Array(n + 1);
  out[0] = header;
  for (let i = 0; i < n; i++) out[i + 1] = out[i]! + h;
  return out;
}

describe('blocksIn (C3I: what a Go To mounts before the observer reports)', () => {
  // 3,000 rows of 20 px under a 20 px header, in blocks of 100 rows (the Excel grid's windowing).
  const rows = tops(3000, 20, 20);
  const starts = [...Array.from({ length: 30 }, (_, i) => i * 100), 3000];

  it('a view near the end of the sheet mounts only the block it shows', () => {
    // Rows 2912–2952 (0-based 2911–2951) in view: the cited range CZ2948:DB2952 is in block 29.
    const y = rows[2911]!;
    expect(blocksIn(rows, starts, y, y + 900)).toEqual([29]);
  });

  it('a view across a block edge mounts both blocks', () => {
    const y = rows[2880]!;
    expect(blocksIn(rows, starts, y, y + 900)).toEqual([28, 29]);
  });

  it('touching an edge is not meeting it', () => {
    expect(blocksIn(rows, starts, rows[100]!, rows[200]!)).toEqual([1]);
  });

  it('the span widened by a margin, clipped to the content', () => {
    expect(blocksIn(rows, starts, -900, 900)).toEqual([0]);
    expect(blocksIn(rows, starts, rows[2950]! - 900, rows[3000]! + 900)).toEqual([29]);
    expect(blocksIn(rows, starts, rows[2950]! - 1200, rows[3000]! + 900)).toEqual([28, 29]);
    expect(blocksIn(rows, starts, rows[3000]! + 10, rows[3000]! + 900)).toEqual([]);
  });

  it('blocks of uneven size (merges widen a block)', () => {
    const t = tops(10, 10);
    expect(blocksIn(t, [0, 2, 7, 10], 25, 26)).toEqual([1]);
    expect(blocksIn(t, [0, 2, 7, 10], 15, 75)).toEqual([0, 1, 2]);
  });
});
