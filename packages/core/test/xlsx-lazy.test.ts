import { describe, expect, it } from 'vitest';
import { cellCount } from '../src/xlsx/cells';
import { strToU8, zipSync } from 'fflate';
import { OpcPackage } from '../src/ooxml/package';
import { openXlsx, parseXlsx } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';

const bytes = buildSampleXlsx() as Uint8Array;

describe('openXlsx', () => {
  it('lists every sheet without reading any, keeping names, states and tab colours', () => {
    const { workbook } = openXlsx(bytes);
    const full = parseXlsx(bytes);
    expect(workbook.sheets.map((s) => [s.name, s.state, s.tabColor, s.isChartSheet])).toEqual(full.sheets.map((s) => [s.name, s.state, s.tabColor, s.isChartSheet]));
    expect(workbook.sheets.every((s) => s.pending && cellCount(s.cells) === 0)).toBe(true);
    expect(workbook.styles).toEqual(full.styles);
  });

  it('reads one sheet on request, the same as parsing the whole workbook', () => {
    const reader = openXlsx(bytes);
    const full = parseXlsx(bytes);
    const i = full.sheets.findIndex((s) => s.name === 'Data');
    const { sheet, media } = reader.readSheet(i);
    expect(sheet).toEqual(full.sheets[i]);
    expect(sheet.pending).toBeUndefined();
    expect(reader.workbook.sheets[i]).toBe(sheet);
    expect(media.size).toBe(0);
    // Other sheets are still placeholders; reading again returns the same sheet.
    expect(reader.workbook.sheets.filter((s) => s.pending)).toHaveLength(full.sheets.length - 1);
    expect(reader.readSheet(i).sheet).toBe(sheet);
  });

  it('reads every sheet to the same model parseXlsx returns', () => {
    const reader = openXlsx(bytes);
    reader.workbook.sheets.forEach((_, i) => reader.readSheet(i));
    expect(reader.workbook).toEqual(parseXlsx(bytes));
  });

  it('rejects a sheet index that does not exist', () => {
    expect(() => openXlsx(bytes).readSheet(99)).toThrow(RangeError);
  });
});

describe('OpcPackage', () => {
  // Text that does not compress much, so the part spans many deflate blocks.
  let seed = 7;
  const noise = Array.from({ length: 100_000 }, () => String.fromCharCode(97 + ((seed = (seed * 48271) % 2147483647) % 26))).join('');
  const zip = zipSync({ 'a.xml': strToU8(`<a>${noise}</a>`), 'B/c.xml': strToU8('<c/>') });

  it('finds parts case-insensitively and inflates them on demand', () => {
    const pkg = new OpcPackage(zip);
    expect(pkg.names().sort()).toEqual(['B/c.xml', 'a.xml']);
    expect(pkg.text('b/C.xml')).toBe('<c/>');
    expect(pkg.has('missing.xml')).toBe(false);
    expect(pkg.bytes('missing.xml')).toBeUndefined();
  });

  it('reads the head of a part without the rest', () => {
    const head = new OpcPackage(zip).head('a.xml', 100)!;
    expect(head.startsWith(`<a>${noise.slice(0, 20)}`)).toBe(true);
    expect(head.length).toBeGreaterThanOrEqual(100);
    expect(head.length).toBeLessThan(100_000);
  });
});
