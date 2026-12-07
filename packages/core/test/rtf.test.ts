import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect, isRtf, parseRtf, type Block, type DocxDocument, type Inline, type Paragraph, type Table } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildRichRtf } from '../../../apps/demo/scripts/rtf-sample.mjs';

const rtf = (s: string) => parseRtf(new TextEncoder().encode(s));
const doc1 = (body: string, head = '{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red255\\green0\\blue0;}') => rtf(`{\\rtf1\\ansi${head}${body}}`);

const inlineText = (inlines: Inline[]): string =>
  inlines
    .map((i) => (i.type === 'text' ? i.text : i.type === 'link' ? inlineText(i.children) : i.type === 'tab' ? '\t' : i.type === 'break' ? '\n' : ''))
    .join('');
const paragraphs = (blocks: Block[]): Paragraph[] => blocks.flatMap((b) => (b.type === 'paragraph' ? [b] : b.type === 'table' ? b.rows.flatMap((r) => r.cells.flatMap((c) => paragraphs(c.blocks))) : []));
const allParagraphs = (d: DocxDocument) => d.sections.flatMap((s) => paragraphs(s.blocks));
const texts = (d: DocxDocument) => allParagraphs(d).map((p) => inlineText(p.inlines));
const find = (d: DocxDocument, start: string) => allParagraphs(d).find((p) => inlineText(p.inlines).startsWith(start))!;
const runs = (p: Paragraph) => p.inlines.filter((i) => i.type === 'text');

// A 1×1 PNG.
const PNG = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a0ce7e4e0000000049454e44ae426082', 'hex'));

describe('RTF sample', () => {
  const bytes = buildRichRtf({ png: PNG, pngWidth: 600, pngHeight: 300 }) as Uint8Array;
  const doc = parseRtf(bytes);
  const section = doc.sections[0]!;

  it('is detected as RTF', () => {
    expect(isRtf(bytes)).toBe(true);
    expect(detect({ bytes }).kind).toBe('rtf');
  });

  it('reads page size and margins in px', () => {
    expect(section.page).toMatchObject({ width: 816, height: 1056, marginLeft: 96, marginRight: 96, marginTop: 96 });
    expect(section.page.headerDistance).toBeCloseTo(47.2);
  });

  it('reads headings from outline levels and the style sheet', () => {
    const title = find(doc, 'Rich Text Format sample');
    expect(title.headingLevel).toBe(1);
    expect(title.anchors).toEqual(['top']);
    expect(runs(title)[0]!.style).toMatchObject({ fontFamily: 'Arial', size: 20, bold: true, color: '#1f4e79' });
    expect(find(doc, 'Lists').headingLevel).toBe(2);
  });

  it('reads character formatting', () => {
    const p = find(doc, 'This document is');
    const style = (text: string) => runs(p).find((r) => r.text === text)!.style;
    expect(style('bold')).toMatchObject({ bold: true, fontFamily: 'Times New Roman', size: 11 });
    expect(style('italic').italic).toBe(true);
    expect(style('underline').underline).toBe('single');
    expect(style('double').underline).toBe('double');
    expect(style('wavy').underline).toBe('wavy');
    expect(style('strikethrough').strike).toBe(true);
    expect(style('red text').color).toBe('#c00000');
    expect(style('highlighted').highlight).toBe('#ffff00');
    expect(style('shaded').shading).toBe('#ddebf7');
    expect(style('Small Caps').smallCaps).toBe(true);
    expect(style('2').vertAlign).toBe('subscript');
    expect(style('monospace').fontFamily).toBe('Courier New');
    expect(style('large Arial')).toMatchObject({ fontFamily: 'Arial', size: 15, color: '#0070c0' });
    expect(style('small').size).toBe(8);
  });

  it('reads paragraph alignment, indents, spacing, shading, borders and tabs', () => {
    expect(find(doc, 'Centred').style.align).toBe('center');
    expect(find(doc, 'Right-aligned').style.align).toBe('right');
    const justified = find(doc, 'Justified');
    expect(justified.style).toMatchObject({ align: 'justify', firstLine: 24, spaceAfter: 160 / 15, line: { rule: 'auto', multiple: 276 / 240 } });
    const quote = find(doc, 'A quotation');
    expect(quote.style).toMatchObject({ indentLeft: 48, indentRight: 48, shading: '#f2f2f2' });
    expect(quote.style.borders?.left).toMatchObject({ style: 'solid', color: '#0070c0' });
    expect(quote.style.borders?.top).toBeUndefined();
    expect(find(doc, 'Dotted leader').style.tabs).toEqual([{ pos: 624, align: 'right', leader: 'dot' }]);
  });

  it('reads list markers from \\listtext, the list table and \\pn', () => {
    const markers = allParagraphs(doc)
      .filter((p) => p.marker)
      .map((p) => [p.marker!.text, inlineText(p.inlines).split(' ')[0]]);
    expect(markers).toEqual([
      ['•', 'Bullets'],
      ['o', 'a'],
      ['•', 'and'],
      ['1.', 'Numbered'],
      ['a)', 'with'],
      ['b)', 'counting'],
      ['2.', 'then'],
      ['I.', 'Word'],
      ['II.', 'a'],
      ['•', 'and'],
    ]);
    expect(find(doc, 'Bullets').style).toMatchObject({ indentLeft: 48, firstLine: -24 });
    // \listtext text is not part of the paragraph.
    expect(inlineText(find(doc, 'Bullets').inlines)).toBe('Bullets from a Word 97 list table');
  });

  it('reads tables with merged cells, shading and borders', () => {
    const table = section.blocks.find((b): b is Table => b.type === 'table')!;
    expect(table.columns.map(Math.round)).toEqual([156, 150, 150, 168]);
    expect(table.rows).toHaveLength(5);
    const [head, sub, north, north2, south] = table.rows;
    expect(head!.header).toBe(true);
    expect(head!.height).toEqual({ px: 24, rule: 'atLeast' });
    expect(head!.cells.map((c) => [inlineText((c.blocks[0] as Paragraph).inlines), c.colSpan])).toEqual([['Region', 1], ['Sales', 2], ['Notes', 1]]);
    expect(head!.cells[0]!.shading).toBe('#1f4e79');
    expect(head!.cells[0]!.borders.top).toMatchObject({ style: 'solid', color: '#7f7f7f' });
    expect(head!.cells[0]!.vAlign).toBe('middle');
    expect(sub!.cells).toHaveLength(4);
    expect(north!.cells[0]!.rowSpan).toBe(2);
    expect(north!.cells[3]!.rowSpan).toBe(2);
    expect(north2!.cells.map((c) => inlineText((c.blocks[0] as Paragraph).inlines))).toEqual(['980', '1,010']);
    expect((south!.cells[1]!.blocks[0] as Paragraph).style.align).toBe('right');
  });

  it('reads PNG pictures with their display size', () => {
    const p = allParagraphs(doc).find((x) => x.inlines.some((i) => i.type === 'image'))!;
    const img = p.inlines.find((i) => i.type === 'image')!;
    expect(img).toMatchObject({ width: 480, height: 240, wrap: 'inline' });
    expect(doc.media.get(img.src)).toEqual({ bytes: PNG, mime: 'image/png' });
    // The \nonshppict fallback is not drawn as well.
    expect(doc.media.size).toBe(1);
  });

  it('reads hyperlink fields and internal links', () => {
    const links = find(doc, 'Visit').inlines.filter((i) => i.type === 'link');
    expect(links.map((l) => [l.href, inlineText(l.children)])).toEqual([
      ['https://github.com/sachinabhimay/anypreview', 'AnyPreview on GitHub'],
      ['#top', 'top of this document'],
    ]);
    expect((links[0]!.children[0] as { style: { underline?: string } }).style.underline).toBe('single');
  });

  it('decodes \\u, code pages and double-byte code pages', () => {
    expect(inlineText(find(doc, 'Greek').inlines)).toBe('Greek αβγ δέλτα, Chinese 中文, arrows → ⇒ and an emoji 😀 use \\u; curly “quotes”, an em dash — and café come from code page 1252.');
    expect(inlineText(find(doc, 'Cyrillic').inlines)).toBe("Cyrillic from \\'hh bytes in a code page 1251 font: Привет, мир!");
    expect(inlineText(find(doc, 'Japanese').inlines)).toBe('Japanese from Shift_JIS bytes: 日本語');
  });

  it('skips unknown ignorable destinations and document tables', () => {
    const all = texts(doc).join('\n');
    expect(all).not.toContain('must never appear');
    expect(all).not.toContain('AnyPreview RTF sample');
    expect(all).not.toContain('Times New Roman');
  });

  it('reads footnotes, headers and footers with page fields', () => {
    const ref = find(doc, 'This document is').inlines.find((i) => i.type === 'noteRef');
    expect(ref).toMatchObject({ kind: 'footnote', label: '1' });
    expect(doc.notes).toHaveLength(1);
    expect(inlineText((doc.notes[0]!.blocks[0] as Paragraph).inlines)).toBe('1 Footnotes are read from \\footnote groups.');
    expect(inlineText((section.headers.default![0] as Paragraph).inlines)).toBe('AnyPreview – RTF sample');
    const footer = section.footers.default![0] as Paragraph;
    expect(footer.style.align).toBe('center');
    expect(footer.inlines.filter((i) => i.type === 'field').map((f) => f.field)).toEqual(['page', 'pages']);
  });

  it('reports nothing unsupported', () => {
    expect(doc.unsupported).toEqual([]);
  });
});

describe('RTF reader', () => {
  it('skips \\uc fallback characters, including hex and multi-char ones', () => {
    expect(texts(doc1('\\uc2 A\\u8364 EUB\\uc1\\u233\\\'e9C\\par'))).toEqual(['A€B' + 'éC']);
  });

  it('keeps fallback skipping inside its group', () => {
    expect(texts(doc1('{\\u955}x\\par'))).toEqual(['λx']);
  });

  it('reads control symbols, specials and escaped braces', () => {
    expect(texts(doc1('a\\~b\\_c\\-d \\{e\\}\\\\f\\line g\\tab h\\par'))).toEqual(['a b‑cd {e}\\f\ng\th']);
  });

  it('treats a backslash before a line break as a paragraph mark', () => {
    expect(texts(doc1('one\\\ntwo\\\n'))).toEqual(['one', 'two']);
  });

  it('maps Symbol font bullets', () => {
    const d = doc1('{\\f3 \\\'b7}\\par', '{\\fonttbl{\\f3\\ftech\\fcharset2 Symbol;}}');
    expect(texts(d)).toEqual(['•']);
  });

  it('reads \\binN data without treating it as text', () => {
    const head = new TextEncoder().encode('{\\rtf1 {\\pict\\pngblip\\picwgoal150\\pichgoal150\\bin' + PNG.length + ' ');
    const tail = new TextEncoder().encode('}\\par}');
    const d = parseRtf(Uint8Array.from([...head, ...PNG, ...tail]));
    const img = allParagraphs(d)[0]!.inlines[0]!;
    expect(img).toMatchObject({ type: 'image', width: 10, height: 10 });
    expect(d.media.get((img as { src: string }).src)!.bytes).toEqual(PNG);
  });

  it('drops unsafe link targets but keeps their text', () => {
    const d = doc1('{\\field{\\*\\fldinst HYPERLINK "javascript:alert(1)"}{\\fldrslt click}}\\par');
    expect(allParagraphs(d)[0]!.inlines).toEqual([expect.objectContaining({ type: 'text', text: 'click' })]);
  });

  it('ignores control words that collide with object properties', () => {
    expect(texts(doc1('a\\constructor\\toString\\hasOwnProperty b\\par'))).toEqual(['ab']);
  });

  it('survives deep nesting and unbalanced braces', () => {
    expect(() => rtf(`{\\rtf1 ${'{'.repeat(5000)}deep${'}'.repeat(10)}`)).not.toThrow();
    expect(texts(rtf('{\\rtf1 unclosed {\\b bold'))).toEqual(['unclosed bold']);
  });

  it('splits sections and keeps continuous breaks', () => {
    const d = doc1('\\paperw11906\\paperh16838 one\\par\\sect\\sectd\\sbknone\\pgwsxn16838\\pghsxn11906 two\\par');
    expect(d.sections).toHaveLength(2);
    expect(d.sections[0]!.page.width).toBeCloseTo(793.7, 1);
    expect(d.sections[1]).toMatchObject({ startsNewPage: false, page: { width: expect.closeTo(1122.5, 1) } });
  });

  it('reads line spacing rules', () => {
    const d = doc1('\\pard\\sl-360 exact\\par\\pard\\sl360 least\\par\\pard\\sl480\\slmult1 double\\par');
    expect(allParagraphs(d).map((p) => p.style.line)).toEqual([{ rule: 'exact', px: 24 }, { rule: 'atLeast', px: 24 }, { rule: 'auto', multiple: 2 }]);
  });

  it('closes a table at the next ordinary paragraph', () => {
    const d = doc1('\\trowd\\cellx1440\\cellx2880\\pard\\intbl a\\cell b\\cell\\row\\pard after\\par');
    const blocks = d.sections[0]!.blocks;
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    expect((blocks[0] as Table).columns).toEqual([96, 96]);
  });

  it('rejects files that are not RTF', () => {
    expect(isRtf(new TextEncoder().encode('hello'))).toBe(false);
    expect(() => parseRtf(new TextEncoder().encode('hello'))).toThrow(/not an RTF/);
  });
});

describe('RTF from macOS textutil', () => {
  const file = join(import.meta.dirname, '../../../apps/demo/scripts/converted/textutil.rtf');
  it.skipIf(!existsSync(file))('reads Cocoa RTF: PostScript font names, list markers and the table', () => {
    const d = parseRtf(new Uint8Array(readFileSync(file)));
    const ps = allParagraphs(d);
    expect(ps[0]!.inlines[0]).toMatchObject({ text: 'Quarterly report', style: { fontFamily: 'Times', bold: true, size: 24 } });
    expect(ps.filter((p) => p.marker).map((p) => p.marker!.text)).toEqual(['•', '•']);
    const table = d.sections[0]!.blocks.find((b): b is Table => b.type === 'table')!;
    expect(table.rows.map((r) => r.cells.map((c) => inlineText((c.blocks[0] as Paragraph).inlines)))).toEqual([
      ['Region', 'Q1', 'Q2'],
      ['North', '120', '140'],
      ['South', '98', '101'],
    ]);
  });
});
