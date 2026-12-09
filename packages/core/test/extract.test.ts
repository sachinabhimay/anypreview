import { describe, expect, it } from 'vitest';
import { docxText, docxTextMap, extractText, joinUnits, parseDocx, SearchText, sheetText, slideText, TextExtractionUnsupportedError, type Block, type ExtractedText, type Slide } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildReviewDocx, buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildSamplePptx } from '../../../apps/demo/scripts/pptx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildOdp, buildOds } from '../../../apps/demo/scripts/odf-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildRichRtf } from '../../../apps/demo/scripts/rtf-sample.mjs';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const utf8 = (s: string) => new TextEncoder().encode(s);
const unitTexts = (r: ExtractedText) => r.units.map((u) => r.text.slice(u.start, u.end));

/** Units must tile the text: in order, joined by exactly one "\n". */
function expectTiled(r: ExtractedText) {
  let at = 0;
  r.units.forEach((u, i) => {
    expect(u.start).toBe(at);
    expect(u.end).toBeGreaterThanOrEqual(u.start);
    at = u.end + (i < r.units.length - 1 ? 1 : 0);
    if (i < r.units.length - 1) expect(r.text[u.end]).toBe('\n');
  });
  expect(at).toBe(r.text.length);
}

describe('SearchText: the rules of search’s collectText', () => {
  it('puts "\\n" between text in different blocks, never inside one block', () => {
    const t = new SearchText();
    t.block(() => {
      t.text('Hello, ');
      t.text('world');
    });
    t.block(() => t.text('Next'));
    expect(t.toString()).toBe('Hello, world\nNext');
  });

  it('adds nothing for empty blocks, empty text or a lone zero-width space', () => {
    const t = new SearchText();
    t.block(() => t.text('A'));
    t.block(() => t.text(''));
    t.block(() => t.text('​'));
    t.block(() => t.text('B'));
    expect(t.toString()).toBe('A\nB');
  });

  it('separates text before and after a nested block, and counts every line break', () => {
    const t = new SearchText();
    t.block(() => {
      t.text('outer');
      t.block(() => t.text('inner'));
      t.text('again');
      t.br();
      t.text('line 2');
    });
    expect(t.toString()).toBe('outer\ninner\nagain\nline 2');
  });
});

describe('joinUnits', () => {
  it('joins units with one "\\n" and records their offsets', () => {
    const r = joinUnits([
      { kind: 'page', index: 0, text: 'one' },
      { kind: 'page', index: 1, text: '' },
      { kind: 'page', index: 2, text: 'three' },
    ]);
    expect(r.text).toBe('one\n\nthree');
    expect(r.units.map((u) => [u.start, u.end])).toEqual([[0, 3], [4, 4], [5, 10]]);
    expectTiled(r);
  });
});

describe('Word', () => {
  const r = extractText(buildSampleDocx({ chartPng: png, photoPng: png }), { type: 'docx' });

  it('is one document unit', () => {
    expect(r.units).toEqual([{ kind: 'document', index: 0, start: 0, end: r.text.length }]);
  });

  it('has paragraphs one per line, with list markers and tab leaders as drawn', () => {
    expect(r.text.startsWith('Project Phoenix\nQuarterly status report · Q2 2026\n')).toBe(true);
    expect(r.text).toContain('\nHighlights\n•\tWord, Excel and PDF files now preview in the browser.\n');
    expect(r.text).toContain('\n1.\tShip presentation previews\n1.1.\tSlide masters and layouts\n');
  });

  it('puts footnotes after the body and leaves headers, footers and page numbers out', () => {
    expect(r.text.endsWith('\n2 A second footnote, referenced at the end of a paragraph that was split across pages.')).toBe(true);
    // The header line "Project Phoenix<tab><tab>Q2 2026 status report" is not part of the text.
    expect(r.text).not.toContain('Q2 2026 status report');
    expect(r.text).not.toMatch(/Page \d+ of \d+/);
  });

  it('reads tables cell by cell and SmartArt text', () => {
    expect(r.text).toContain('\nMedian open time\n1.9 s\n1.6 s\n');
    const review = extractText(buildReviewDocx(), { type: 'docx' });
    expect(review.text).toContain('\nDraft\nReview\nPublish\n');
  });

  it('reads RTF through the same model (also when it is opened as docx)', () => {
    const rtf = buildRichRtf({ png, pngWidth: 1, pngHeight: 1 });
    const a = extractText(rtf, { type: 'rtf' });
    expect(a.text).toContain('Привет, мир!');
    expect(extractText(rtf, { type: 'docx' })).toEqual(a);
  });
});

describe('PowerPoint and ODP', () => {
  it('has one unit per slide, bullets followed by a tab', () => {
    const r = extractText(buildSamplePptx({ photoPng: png }), { type: 'pptx' });
    expect(r.units.map((u) => u.kind)).toEqual(Array(6).fill('slide'));
    expect(r.units.map((u) => u.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expectTiled(r);
    const [first, second] = unitTexts(r);
    expect(first).toBe('Project Phoenix\nQuarterly review · Q2 2026');
    expect(second).toContain('What we shipped\n•\tPreviews for PDF, Word and Excel files\n–\tRendered fully in the browser\n');
  });

  it('reads ODP slides', () => {
    const r = extractText(buildOdp(), { type: 'odp' });
    expect(unitTexts(r)).toEqual(['OpenDocument presentation', expect.stringContaining('What maps where\n●\tPages and master pages become slides and layouts\n')]);
  });

  it('turns line breaks into "\\n", reads table cells and skips empty paragraphs', () => {
    const run = (text: string, isBreak = false) => ({ text, isBreak, size: 18 }) as never;
    const para = (runs: unknown[], bullet?: string) => ({ runs, bullet: bullet ? { text: bullet } : undefined }) as never;
    const body = (paragraphs: unknown[]) => ({ paragraphs }) as never;
    const slide = {
      number: 1,
      hidden: false,
      elements: [
        { type: 'shape', text: body([para([run('Line one'), run('', true), run('line two')]), para([]), para([run('Point')], '•')]) },
        { type: 'picture' },
        { type: 'table', rows: [{ cells: [{ text: body([para([run('A1')])]) }, null, { text: body([para([run('C1')])]) }] }] },
        { type: 'group', children: [{ type: 'placeholder', label: 'SmartArt' }] },
      ],
    } as unknown as Slide;
    expect(slideText(slide)).toBe('Line one\nline two\n•\tPoint\nA1\nC1\nSmartArt');
  });
});

describe('Excel and ODS', () => {
  const r = extractText(buildSampleXlsx(), { type: 'xlsx' });

  it('has one unit per visible sheet, with its workbook index and name', () => {
    expect(r.units.map((u) => [u.index, u.name])).toEqual([
      [0, 'Summary'],
      [1, 'Data'],
      [2, 'Formats'],
      [3, 'Rules'],
      [5, 'Cost mix'],
    ]);
    expectTiled(r);
  });

  it('reads shown cell text row by row, one cell per line', () => {
    expect(unitTexts(r)[0]!.startsWith('Quarterly budget\nAll figures in USD · generated for the AnyPreview demo\nMonth\nRevenue\nCosts\nProfit\nMargin\nNotes\nJan 2026\n$48,200.00 \n')).toBe(true);
  });

  it('adds a sheet’s floating charts after its cells, and gives a chart sheet its chart’s text (C0G)', () => {
    // Summary: the line chart's title after the cells (it has no axis titles or data labels).
    expect(unitTexts(r)[0]!.endsWith('\nRevenue and costs')).toBe(true);
    // The chart sheet: the doughnut's title and data labels.
    expect(unitTexts(r)[4]).toBe('Cost mix (H1)\n$118k\n$54k\n$21k\n$10k\n$14k');
    // Sheets without charts are unchanged.
    expect(unitTexts(r)[1]!.includes('Revenue and costs')).toBe(false);
  });

  it('reads floating charts in file order: title, axis titles, then data labels (C0G)', async () => {
    const { WorkbookBuilder } = await import('../../../tests/visual/fixtures/xlsx');
    const wb = new WorkbookBuilder();
    wb.sheet('Plain').set('A1', 'No charts');
    wb.sheet('Sales')
      .row('A1', ['Region', 'Units'])
      .row('A2', ['North', 12])
      .chart('D2:H12', { title: 'Units by region', categories: ['North', 'South'], series: { name: 'Units', values: [12, 30] }, labels: true, axisTitles: ['Region', 'Units sold'] })
      .chart('D14:H24', { title: 'Second chart', categories: ['A'], series: { name: 'S', values: [1] } });
    const out = extractText(wb.build(), { type: 'xlsx' });
    expect(unitTexts(out)).toEqual(['No charts', 'Region\nUnits\nNorth\n12\nUnits by region\nRegion\nUnits sold\n12\n30\nSecond chart']);
  });

  it('reads ODS sheets', () => {
    const ods = extractText(buildOds(), { type: 'ods' });
    expect(ods.units.map((u) => u.name)).toEqual(['Budget', 'Notes']);
    expect(unitTexts(ods)[0]!.startsWith('Budget 2026\nItem\nQ1\nQ2\nChange\nHosting\n$1,200.00\n')).toBe(true);
  });

  it('leaves out hidden rows and columns, cells under a merge, and values a rule hides', () => {
    const cells = (rows: Array<[number, number, string]>) => {
      const byRow = [...new Set(rows.map((x) => x[0]))];
      const rowStart = [0];
      for (const r of byRow) rowStart.push(rowStart[rowStart.length - 1]! + rows.filter((x) => x[0] === r).length);
      return { rows: byRow, rowStart, cols: rows.map((x) => x[1]), text: rows.map((x) => x[2]) };
    };
    const sheet = {
      cells: cells([
        [0, 0, 'A1'], [0, 1, 'B1 (covered)'], [0, 2, 'C1 (hidden column)'],
        [1, 0, 'A2 (hidden row)'],
        [2, 0, 'A3'], [2, 1, 'B3 (bar only)'], [2, 3, 'D3'],
      ]),
      rows: new Map([[1, { hidden: true }]]),
      cols: new Map([[2, { hidden: true }]]),
      merges: [{ r1: 0, c1: 0, r2: 0, c2: 1 }],
      conditional: new Map([[2, new Map([[1, { showValue: false }], [3, { text: 'D3 (formatted)' }]])]]),
    } as never;
    expect(sheetText(sheet)).toBe('A1\nA3\nD3 (formatted)');
  });
});

describe('CSV and TSV', () => {
  it('has every non-empty cell on its own line, header first', () => {
    const r = extractText(utf8('name,age,note\nAda,36,"multi\nline"\nBob,,\n'), { type: 'csv' });
    expect(r.text).toBe('name\nage\nnote\nAda\n36\nmulti\nline\nBob');
    expect(r.units).toEqual([{ kind: 'sheet', index: 0, start: 0, end: r.text.length }]);
  });

  it('reads TSV with tabs and honours a given delimiter', () => {
    expect(extractText(utf8('a\tb\n1\t2'), { type: 'tsv' }).text).toBe('a\nb\n1\n2');
    expect(extractText(utf8('a;b\n1;2'), { type: 'csv', delimiter: ';' }).text).toBe('a\nb\n1\n2');
  });
});

describe('JSON', () => {
  it('is the fully expanded tree, one row per line, without indentation', () => {
    const r = extractText(utf8('{"name":"Ada","tags":["x",1,null],"empty":{}}'), { type: 'json' });
    expect(r.text).toBe('{\n"name": "Ada",\n"tags": [\n"x",\n1,\nnull\n],\n"empty": {}\n}');
  });

  it('falls back to the source text when the JSON is invalid', () => {
    expect(extractText(utf8('{oops'), { type: 'json' }).text).toBe('{oops');
  });
});

describe('Text, code, XML', () => {
  it('is the decoded text', () => {
    expect(extractText(utf8('const a = 1;\nconst b = 2;\n'), { type: 'code' }).text).toBe('const a = 1;\nconst b = 2;\n');
    expect(extractText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('héllo')]), { type: 'text' }).text).toBe('héllo');
    expect(extractText(utf8('<a><b>x</b></a>'), { type: 'xml' }).units[0]!.kind).toBe('document');
  });
});

describe('other formats', () => {
  it('throws TextExtractionUnsupportedError for formats that need the browser or have no text', () => {
    for (const type of ['pdf', 'markdown', 'html', 'image', 'zip'] as const) {
      expect(() => extractText(new Uint8Array(), { type })).toThrow(TextExtractionUnsupportedError);
    }
  });
});

describe('docxTextMap: where blocks, rows and notes lie in the Word flow (C0D)', () => {
  it('gives each block, row and note the span of its own text', () => {
    const doc = parseDocx(buildSampleDocx({ chartPng: png, photoPng: png }));
    const map = docxTextMap(doc);
    expect(map.text).toBe(docxText(doc));
    const alone = (blocks: Block[]) => docxText({ ...doc, sections: [{ ...doc.sections[0]!, blocks }], notes: [] });
    let last = 0;
    let tables = 0;
    doc.sections.forEach((s, si) =>
      s.blocks.forEach((b, bi) => {
        const span = map.blocks[si]![bi]!;
        expect(map.text.slice(span.start, span.end)).toBe(alone([b]));
        expect(span.start).toBeGreaterThanOrEqual(last);
        last = span.end;
        if (b.type === 'table') {
          tables++;
          expect(span.rows).toHaveLength(b.rows.length);
          const rows = span.rows!.map((r) => map.text.slice(r.start, r.end));
          expect(rows.filter(Boolean).join('\n')).toBe(map.text.slice(span.start, span.end));
        }
      }),
    );
    expect(tables).toBeGreaterThan(0);
    for (const n of doc.notes) {
      const span = (n.kind === 'footnote' ? map.footnotes : map.endnotes).get(n.label)!;
      expect(span.start).toBeGreaterThanOrEqual(last);
      expect(map.text.slice(span.start, span.end)).toBe(alone(n.blocks));
    }
  });

  it('spans start after the separator, and empty text leaves an empty span', () => {
    const t = new SearchText();
    const a = t.span(() => t.block(() => t.text('one')));
    const empty = t.span(() => t.block(() => undefined));
    const b = t.span(() => t.block(() => t.text('two')));
    expect(t.toString()).toBe('one\ntwo');
    expect([a, b]).toEqual([{ start: 0, end: 3 }, { start: 4, end: 7 }]);
    expect(empty.start).toBe(empty.end);
  });
});
