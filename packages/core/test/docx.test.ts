import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect, parseDocx, type Block, type Inline, type Paragraph, type Table } from '../src';
import { formatNumber, mapSymbolChar } from '../src/docx/numbering';
// @ts-expect-error -- plain JS module without types
import { buildReviewDocx, buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const bytes = buildSampleDocx({ chartPng: png, photoPng: png }) as Uint8Array;
const doc = parseDocx(bytes);
const [s1, s2] = doc.sections;

const paragraphs = (blocks: Block[]) => blocks.filter((b): b is Paragraph => b.type === 'paragraph');
const text = (inlines: Inline[]): string =>
  inlines.map((i) => (i.type === 'text' ? i.text : i.type === 'link' ? text(i.children) : i.type === 'tab' ? '\t' : '')).join('');
const find = (blocks: Block[], needle: string) => paragraphs(blocks).find((p) => text(p.inlines).includes(needle))!;
const heading = (blocks: Block[], title: string) => paragraphs(blocks).find((p) => p.headingLevel && text(p.inlines) === title)!;

describe('parseDocx: structure', () => {
  it('is detected as docx', () => {
    expect(detect({ bytes }).kind).toBe('docx');
  });

  it('splits sections with their page setup', () => {
    expect(doc.sections).toHaveLength(2);
    expect(s1!.page).toMatchObject({ width: 816, height: 1056, marginTop: 96, marginLeft: 96, headerDistance: 48 });
    expect(s2!.page).toMatchObject({ width: 1056, height: 816, marginLeft: 72 });
    expect(s2!.startsNewPage).toBe(true);
  });

  it('turns explicit page breaks into blocks', () => {
    expect(s1!.blocks.some((b) => b.type === 'pageBreak')).toBe(true);
  });

  it('reads headers and footers, with PAGE / NUMPAGES fields', () => {
    expect(text(paragraphs(s1!.headers.default!)[0]!.inlines)).toBe('Project Phoenix\t\tQ2 2026 status report');
    expect(paragraphs(s1!.headers.default!)[0]!.style.tabs).toEqual([
      { pos: 312, align: 'center', leader: undefined },
      { pos: 624, align: 'right', leader: undefined },
    ]);
    const footer = paragraphs(s1!.footers.default!)[0]!;
    expect(footer.inlines.map((i) => (i.type === 'field' ? `{${i.field}}` : i.type === 'text' ? i.text : ''))).toEqual(['Page ', '{page}', ' of ', '{pages}']);
    // The landscape section inherits them.
    expect(s2!.headers.default).toBe(s1!.headers.default);
  });

  it('reads the default tab stop', () => {
    expect(doc.defaultTabStop).toBe(96);
  });
});

describe('parseDocx: styles', () => {
  it('resolves style inheritance, theme fonts and theme colours', () => {
    const title = find(s1!.blocks, 'Project Phoenix');
    expect(title.inlines[0]).toMatchObject({ style: { fontFamily: 'Calibri Light', size: 28 } });
    const h1 = heading(s1!.blocks, 'Summary');
    expect(h1.headingLevel).toBe(1);
    expect(h1.keepNext).toBe(true);
    // accent1 with themeShade BF: Word itself stores 2F5496 for this.
    expect(h1.inlines[0]).toMatchObject({ style: { size: 16, color: '#2f5496' } });
    const h2 = heading(s1!.blocks, 'Highlights');
    // Heading 2 is based on Heading 1: inherits the colour, overrides the size.
    expect(h2.headingLevel).toBe(2);
    expect(h2.inlines[0]).toMatchObject({ style: { size: 13, color: '#2f5496' } });
  });

  it('applies document defaults: Calibri 11pt, 8pt after, 1.08 lines', () => {
    const body = find(s1!.blocks, 'Read more at');
    expect(body.inlines[0]).toMatchObject({ style: { fontFamily: 'Calibri', size: 11 } });
    expect(body.style.spaceAfter).toBeCloseTo(10.67, 1);
    expect(body.style.line).toEqual({ rule: 'auto', multiple: 259 / 240 });
  });

  it('reads run formatting', () => {
    const p = find(s1!.blocks, 'This report was generated');
    const style = (t: string) => (p.inlines.find((i) => i.type === 'text' && i.text === t) as { style: object }).style;
    expect(style('doc-preview')).toMatchObject({ bold: true });
    expect(style('italic')).toMatchObject({ italic: true });
    expect(style('underlined')).toMatchObject({ underline: 'single' });
    expect(style('struck')).toMatchObject({ strike: true });
    expect(style('coloured')).toMatchObject({ color: '#c00000' });
    expect(style('highlighted')).toMatchObject({ highlight: '#ffff00' });
    expect(style('Small Caps')).toMatchObject({ smallCaps: true });
    expect(style('Georgia')).toMatchObject({ fontFamily: 'Georgia' });
    expect(p.style.align).toBe('justify');
  });

  it('reads paragraph borders and shading', () => {
    const p = find(s1!.blocks, 'Shaded paragraph');
    expect(p.style.shading).toBe('#fbe4d5');
    expect(p.style.borders?.top).toMatchObject({ style: 'solid', color: '#ed7d31' });
  });
});

describe('parseDocx: tab stops and pagination hints', () => {
  it('reads tab stops with leaders from styles, and decimal tabs from direct formatting', () => {
    const toc = find(s1!.blocks, 'Appendix: landscape');
    expect(toc.style.tabs).toEqual([{ pos: 9350 / 15, align: 'right', leader: 'dot' }]);
    expect(find(s1!.blocks, 'Licences').style.tabs).toEqual([{ pos: 288, align: 'decimal', leader: undefined }]);
  });

  it('inherits widow control from the Normal style', () => {
    expect(find(s1!.blocks, 'Read more at').style.widowControl).toBe(true);
  });

  it('clears inherited tab stops', async () => {
    const { mergeParaProps, finalizeParagraph } = await import('../src/docx/props');
    const merged = mergeParaProps(
      { tabs: [{ pos: 100, align: 'left' }, { pos: 200, align: 'right' }] },
      { tabs: [{ pos: 100, align: 'clear' }, { pos: 50, align: 'center' }] },
    );
    expect(finalizeParagraph(merged).tabs).toEqual([
      { pos: 50, align: 'center' },
      { pos: 200, align: 'right' },
    ]);
  });
});

describe('parseDocx: lists', () => {
  it('numbers multi-level lists and maps Symbol bullets', () => {
    const markers = paragraphs(s1!.blocks).filter((p) => p.marker).map((p) => p.marker!.text);
    expect(markers).toEqual(['•', 'o', '▪', '•', '•', '1.', '1.1.', '1.2.', 'a)', 'b)', '2.', '2.1.']);
  });

  it('applies list indentation and drops spacing between list items', () => {
    const item = find(s1!.blocks, 'No uploads');
    expect(item.style).toMatchObject({ indentLeft: 96, firstLine: -24 });
    const first = find(s1!.blocks, 'Word, Excel and PDF');
    expect(first.style.spaceAfter).toBe(0);
  });
});

describe('parseDocx: tables', () => {
  const table = s1!.blocks.find((b): b is Table => b.type === 'table')!;

  it('reads the grid and merges', () => {
    expect(table.columns.map(Math.round)).toEqual([173, 100, 87, 87, 111]);
    expect(table.rows).toHaveLength(6);
    expect(table.rows[0]!.header).toBe(true);
    expect(table.rows[3]!.cells[1]!.rowSpan).toBe(2);
    expect(table.rows[4]!.cells).toHaveLength(4);
  });

  it('applies conditional table style formatting', () => {
    const headerCell = table.rows[0]!.cells[0]!;
    expect(headerCell.shading).toBe('#4472c4');
    expect((paragraphs(headerCell.blocks)[0]!.inlines[0] as { style: object }).style).toMatchObject({ bold: true, color: '#ffffff' });
    // Banded rows: first data row is band 1 (accent1 with themeFillTint 33 = D9E2F3, as Word stores it).
    expect(table.rows[1]!.cells[2]!.shading).toBe('#d9e2f3');
    expect(table.rows[2]!.cells[2]!.shading).toBeUndefined();
    // First column is bold; last row gets the double top border.
    expect((paragraphs(table.rows[2]!.cells[0]!.blocks)[0]!.inlines[0] as { style: object }).style).toMatchObject({ bold: true });
    expect(table.rows[5]!.cells[0]!.borders.top?.style).toBe('double');
    // Cell paragraphs use the table style's tighter spacing.
    expect(paragraphs(table.rows[1]!.cells[0]!.blocks)[0]!.style.spaceAfter).toBe(0);
  });
});

describe('parseDocx: inline content', () => {
  it('reads hyperlinks, bookmarks and footnotes', () => {
    const p = find(s1!.blocks, 'Read more at');
    const links = p.inlines.filter((i) => i.type === 'link');
    expect(links.map((l) => (l as { href: string }).href)).toEqual(['https://example.com/', '#details']);
    expect(heading(s1!.blocks, 'Details').anchors).toEqual(['details']);
    expect(heading(s1!.blocks, 'Summary').anchors).toEqual(['summary']);
    expect(doc.notes).toHaveLength(2);
    expect(doc.notes[0]!.label).toBe('1');
    expect(text(paragraphs(doc.notes[0]!.blocks)[0]!.inlines)).toContain('bottom of the page');
  });

  it('reads inline and floating images', () => {
    const images = paragraphs(s1!.blocks).flatMap((p) => p.inlines.filter((i) => i.type === 'image'));
    expect(images.map((i) => [(i as { wrap: string }).wrap, Math.round((i as { width: number }).width)])).toEqual([
      ['inline', 480],
      ['right', 240],
    ]);
    expect(doc.media.get('word/media/chart.png')?.mime).toBe('image/png');
  });

  it('keeps tabs and manual line breaks', () => {
    expect(find(s1!.blocks, 'Columns line up').inlines.filter((i) => i.type === 'tab')).toHaveLength(3);
    expect(find(s1!.blocks, 'Line one').inlines.some((i) => i.type === 'break')).toBe(true);
  });
});

describe('parseDocx: robustness', () => {
  it('flattens absurdly deep table nesting instead of overflowing the stack', async () => {
    const { strToU8, zipSync } = await import('fflate');
    const depth = 3000;
    const inner = '<w:p><w:r><w:t>deepest</w:t></w:r></w:p>';
    let body = inner;
    for (let i = 0; i < depth; i++) body = `<w:tbl><w:tr><w:tc>${body}</w:tc></w:tr></w:tbl>`;
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    const file = zipSync({
      '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/document.xml': strToU8(`<w:document ${W}><w:body>${body}</w:body></w:document>`),
    });
    const parsed = parseDocx(file);
    expect(parsed.unsupported.some((u) => u.includes('nested'))).toBe(true);
    const json = JSON.stringify(parsed.sections[0]!.blocks, (_k, v) => (v instanceof Map ? undefined : v));
    expect(json).toContain('deepest');
  });
});

describe('numbering helpers', () => {
  it.each([
    [4, 'upperRoman', 'IV'],
    [27, 'lowerLetter', 'aa'],
    [3, 'ordinal', '3rd'],
    [7, 'decimalZero', '07'],
  ])('%d as %s → %s', (n, f, expected) => expect(formatNumber(n, f)).toBe(expected));

  it('maps Wingdings / Symbol bullets', () => {
    expect(mapSymbolChar('')).toBe('•▪➢');
  });
});

const textutilDocx = join(import.meta.dirname, '../../../apps/demo/public/samples/textutil.docx');
describe.skipIf(!existsSync(textutilDocx))('a DOCX written by macOS textutil', () => {
  it('parses headings and its non-standard hanging indents', () => {
    const d = parseDocx(new Uint8Array(readFileSync(textutilDocx)));
    const blocks = paragraphs(d.sections.flatMap((s) => s.blocks));
    expect(text(blocks[0]!.inlines)).toBe('Quarterly report');
    expect(blocks[0]!.inlines[0]).toMatchObject({ style: { fontFamily: 'Times', size: 24, bold: true } });
    const bullet = blocks.find((p) => text(p.inlines).includes('Revenue'))!;
    expect(bullet.style).toMatchObject({ indentLeft: 48, firstLine: -48 });
  });
});

describe('review sample: columns, comments, SmartArt', () => {
  const review = parseDocx(buildReviewDocx() as Uint8Array);
  const load = async () => review;

  it('reads column settings per section', async () => {
    const doc = await load();
    const cols = doc.sections.map((s) => [s.page.columns, s.page.columnSeparator, Math.round(s.page.columnGap)]);
    expect(cols).toEqual([
      [1, false, 48],
      [2, true, 48],
      [3, false, 24],
      [1, false, 48],
    ]);
    expect(doc.sections.slice(1).every((s) => !s.startsNewPage)).toBe(true);
    expect(doc.unsupported).toEqual([]);
  });

  it('turns column breaks into column-break blocks', async () => {
    const doc = await load();
    const breaks = doc.sections[2]!.blocks.filter((b) => b.type === 'pageBreak');
    expect(breaks).toEqual([
      { type: 'pageBreak', column: true },
      { type: 'pageBreak', column: true },
    ]);
  });

  it('reads comments with replies and resolved state, and marks the commented text', async () => {
    const doc = await load();
    expect(doc.comments.map((c) => [c.id, c.author, c.parentId, !!c.done])).toEqual([
      ['0', 'Sam Analyst', undefined, false],
      ['1', 'Dana Reviewer', '0', false],
      ['2', 'Lee Finance', undefined, false],
      ['3', 'Sam Analyst', undefined, true],
    ]);
    const para = doc.sections[0]!.blocks[2] as Extract<(typeof doc.sections)[0]['blocks'][0], { type: 'paragraph' }>;
    const tinted = para.inlines.filter((i) => i.type === 'text' && i.comments).map((i) => (i.type === 'text' ? [i.text, i.comments] : null));
    expect(tinted).toEqual([
      ['The launch date moved to early December', ['0', '1']],
      ['Budget is unchanged.', ['2']],
    ]);
    expect(para.inlines.filter((i) => i.type === 'commentRef').map((i) => (i.type === 'commentRef' ? i.id : ''))).toEqual(['0', '1', '2']);
  });

  it('draws SmartArt from its stored drawing', async () => {
    const doc = await load();
    const para = doc.sections[0]!.blocks[3] as Extract<(typeof doc.sections)[0]['blocks'][0], { type: 'paragraph' }>;
    const drawing = para.inlines.find((i) => i.type === 'drawing');
    expect(drawing?.type).toBe('drawing');
    if (drawing?.type !== 'drawing') return;
    expect(drawing.elements).toHaveLength(5);
    const texts = drawing.elements.map((e) => (e.type === 'shape' ? e.text?.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('') : undefined));
    expect(texts.filter(Boolean)).toEqual(['Draft', 'Review', 'Publish']);
  });
});
