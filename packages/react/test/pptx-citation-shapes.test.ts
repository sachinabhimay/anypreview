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
