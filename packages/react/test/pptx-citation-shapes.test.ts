import { describe, expect, it } from 'vitest';
import type { SlideElement } from '@anypreview/core';
import { citationShapes } from '../src/renderers/pptx/citation-shapes';

const box = (name: string, x: number, y: number, w: number, h: number, extra: Partial<{ rotation: number; flipH: boolean; flipV: boolean; inherited: boolean }> = {}) =>
  ({ type: 'placeholder', label: '', shapeName: name, x, y, w, h, rotation: 0, flipH: false, flipV: false, ...extra }) as unknown as SlideElement;
const group = (name: string, x: number, y: number, w: number, h: number, children: SlideElement[], extra: Partial<{ rotation: number; flipH: boolean; flipV: boolean }> = {}) =>
  ({ ...(box(name, x, y, w, h, extra) as object), type: 'group', children }) as unknown as SlideElement;

const round = (shapes: ReturnType<typeof citationShapes>) => shapes.map((s) => [s.name, ...[s.x, s.y, s.w, s.h, s.rotation].map((n) => Math.round(n * 1000) / 1000), s.depth]);

describe('citationShapes (C3B)', () => {
  it('places members of an unturned group in its box, and skips master decorations', () => {
    const shapes = citationShapes([box('band', 0, 0, 10, 10, { inherited: true }), group('g', 100, 50, 200, 100, [box('a', 0, 0, 50, 50, { rotation: 30 })])]);
    expect(round(shapes)).toEqual([
      ['g', 100, 50, 200, 100, 0, 0],
      ['a', 100, 50, 50, 50, 30, 1],
    ]);
  });

  it('turns members about the group centre with the group', () => {
    // Group centre (200, 100); member centre (125, 75) → turned a quarter: (225, 25).
    const shapes = citationShapes([group('g', 100, 50, 200, 100, [box('a', 0, 0, 50, 50, { rotation: 10 })], { rotation: 90 })]);
    expect(round(shapes)[1]).toEqual(['a', 200, 0, 50, 50, 100, 1]);
  });

  it('mirrors members of a flipped group, turning their own rotation the other way', () => {
    // flipH about x = 200: centre (125, 75) → (275, 75); rotation 30 → -30 (330).
    const shapes = citationShapes([group('g', 100, 50, 200, 100, [box('a', 0, 0, 50, 50, { rotation: 30 })], { flipH: true })]);
    expect(round(shapes)[1]).toEqual(['a', 250, 50, 50, 50, 330, 1]);
  });

  it('composes nested groups, inner first', () => {
    // Inner group (box 0,0 100×100 in the outer one) turned 90 about (150, 100); outer turned 90 about (200, 100).
    const inner = group('inner', 0, 0, 100, 100, [box('a', 0, 0, 20, 20)], { rotation: 90 });
    const shapes = citationShapes([group('outer', 100, 50, 200, 100, [inner], { rotation: 90 })]);
    // a's centre (110, 60) → inner: (190, 60) → outer: (240, 90).
    expect(round(shapes)[2]).toEqual(['a', 230, 80, 20, 20, 180, 2]);
  });
});

describe('SmartArt shapes (C3E)', () => {
  it('cites the stored drawing’s shapes by modelId, in slide px, without clashing with the slide’s ids', async () => {
    const { parsePptx } = await import('@anypreview/core');
    const { DeckBuilder } = await import('../../../tests/visual/fixtures/pptx');
    const { findShape } = await import('../src/citations/slides');
    const bytes = new DeckBuilder()
      .slide([
        { id: 2, name: 'Title 1', x: 96, y: 27, w: 768, h: 81, text: 'Plan' },
        {
          id: 3,
          name: 'Diagram 2',
          x: 96,
          y: 162,
          w: 768,
          h: 270,
          smartArt: [
            { modelId: '{6A0C1E2B-0000-4000-8000-000000000001}', x: 120, y: 200, w: 200, h: 120, text: 'Gather' },
            { modelId: '{6A0C1E2B-0000-4000-8000-000000000002}', x: 380, y: 200, w: 200, h: 120, text: 'Build' },
          ],
        },
      ])
      .build();
    const slide = parsePptx(bytes).slides[0]!;
    const shapes = citationShapes(slide.elements);
    // 960 × 540 px deck: the parser's px are the slide's px.
    expect(shapes.map((s) => [s.id, s.name, Math.round(s.x), Math.round(s.y), Math.round(s.w), Math.round(s.h), s.depth])).toEqual([
      ['2', 'Title 1', 96, 27, 768, 81, 0],
      ['3', 'Diagram 2', 96, 162, 768, 270, 0],
      ['{6A0C1E2B-0000-4000-8000-000000000001}', undefined, 120, 200, 200, 120, 1],
      ['{6A0C1E2B-0000-4000-8000-000000000002}', undefined, 380, 200, 200, 120, 1],
    ]);
    // By modelId: braces and case don't matter; "0" (the drawing's cNvPr ids) finds nothing.
    expect(findShape(shapes, '6a0c1e2b-0000-4000-8000-000000000002')?.x).toBe(380);
    expect(findShape(shapes, '{6A0C1E2B-0000-4000-8000-000000000001}')?.x).toBe(120);
    expect(findShape(shapes, '#3')?.name).toBe('Diagram 2');
    expect(findShape(shapes, '0')).toBeUndefined();
    // Places count the slide's own shapes only: the diagram is one.
    expect(findShape(shapes, 1)?.name).toBe('Diagram 2');
    expect(findShape(shapes, 2)).toBeUndefined();
  });
});
