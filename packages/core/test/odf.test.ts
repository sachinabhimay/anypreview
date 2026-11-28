import { existsSync, readFileSync } from 'node:fs';
import { cellAt } from '../src/xlsx/cells';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect, parseCellRef, parseOdp, parseOds, parseOdt, type ShapeElement } from '../src';
import { lengthPx } from '../src/odf/common';
import { enhancedGeometry } from '../src/odf/geometry';
import { parseXml } from '../src/xml/parse';
// @ts-expect-error -- plain JS module without types
import { buildOdp, buildOds } from '../../../apps/demo/scripts/odf-sample.mjs';

describe('ODF basics', () => {
  it('converts lengths to px', () => {
    expect(lengthPx('2.54cm')).toBeCloseTo(96);
    expect(lengthPx('10mm')).toBeCloseTo(37.8, 1);
    expect(lengthPx('72pt')).toBe(96);
    expect(lengthPx('1in')).toBe(96);
  });

  it('evaluates enhanced geometry with equations and modifiers', () => {
    const geom = parseXml('<g viewBox="0 0 100 100" modifiers="25" enhanced-path="M 0 0 L ?f0 0 100 100 Z N"><equation formula="$0*2"/></g>');
    expect(enhancedGeometry(geom, 200, 100)).toEqual([{ d: 'M0 0 L100 0 L200 100 Z', fill: true, stroke: true }]);
  });
});

describe('ODS', () => {
  const bytes = buildOds() as Uint8Array;
  const wb = parseOds(bytes);
  const cell = (ref: string) => {
    const { row, col } = parseCellRef(ref)!;
    return cellAt(wb.sheets[0]!.cells, row, col);
  };

  it('is detected', () => expect(detect({ bytes }).kind).toBe('ods'));

  it('reads tables, values with display text, merges and widths', () => {
    expect(wb.sheets.map((s) => s.name)).toEqual(['Budget', 'Notes']);
    expect(cell('B3')).toMatchObject({ type: 'number', value: 1200, text: '$1,200.00' });
    expect(cell('D3')).toMatchObject({ type: 'number', text: '12.5%' });
    expect(cell('B6')).toMatchObject({ type: 'date', text: '21/11/2026' });
    expect(wb.sheets[0]!.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 3 }]);
    expect(wb.sheets[0]!.cols.get(0)?.width).toBeCloseTo(132.3, 0);
  });

  it('ignores a million repeated empty rows', () => {
    expect(wb.sheets[0]!.rowCount).toBe(6);
  });

  it('maps cell styles', () => {
    const s = wb.styles[cell('A1')!.style]!;
    expect(s.fill?.color).toBe('#2f6fde');
    expect(s.font).toMatchObject({ bold: true, size: 16, color: '#ffffff' });
    expect(s.align.horizontal).toBe('center');
  });
});

describe('ODP', () => {
  const pres = parseOdp(buildOdp() as Uint8Array);

  it('reads slides with size, master objects, titles, notes and transitions', () => {
    expect(Math.round(pres.width)).toBe(1058);
    expect(pres.slides.map((s) => s.title)).toEqual(['OpenDocument presentation', 'What maps where']);
    expect(pres.slides[1]!.notes).toBe('Speaker notes come across too.');
    expect(pres.slides[1]!.transition).toEqual({ type: 'fade', dir: undefined, durationMs: 750 });
    // The master's gradient bar appears on every slide.
    expect(pres.slides.every((s) => (s.elements[0] as ShapeElement).fill.type === 'gradient')).toBe(true);
  });

  it('draws custom shapes from their equations and keeps list bullets', () => {
    const star = pres.slides[0]!.elements.find((e) => e.type === 'shape' && (e as ShapeElement).fill.type === 'solid') as ShapeElement;
    expect(star.path[0]!.d).toMatch(/^M75\.59 0 L/);
    const body = pres.slides[1]!.elements.find((e) => e.type === 'shape' && (e as ShapeElement).text?.paragraphs.length === 3) as ShapeElement;
    expect(body.text!.paragraphs.map((p) => p.bullet?.text)).toEqual(['●', '●', '●']);
  });
});

const lo = join(import.meta.dirname, '../../../corpus/files/libreoffice');
describe.skipIf(!existsSync(lo))('LibreOffice files', () => {
  const load = (n: string) => new Uint8Array(readFileSync(join(lo, n)));

  it('reads list numbering with prefixes and suffixes', () => {
    const doc = parseOdt(load('listformat.odt'));
    const markers = doc.sections[0]!.blocks.flatMap((b) => (b.type === 'paragraph' && b.marker ? [b.marker.text] : []));
    expect(markers.slice(0, 2)).toEqual(['>1<', '>>1.1<<']);
  });

  it('splits sections at master-page changes', () => {
    expect(parseOdt(load('ooo321_stylepagenumber.odt')).sections.length).toBe(3);
  });

  it('reads merged cells and many shapes', () => {
    expect(parseOds(load('merged.ods')).sheets[0]!.merges.length).toBe(3);
    expect(parseOdp(load('preset-shapes-export.odp')).slides[0]!.elements.length).toBeGreaterThan(20);
  });
});
