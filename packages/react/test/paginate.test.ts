import { describe, expect, it } from 'vitest';
import { parseDocx } from '@anypreview/core';
import { contentHeight, paginate, type Measurements } from '../src/renderers/docx/paginate';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const doc = parseDocx(buildSampleDocx() as Uint8Array);

describe('Word pagination', () => {
  it('places every block once, in order, without overfilling a column', () => {
    const m: Measurements = { blocks: doc.sections.map((s) => s.blocks.map(() => 180)), rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map() };
    const pages = paginate(doc, m);
    // Tables split into row ranges and paragraphs into slices; each block counts once, where it starts.
    const placed = [...new Set(pages.flatMap((p) => p.regions.flatMap((r) => r.columns.flat())).map((it) => `${it.section}:${it.block}`))];
    // Breaks start a new page or column; they are not placed themselves.
    const expected = doc.sections.flatMap((s, si) => s.blocks.flatMap((b, bi) => (b.type === 'pageBreak' ? [] : [`${si}:${bi}`])));
    expect(placed).toEqual(expected);
    for (const p of pages) for (const r of p.regions) for (const h of r.heights) expect(h).toBeLessThanOrEqual(contentHeight(doc.sections[r.section]!) + 0.5);
    expect(pages.length).toBeGreaterThan(1);
  });
});

/** A one-section document of plain paragraphs on a page with 1000 px of room for text. */
function paragraphs(n: number, keepNext: number[] = []) {
  const para = (i: number) => ({ type: 'paragraph', inlines: [], style: { widowControl: false }, keepNext: keepNext.includes(i) });
  const page = { width: 800, height: 1200, marginTop: 100, marginBottom: 100, marginLeft: 100, marginRight: 100, columns: 1, columnGap: 0 };
  return { sections: [{ page, startsNewPage: true, blocks: Array.from({ length: n }, (_, i) => para(i)) }] } as unknown as Parameters<typeof paginate>[0];
}
const measured = (heights: number[], extra: Partial<Measurements> = {}): Measurements => ({ blocks: [heights], rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map(), ...extra });
const startPage = (pages: ReturnType<typeof paginate>, block: number) => pages.findIndex((p) => p.regions.some((r) => r.columns.flat().some((it) => it.block === block)));

describe('Word pagination: floating pictures', () => {
  it('keeps a paragraph on the page with the picture hanging below it', () => {
    // Block 1 is 100 px tall at y 800; its picture reaches 300 px down, past the 1000 px of room.
    const doc = paragraphs(2);
    const pages = paginate(doc, measured([800, 100], { floats: new Map([['0:1', [[0, 300]]]]) }));
    expect(startPage(pages, 1)).toBe(1);
  });

  it('lets later paragraphs wrap beside the picture on the same page', () => {
    const doc = paragraphs(3);
    const pages = paginate(doc, measured([100, 100, 100], { floats: new Map([['0:1', [[0, 300]]]]) }));
    expect(pages).toHaveLength(1);
  });

  it('does not cut a paragraph through its picture', () => {
    // Block 1 (400 px, lines every 50 px) starts at y 700; its picture covers its first 350 px.
    const doc = paragraphs(2);
    const cuts = new Map([['0:1', [50, 100, 150, 200, 250, 300, 350]]]);
    const pages = paginate(doc, measured([700, 400], { cuts, floats: new Map([['0:1', [[0, 350]]]]) }));
    const first = pages[0]!.regions[0]!.columns[0]!.find((it) => it.block === 1);
    // Without the picture it would be cut at 300; with it, the first cut below the picture is out of room.
    expect(first).toBeUndefined();
    expect(startPage(pages, 1)).toBe(1);
  });

  it('keeps a heading with the next paragraph and its picture', () => {
    // Heading (keep with next) at y 700; the next paragraph is short but its picture is 300 px tall.
    const doc = paragraphs(3, [1]);
    const pages = paginate(doc, measured([700, 50, 60], { floats: new Map([['0:2', [[0, 300]]]]) }));
    expect(startPage(pages, 1)).toBe(1);
    expect(startPage(pages, 2)).toBe(1);
  });

  it('gives a paragraph continued on the next page the pictures it wrapped around', () => {
    // Block 1 has a 200 px picture; block 2 (600 px, lines every 50 px) wraps beside it and is cut at the page end.
    const doc = paragraphs(3);
    const wrap = { side: 'right' as const, top: 0, height: 150, width: 200 };
    const cuts = new Map([['0:2', Array.from({ length: 11 }, (_, k) => 50 * (k + 1))]]);
    const pages = paginate(doc, measured([600, 50, 600], { cuts, floats: new Map([['0:1', [[0, 200]]]]), wraps: new Map([['0:2', [wrap]]]) }));
    const items = pages.flatMap((p) => p.regions.flatMap((r) => r.columns.flat())).filter((it) => it.block === 2);
    expect(items).toHaveLength(2);
    expect(items[0]!.wraps).toBeUndefined();
    expect(items[1]!.wraps).toEqual([wrap]);
  });
});
