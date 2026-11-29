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
