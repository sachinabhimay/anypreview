import { describe, expect, it } from 'vitest';
import { customGeometry, detect, parsePptx, parseXml, presetGeometry, resolveDrawingColor, type ShapeElement, type SlideElement } from '../src';
import { autoNumber } from '../src/pptx/text';
// @ts-expect-error -- plain JS module without types
import { buildMediaPptx, buildSamplePptx } from '../../../apps/demo/scripts/pptx-sample.mjs';

const bytes = buildSamplePptx({ photoPng: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }) as Uint8Array;
const pres = parsePptx(bytes);
const slide = (n: number) => pres.slides[n - 1]!;
const named = (n: number, name: string) => slide(n).elements.find((e) => (e as ShapeElement).name === name) as ShapeElement;
const runText = (e: SlideElement | undefined) => (e as ShapeElement).text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')) ?? [];

describe('parsePptx: presentation', () => {
  it('is detected as pptx', () => {
    expect(detect({ bytes }).kind).toBe('pptx');
  });

  it('reads slide size and slides in order', () => {
    expect([pres.width, pres.height]).toEqual([1280, 720]);
    expect(pres.slides.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(slide(6).hidden).toBe(true);
  });

  it('reads backgrounds: slide gradient, master theme reference', () => {
    expect(slide(1).background).toMatchObject({ type: 'gradient', angle: 180 });
    expect(slide(2).background).toEqual({ type: 'solid', color: '#ffffff' });
  });

  it('reads speaker notes', () => {
    expect(slide(5).notes).toContain('scaled to half size');
  });
});

describe('parsePptx: inheritance', () => {
  it('draws master decorations on every slide', () => {
    for (const s of pres.slides) expect((s.elements[0] as ShapeElement).name).toBe('Accent bar');
  });

  it('inherits placeholder position and text style from layout and master', () => {
    const title = named(1, 'Title 1');
    // Position comes from the title layout; size 54pt from the layout's list style; colour tx2 and
    // the major font from the master title style; bold from the run.
    expect([Math.round(title.x), Math.round(title.y), Math.round(title.w)]).toEqual([160, 200, 960]);
    expect(title.text!.anchor).toBe('bottom');
    expect(title.text!.paragraphs[0]).toMatchObject({ align: 'center' });
    expect(title.text!.paragraphs[0]!.runs[0]).toMatchObject({ size: 54, color: '#1f2a44', font: 'Calibri Light', bold: true });
    const subtitle = named(1, 'Subtitle 2');
    expect(subtitle.text!.paragraphs[0]!.runs[0]).toMatchObject({ size: 24, color: '#595959' });
    expect(subtitle.text!.paragraphs[0]!.bullet).toBeUndefined();
  });

  it('takes body bullets and levels from the master body style', () => {
    const body = named(2, 'Content 2');
    const paras = body.text!.paragraphs;
    expect(paras.map((p) => p.bullet?.text)).toEqual(['•', '–', '–', '•', '•', '1.', '2.']);
    expect(paras.map((p) => p.runs[0]!.size)).toEqual([24, 20, 20, 18, 24, 24, 24]);
    expect(paras[1]).toMatchObject({ level: 1, marginLeft: 72, indent: -24 });
    expect(paras[4]!.runs.find((r) => r.text === '0.6 s')).toMatchObject({ bold: true, color: '#21a179' });
  });

  it('fills slide numbers', () => {
    expect(runText(named(3, 'Slide Number'))).toEqual(['3']);
    expect(named(3, 'Slide Number').text!.paragraphs[0]).toMatchObject({ align: 'right' });
  });
});

describe('parsePptx: shapes', () => {
  it('resolves theme style references for fill, line and text colour', () => {
    const rounded = named(3, 'Rounded');
    expect(rounded.fill).toEqual({ type: 'solid', color: '#2f6fde' });
    expect(rounded.line).toMatchObject({ color: '#18386f' });
    expect(rounded.text!.paragraphs[0]!.runs[0]!.color).toBe('#ffffff');
  });

  it('reads transforms, gradients, transparency, dashes and arrowheads', () => {
    expect(named(3, 'Star')).toMatchObject({ rotation: 15 });
    expect(named(3, 'Arrow')).toMatchObject({ flipH: true });
    expect(named(3, 'Gradient').fill).toMatchObject({ type: 'gradient', angle: 90, stops: [{ color: '#8e5cd9' }, { color: '#e0457b' }] });
    expect(named(3, 'Wave').fill).toEqual({ type: 'solid', color: 'rgba(33, 161, 121, 0.7)' });
    expect(named(3, 'Connector').line).toMatchObject({ width: 3, dash: [4, 3], tail: { type: 'triangle' } });
    expect(named(3, 'Chevron').fill).toEqual({ type: 'solid', color: '#82a9eb' });
    expect(named(3, 'Shadowed').shadow).toMatchObject({ blur: 8 });
  });

  it('reads hyperlinks on runs, including jumps to other slides', () => {
    const tb = named(3, 'Text box').text!.paragraphs[0]!.runs;
    expect(tb.find((r) => r.text === 'a link')?.link).toBe('https://example.com/');
    expect(named(5, 'Back link').text!.paragraphs[0]!.runs[0]!.link).toBe('#slide-1');
  });

  it('scales group children into the group box', () => {
    const group = slide(5).elements.find((e) => e.type === 'group')!;
    expect(group.type === 'group' && group.children.map((c) => [Math.round(c.x), Math.round(c.w), Math.round(c.h)])).toEqual([
      [0, 160, 200],
      [187, 160, 200],
      [373, 160, 200],
    ]);
  });

  it('reads charts', () => {
    expect(slide(5).elements.find((e) => e.type === 'chart')).toMatchObject({ type: 'chart' });
    expect(pres.unsupported).not.toContain('charts');
  });
});

describe('parsePptx: pictures and tables', () => {
  it('reads cropping and a rounded frame', () => {
    const pic = slide(4).elements.find((e) => e.type === 'picture')!;
    expect(pic).toMatchObject({ type: 'picture', src: 'ppt/media/photo.png', alt: 'A sunny landscape', crop: { l: 0.1, r: 0.1, t: 0, b: 0 } });
    expect(pic.type === 'picture' && pic.path?.[0]!.d.startsWith('M')).toBe(true);
  });

  it("applies PowerPoint's default table style", () => {
    const table = slide(4).elements.find((e) => e.type === 'table')!;
    if (table.type !== 'table') throw new Error('no table');
    expect(table.columns.map(Math.round)).toEqual([200, 200, 187]);
    const header = table.rows[0]!.cells[0]!;
    expect(header.fill).toEqual({ type: 'solid', color: '#2f6fde' });
    expect(header.text.paragraphs[0]!.runs[0]).toMatchObject({ bold: true, color: '#ffffff' });
    expect(table.rows[1]!.cells[0]!.fill).toEqual({ type: 'solid', color: '#acc5f2' });
    expect(table.rows[2]!.cells[0]!.fill).toEqual({ type: 'solid', color: '#d5e2f8' });
    expect(table.rows[1]!.cells[0]!.borders.b).toMatchObject({ color: '#ffffff' });
  });
});

describe('DrawingML colours', () => {
  const ctx = { scheme: { accent1: '4472C4', dk1: '000000', lt1: 'FFFFFF' }, clrMap: { tx1: 'dk1', bg1: 'lt1' } };
  const c = (xml: string) => resolveDrawingColor(parseXml(xml), ctx);
  it.each([
    ['<a:srgbClr val="FF0000"/>', '#ff0000'],
    ['<a:schemeClr val="accent1"/>', '#4472c4'],
    ['<a:schemeClr val="tx1"/>', '#000000'],
    ['<a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr>', '#2f5597'],
    ['<a:schemeClr val="accent1"><a:lumMod val="20000"/><a:lumOff val="80000"/></a:schemeClr>', '#dae3f3'],
    ['<a:schemeClr val="bg1"><a:lumMod val="85000"/></a:schemeClr>', '#d9d9d9'],
    ['<a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr>', 'rgba(0, 0, 0, 0.5)'],
    ['<a:prstClr val="black"/>', '#000000'],
    ['<a:sysClr val="window" lastClr="FFFFFF"/>', '#ffffff'],
  ])('%s → %s', (xml, expected) => expect(c(xml)).toBe(expected));
});

describe('geometry', () => {
  it('generates preset shapes with adjust values', () => {
    expect(presetGeometry('rect', 100, 50)![0]!.d).toBe('M0 0 L100 0 L100 50 L0 50 Z');
    expect(presetGeometry('triangle', 100, 50)![0]!.d).toBe('M50 0 L100 50 L0 50 Z');
    const av = parseXml('<a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst>');
    expect(presetGeometry('triangle', 100, 50, av)![0]!.d).toBe('M25 0 L100 50 L0 50 Z');
    expect(presetGeometry('line', 10, 10)![0]).toMatchObject({ fill: false, stroke: true });
    expect(presetGeometry('nonexistent', 10, 10)).toBeUndefined();
  });

  it('evaluates custom geometry with guides and arcs', () => {
    const geom = parseXml(`<a:custGeom><a:gdLst><a:gd name="half" fmla="*/ w 1 2"/></a:gdLst><a:pathLst>
      <a:path><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="half" y="h"/></a:lnTo><a:arcTo wR="10" hR="10" stAng="0" swAng="5400000"/><a:close/></a:path>
      <a:path fill="none" w="2" h="2"><a:moveTo><a:pt x="0" y="1"/></a:moveTo><a:lnTo><a:pt x="2" y="1"/></a:lnTo></a:path></a:pathLst></a:custGeom>`);
    const [a, b] = customGeometry(geom, 200, 100);
    expect(a!.d).toBe('M0 0 L100 100 A10 10 0 0 1 90 110 Z');
    expect(b).toEqual({ d: 'M0 50 L200 50', fill: false, stroke: true });
  });
});

describe('auto numbering', () => {
  it.each([
    ['arabicPeriod', 3, '3.'],
    ['alphaLcParenR', 2, 'b)'],
    ['romanUcPeriod', 4, 'IV.'],
    ['alphaUcParenBoth', 27, '(AA)'],
  ])('%s #%d → %s', (scheme, n, expected) => expect(autoNumber(scheme, n)).toBe(expected));
});

describe('slide titles', () => {
  it('takes each slide title from its title placeholder', () => {
    const titles = pres.slides.map((s) => s.title);
    expect(titles[0]).toBe('Project Phoenix');
    expect(titles[1]).toBe('What we shipped');
    expect(titles.every((t) => t === undefined || !/\s{2,}|\n/.test(t))).toBe(true);
  });
});

describe('media and transitions', () => {
  const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const deck = parsePptx(buildMediaPptx({ posterPng: png, wav }) as Uint8Array);
  const loadDeck = async () => deck;

  it('reads transitions, preferring a known 2010 effect or else its fallback', async () => {
    const deck = await loadDeck();
    expect(deck.slides.map((s) => s.transition)).toEqual([
      { type: 'fade', dir: undefined, durationMs: 750 },
      { type: 'push', dir: 'u', durationMs: 500 },
      { type: 'wipe', dir: 'r', durationMs: 1000 },
    ]);
  });

  it('attaches embedded audio to its picture', async () => {
    const deck = await loadDeck();
    const pic = deck.slides[0]!.elements.find((e) => e.type === 'picture');
    expect(pic?.type === 'picture' && pic.media).toEqual({ kind: 'audio', src: 'ppt/media/tone.wav', mime: 'audio/wav' });
    expect(deck.media.get('ppt/media/tone.wav')?.bytes).toEqual(wav);
    expect(deck.unsupported).toEqual([]);
  });
});

describe('shape ids and names (for citations of a shape)', () => {
  const pres = parsePptx(buildSamplePptx());
  const own = (n: number) => pres.slides[n - 1]!.elements.filter((e) => !e.inherited);
  it('carries each shape’s cNvPr id and name', () => {
    expect(own(1).map((e) => [e.shapeId, e.shapeName])).toEqual([
      ['2', 'Title 1'],
      ['3', 'Subtitle 2'],
    ]);
    // Tables and groups too.
    expect(own(4).map((e) => [e.type, e.shapeName])).toEqual([
      ['shape', 'Title 1'],
      ['table', 'Table'],
      ['shape', 'Slide Number'],
    ]);
    const group = own(5).find((e) => e.type === 'group');
    expect(group?.shapeName).toBe('Group');
    expect(group?.type === 'group' && group.children.every((c) => c.shapeId !== undefined)).toBe(true);
  });
  it('marks what the master and layout draw as inherited', () => {
    const slide = pres.slides[1]!;
    const inherited = slide.elements.filter((e) => e.inherited);
    expect(inherited.length).toBeGreaterThan(0);
    // Inherited elements come first, in drawing order.
    expect(slide.elements.findIndex((e) => !e.inherited)).toBe(inherited.length);
  });
});
