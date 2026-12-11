import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DocNotSupportedError, docxText, extractText, parseDoc, type Block, type DocxDocument, type Paragraph, type Table } from '../src';
import { sprms } from '../src/doc/sprm';
import { applyChp, applyPap, defaultChp, defaultPap } from '../src/doc/props';

const root = join(import.meta.dirname, '../../..');
// LibreOffice's .doc of the demo report (apps/demo/scripts/make-samples.mjs), committed with the demo.
const sample = new Uint8Array(readFileSync(join(root, 'apps/demo/scripts/converted/report.doc')));
const corpus = (f: string) => join(root, 'corpus/files/poi', f);
const hasCorpus = existsSync(corpus('SampleDoc.doc'));

const paragraphs = (blocks: Block[]): Paragraph[] =>
  blocks.flatMap((b) => (b.type === 'paragraph' ? [b] : b.type === 'table' ? b.rows.flatMap((r) => r.cells.flatMap((c) => paragraphs(c.blocks))) : []));
const tables = (blocks: Block[]): Table[] => blocks.flatMap((b) => (b.type === 'table' ? [b, ...b.rows.flatMap((r) => r.cells.flatMap((c) => tables(c.blocks)))] : []));
const all = (d: DocxDocument) => d.sections.flatMap((s) => s.blocks);
const textOf = (p: Paragraph) => p.inlines.map((i) => (i.type === 'text' ? i.text : i.type === 'link' ? i.children.map((c) => (c.type === 'text' ? c.text : '')).join('') : '')).join('');

describe('sprms', () => {
  it('reads fixed and variable operand sizes', () => {
    // sprmCFBold (1 byte), sprmCHps (2), sprmCCv (4), sprmPChgTabs (variable: size byte first).
    const b = new Uint8Array([0x35, 0x08, 1, 0x43, 0x4a, 24, 0, 0x70, 0x68, 0xff, 0, 0, 0, 0x15, 0xc6, 2, 0, 0]);
    expect([...sprms(b)].map((s) => [s.op, s.len])).toEqual([
      [0x0835, 1],
      [0x4a43, 2],
      [0x6870, 4],
      [0xc615, 2],
    ]);
  });

  it('stops at a sprm that runs past the end', () => {
    expect([...sprms(new Uint8Array([0x70, 0x68, 1, 2]))]).toEqual([]);
  });

  it('applies character toggles relative to the style', () => {
    const style = { ...defaultChp(), bold: true };
    const chp = applyChp({ ...style }, new Uint8Array([0x35, 0x08, 0x81, 0x36, 0x08, 1, 0x43, 0x4a, 28, 0]), 0, 10, style);
    expect(chp).toMatchObject({ bold: false, italic: true, hps: 28 });
  });

  it('applies paragraph indents, spacing and line spacing', () => {
    const b = new Uint8Array([0x5e, 0x84, 0xd0, 0x02, 0x14, 0xa4, 0x78, 0x00, 0x12, 0x64, 0x68, 0x01, 0x01, 0x00, 0x03, 0x24, 1]);
    const pap = applyPap(defaultPap(), b, 0, b.length);
    expect(pap).toMatchObject({ dxaLeft: 720, dyaAfter: 120, jc: 1, line: { rule: 'auto', multiple: 1.5 } });
  });
});

describe('parseDoc on the demo sample', () => {
  const doc = parseDoc(sample);

  it('reads sections with their page setup, headers and footers', () => {
    expect(doc.sections).toHaveLength(2);
    const [first, second] = doc.sections;
    expect(first!.page.width).toBeCloseTo(816, 0);
    expect(first!.page.height).toBeCloseTo(1056, 0);
    expect(second!.page.width).toBeGreaterThan(second!.page.height);
    expect(first!.headers.default?.length).toBeGreaterThan(0);
    expect(first!.footers.default?.length).toBeGreaterThan(0);
    expect(doc.unsupported).toEqual([]);
  });

  it('reads styles, headings and run formatting', () => {
    const ps = paragraphs(all(doc));
    const title = ps.find((p) => textOf(p) === 'Project Phoenix')!;
    expect(title.inlines[0]).toMatchObject({ type: 'text', style: { size: 28 } });
    expect(ps.find((p) => textOf(p) === 'Summary')!.headingLevel).toBe(1);
    const runs = ps.flatMap((p) => p.inlines).filter((i) => i.type === 'text');
    expect(runs.find((r) => r.text === 'AnyPreview')!.style.bold).toBe(true);
    expect(runs.find((r) => r.text === 'italic')!.style.italic).toBe(true);
    expect(runs.find((r) => r.text === 'struck')!.style.strike).toBe(true);
    expect(runs.find((r) => r.text === 'highlighted')!.style.highlight).toBeDefined();
    expect(runs.find((r) => r.text === '2' && r.style.vertAlign === 'subscript')).toBeDefined();
  });

  it('numbers lists as Word does', () => {
    const markers = paragraphs(all(doc))
      .filter((p) => p.marker)
      .map((p) => p.marker!.text);
    expect(markers).toEqual(expect.arrayContaining(['1.', '1.1.', '1.2.', 'a)', 'b)', '2.', '2.1.']));
    expect(markers).toContain('•');
  });

  it('reads tables, links, notes and pictures', () => {
    const wide = tables(all(doc)).find((t) => t.rows.length === 4 && t.columns.length === 8);
    expect(wide).toBeDefined();
    const links = paragraphs(all(doc)).flatMap((p) => p.inlines.filter((i) => i.type === 'link'));
    expect(links.map((l) => (l.type === 'link' ? l.href : ''))).toContain('https://example.com/');
    expect(doc.notes.some((n) => n.kind === 'footnote' && n.label === '1')).toBe(true);
    expect(doc.media.size).toBeGreaterThan(0);
    for (const m of doc.media.values()) expect(m.mime).toMatch(/^image\/(png|jpeg|bmp|svg\+xml)$/);
  });

  it('gives extractText the same text as the model, as one document unit', () => {
    const out = extractText(sample, { type: 'doc' });
    expect(out.units).toEqual([{ kind: 'document', index: 0, start: 0, end: out.text.length }]);
    expect(out.text).toBe(docxText(doc));
    expect(out.text).toContain('Project Phoenix');
    expect(out.text).toContain('Documents opened');
  });
});

describe('parseDoc against hostile input (spec N-1)', () => {
  it('never hangs or throws anything but an Error on truncated or bit-flipped files', () => {
    let seed = 11;
    const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    const started = performance.now();
    for (let i = 0; i < 120; i++) {
      const b = i % 3 === 0 ? sample.slice(0, Math.floor(rand() * sample.length)) : sample.slice();
      for (let k = 0; k < (i % 3 === 0 ? 0 : 1 + (i % 16)); k++) {
        const at = 512 + Math.floor(rand() * (b.length - 512));
        b[at] = b[at]! ^ (1 << Math.floor(rand() * 8));
      }
      const t0 = performance.now();
      try {
        parseDoc(b);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
      expect(performance.now() - t0).toBeLessThan(2000);
    }
    expect(performance.now() - started).toBeLessThan(60_000);
  });
});

describe.skipIf(!hasCorpus)('parseDoc on the corpus', () => {
  const read = (f: string) => parseDoc(new Uint8Array(readFileSync(corpus(f))));

  it('reads merged and nested tables', () => {
    const merged = tables(all(read('table-merges.doc')))[0]!;
    expect(merged.rows[0]!.cells.map((c) => c.colSpan)).toEqual([3, 2]);
    expect(merged.rows.at(-1)!.cells[0]!.colSpan).toBe(5);
    const nested = tables(all(read('innertable.doc')));
    expect(nested).toHaveLength(2);
  });

  it('reads multi-level lists', () => {
    const markers = paragraphs(all(read('Lists.doc'))).map((p) => p.marker?.text);
    expect(markers).toEqual(expect.arrayContaining(['1.', '2.1.', '2.2.2.1.', '✓']));
  });

  it('reads headers and footers, including a different first page', () => {
    const s = read('DiffFirstPageHeadFoot.doc').sections[0]!;
    expect(s.titlePage).toBe(true);
    expect(s.headers.first).toBeDefined();
    expect(s.headers.default).toBeDefined();
  });

  it('reads footnotes, endnotes and comments', () => {
    const d = read('footnote.doc');
    expect(d.notes.map((n) => n.kind)).toEqual(['footnote', 'endnote']);
    expect(d.comments).toHaveLength(1);
  });

  it('reads hyperlinks and pictures', () => {
    const links = paragraphs(all(read('hyperlink.doc'))).flatMap((p) => p.inlines.filter((i) => i.type === 'link'));
    expect(links).toMatchObject([{ href: 'http://testuri.org/' }]);
    expect(read('PngPicture.doc').media.size).toBe(1);
    expect(read('two_images.doc').media.size).toBe(2);
    expect(read('pictures_escher.doc').media.size).toBe(2);
  });

  it('reads a fast-saved document through its piece table', () => {
    expect(docxText(read('Bug47286.doc'))).toContain('АНКЕТА ДЛЯ ПОЛУЧЕНИЯ');
  });

  it('refuses older versions and protected files with DocNotSupportedError', () => {
    expect(() => read('Word95.doc')).toThrow(DocNotSupportedError);
    expect(() => read('PasswordProtected.doc')).toThrow(/password-protected/);
  });
});
