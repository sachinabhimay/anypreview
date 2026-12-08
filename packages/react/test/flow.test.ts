import { describe, expect, it } from 'vitest';
import { docxTextMap, parseDocx } from '@anypreview/core';
import { paginate, type Measurements } from '../src/renderers/docx/paginate';
import { pageFlows } from '../src/renderers/docx/flow';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

/**
 * C0D: each laid-out Word page's place in the extractText flow. Layout is driven by made-up
 * heights here (the browser tests check real layouts of report.docx and long.docx).
 */
const doc = parseDocx(buildSampleDocx() as Uint8Array);
const map = docxTextMap(doc);

/** Every block 180 px; tables 260 px a row (so they split); paragraphs may be cut every 20 px. */
function layout(height = 180) {
  const rows = new Map<string, number[]>();
  const cuts = new Map<string, number[]>();
  doc.sections.forEach((s, si) =>
    s.blocks.forEach((b, bi) => {
      if (b.type === 'table') rows.set(`${si}:${bi}`, b.rows.map(() => 260));
      else cuts.set(`${si}:${bi}`, Array.from({ length: Math.floor(height / 20) - 1 }, (_, k) => 20 * (k + 1)));
    }),
  );
  const m: Measurements = {
    blocks: doc.sections.map((s) => s.blocks.map((b) => (b.type === 'table' ? b.rows.length * 260 : height))),
    rows,
    cuts,
    notes: new Map(),
    refs: new Map(),
  };
  return paginate(doc, m);
}
/** A cut at y px shows text from the same fraction of the paragraph on. */
const edge = (key: string, y: number, height = 180) => {
  const [si, bi] = key.split(':').map(Number) as [number, number];
  const b = map.blocks[si]![bi]!;
  return Math.round(((b.end - b.start) * y) / height);
};

describe('pageFlows (C0D)', () => {
  it('pages follow the flow in order and cover all of the body', () => {
    const pages = layout();
    const flows = pageFlows(map, pages, edge);
    expect(flows).toHaveLength(pages.length);
    expect(pages.length).toBeGreaterThan(3);
    const body = map.blocks.flat().filter((b) => b.end > b.start);
    expect(flows[0]!.start).toBe(body[0]!.start);
    expect(flows[flows.length - 1]!.end).toBe(body[body.length - 1]!.end);
    for (let i = 1; i < flows.length; i++) {
      expect(flows[i]!.start).toBeGreaterThanOrEqual(flows[i - 1]!.end);
      expect(flows[i]!.end).toBeGreaterThanOrEqual(flows[i]!.start);
    }
    // Every block's text is on some page.
    for (const b of body) expect(flows.some((f) => f.start <= b.start && b.end <= f.end) || flows.some((f) => f.start < b.end && b.start < f.end)).toBe(true);
  });

  it('a paragraph split over pages ends one page and starts the next at the same offset', () => {
    const pages = layout();
    const flows = pageFlows(map, pages, edge);
    let splits = 0;
    pages.forEach((p, i) => {
      const items = p.regions.flatMap((r) => r.columns.flat());
      const last = items[items.length - 1];
      if (!last?.clip || i + 1 >= pages.length) return;
      const next = pages[i + 1]!.regions.flatMap((r) => r.columns.flat())[0];
      if (next?.section !== last.section || next.block !== last.block) return;
      // Paragraphs without text (a picture) add nothing to either page.
      const span = map.blocks[last.section]![last.block]!;
      if (span.end === span.start) return;
      splits++;
      expect(flows[i]!.end).toBe(flows[i + 1]!.start);
      const b = map.blocks[last.section]![last.block]!;
      expect(flows[i]!.end).toBe(b.start + edge(`${last.section}:${last.block}`, last.clip[1]));
    });
    expect(splits).toBeGreaterThan(0);
  });

  it('a table split over pages gives each page its own rows; repeated header rows count on the first page only', () => {
    const pages = layout();
    const flows = pageFlows(map, pages, edge);
    const pieces = pages.flatMap((p, i) => p.regions.flatMap((r) => r.columns.flat()).filter((it) => it.rows).map((it) => ({ i, it })));
    expect(pieces.length).toBeGreaterThan(0);
    for (const { i, it } of pieces) {
      const rows = map.blocks[it.section]![it.block]!.rows!.slice(it.rows![0], it.rows![1]).filter((r) => r.end > r.start);
      if (!rows.length) continue;
      expect(flows[i]!.start).toBeLessThanOrEqual(rows[0]!.start);
      expect(flows[i]!.end).toBeGreaterThanOrEqual(rows[rows.length - 1]!.end);
      // A later piece (it repeats the header) does not reach back to the header rows.
      if (it.repeatHeader && it.rows![0] > 0) expect(flows[i]!.start).toBeGreaterThan(map.blocks[it.section]![it.block]!.rows![0]!.start);
    }
  });

  it('lists each page’s footnotes', () => {
    const flows = pageFlows(map, layout(), edge);
    const notes = flows.flatMap((f) => f.notes);
    expect(map.footnotes.size).toBeGreaterThan(0);
    expect(notes.length).toBe(map.footnotes.size);
    for (const n of notes) expect(n.start).toBeGreaterThanOrEqual(map.blocks.flat().reduce((a, b) => Math.max(a, b.end), 0));
  });
});
