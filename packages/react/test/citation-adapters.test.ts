import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromAzureLayout, fromClaude, fromGemini, fromOpenAI, fromTextract, fromW3C, MEDIA_FRAGMENT, PDF_FRAGMENT, toW3C, type CitationTarget } from '../src/citations/adapters';
import { clampQuote, sliceUtf8 } from '../src/citations/adapters/common';
import { resolveCitations, type MatchText } from '../src/citations/matcher';
import { MAX_QUOTE } from '../src/citations/types';

/**
 * Provider adapters (C4). Fixtures are hand-written from each API's documented response shapes:
 * no live calls, no keys, no customer data.
 */
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures/citation-adapters', `${name}.json`), 'utf8'));

/** The document the fixtures cite: three pages, joined by "\n" as extractText gives them. */
const doc: MatchText = (() => {
  const pages = [
    'Quarterly report. Revenue grew by 12 percent in the third quarter, driven by strong subscription sales.',
    'Costs were flat. The board approved a new hiring plan for the engineering team next year.',
    'Hiring starts in March. Outlook: the company expects continued growth across all regions.',
  ];
  const spans: MatchText['spans'] = [];
  let at = 0;
  pages.forEach((p, page) => {
    spans.push({ page, start: at, end: at + p.length });
    at += p.length + 1;
  });
  return { text: pages.join('\n'), spans };
})();
const resolve = (targets: CitationTarget[]) => resolveCitations(targets.map((target, i) => ({ id: String(i), target })), doc, { pageCount: 3 });

describe('fromClaude (CIT-25)', () => {
  const message = fixture('claude');

  it('maps page, char and content-block locations; skips search results and bad page numbers', () => {
    const { citations, skipped } = fromClaude(message, { blockPages: [1, 1, 2, 3, 3] });
    expect(citations.map((c) => [c.id, c.label, c.target])).toEqual([
      // page_location: end_page_number is exclusive, so 2..3 is page 2 alone.
      ['claude-1', '[1]', { type: 'quote', quote: 'Revenue grew by 12 percent in the third quarter, driven by strong subscription sales.', page: 2 }],
      // No cited_text: the page range, 7..10 exclusive.
      ['claude-2', '[2]', { type: 'pages', from: 7, to: 9 }],
      // char_location: the offsets with cited_text as their quote (C4B), since the offsets are into whatever text the app sent.
      ['claude-3', '[3]', { type: 'chars', start: 17, end: 89, quote: 'The board approved a new hiring plan for the engineering team next year.' }],
      // content_block_location: blocks 3..5 exclusive are on page 3.
      ['claude-4', '[4]', { type: 'quote', quote: 'Hiring starts in March.', page: 3 }],
    ]);
    expect(citations[0]!.data).toMatchObject({ provider: 'claude', claim: 'revenue grew by 12 percent in the third quarter', documentIndex: 0, documentTitle: 'Quarterly report' });
    expect(skipped.map((s) => s.reason)).toEqual(['unsupported-type', 'bad-value']);
  });

  it('keeps only the shown document, and takes character offsets when asked', () => {
    const { citations, skipped } = fromClaude(message, { documentIndex: 1, charLocation: 'chars', idPrefix: 'memo', label: (n) => `memo ${n}` });
    expect(citations).toHaveLength(1);
    expect(citations[0]).toMatchObject({ id: 'memo-1', label: 'memo 1', target: { type: 'chars', start: 17, end: 89 } });
    expect(skipped.filter((s) => s.reason === 'other-document')).toHaveLength(4);
  });

  it('accepts the content array as well as the message, and ignores text without citations', () => {
    const content = (message as { content: unknown[] }).content;
    expect(fromClaude(content).citations).toHaveLength(4);
    expect(fromClaude([{ type: 'text', text: 'no citations' }, { type: 'tool_use' }]).citations).toEqual([]);
    expect(fromClaude(null)).toEqual({ citations: [], skipped: [] });
  });

  it('falls back to the offsets without cited text, and skips a content block with nothing to show', () => {
    const block = { type: 'text', text: 'x', citations: [
      { type: 'char_location', cited_text: '', document_index: 0, start_char_index: 4, end_char_index: 9 },
      { type: 'content_block_location', cited_text: '', document_index: 0, start_block_index: 0, end_block_index: 1 },
      { type: 'content_block_location', cited_text: '', document_index: 0, start_block_index: 0, end_block_index: 2 },
      { type: 'brand_new_location', cited_text: 'x', document_index: 0 },
    ] };
    const { citations, skipped } = fromClaude([block], { blockPages: [undefined, 4] });
    expect(citations.map((c) => c.target)).toEqual([{ type: 'chars', start: 4, end: 9 }, { type: 'pages', from: 4 }]);
    expect(skipped.map((s) => s.reason)).toEqual(['no-text', 'unsupported-type']);
  });

  it('gives targets the resolver finds', async () => {
    const results = await resolve(fromClaude(message, { blockPages: [1, 1, 2, 3, 3] }).citations.map((c) => c.target));
    expect(results.map((r) => [r.status, r.page])).toEqual([
      ['found', 1], // the page hint (2) is wrong for this text; the whole document is searched
      ['not-found', undefined], // pages 7–9 of a three-page document
      ['found', 2],
      ['found', 3],
    ]);
    // The memo's offsets are not into this text: the quote placed it.
    expect(results[2]!.via).toBe('quote');
  });

  it('maps char_location to a quote or to bare offsets when asked', () => {
    const only = (charLocation: 'quote' | 'chars') => fromClaude(message, { documentIndex: 1, charLocation }).citations[0]!.target;
    expect(only('quote')).toEqual({ type: 'quote', quote: 'The board approved a new hiring plan for the engineering team next year.' });
    expect(only('chars')).toEqual({ type: 'chars', start: 17, end: 89 });
  });
});

describe('fromOpenAI (CIT-26)', () => {
  const response = fixture('openai');

  it('builds quotes from the retrieved chunks, never from index', () => {
    const { citations, skipped } = fromOpenAI(response);
    expect(citations.map((c) => c.target)).toEqual([
      { type: 'quote', quote: 'Quarterly report. Revenue grew by 12 percent in the third quarter, driven by strong subscription sales.' },
      { type: 'quote', quote: 'Hiring starts in March.' },
    ]);
    // Two annotations of the same file share its best chunk.
    expect(citations[0]!.data).toMatchObject({ provider: 'openai', fileId: 'file-Report1', filename: 'report.pdf', score: 0.91 });
    expect((citations[0]!.data as { annotations: unknown[] }).annotations).toHaveLength(2);
    expect(skipped.map((s) => s.reason)).toEqual(['unknown-source', 'unsupported-type']);
  });

  it("cites every chunk of a file with chunks: 'all', and only the shown file with fileId", () => {
    const all = fromOpenAI(response, { chunks: 'all', fileId: 'file-Report1' });
    expect(all.citations.map((c) => (c.target as { quote: string }).quote.slice(0, 16))).toEqual(['Quarterly report', 'Costs were flat.']);
    expect(all.skipped.filter((s) => s.reason === 'other-document')).toHaveLength(2);
  });

  it('says why when the request did not include the results', () => {
    const annotations = [{ type: 'file_citation', index: 3, file_id: 'file-Report1', filename: 'report.pdf' }];
    const { citations, skipped } = fromOpenAI(annotations);
    expect(citations).toEqual([]);
    expect(skipped[0]).toMatchObject({ reason: 'no-text' });
    expect(skipped[0]!.detail).toContain('file_search_call.results');
    // Results passed separately are used.
    const results = (response as { output: Array<{ results?: unknown[] }> }).output[0]!.results!;
    expect(fromOpenAI(annotations, { results }).citations).toHaveLength(1);
  });

  it('uses the quote of an Assistants API citation', () => {
    const legacy = [{ type: 'file_citation', text: '【4:0†report.pdf】', start_index: 10, end_index: 26, file_citation: { file_id: 'file-Report1', quote: 'Costs were flat.' } }];
    expect(fromOpenAI(legacy).citations[0]!.target).toEqual({ type: 'quote', quote: 'Costs were flat.' });
  });

  it('cuts a chunk longer than a quote may be at a word boundary', () => {
    const long = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ');
    const { citations } = fromOpenAI([{ type: 'file_citation', file_id: 'f', index: 0 }], { results: [{ file_id: 'f', text: long, score: 1 }] });
    const quote = (citations[0]!.target as { quote: string }).quote;
    expect(quote.length).toBeLessThanOrEqual(MAX_QUOTE);
    expect(long.startsWith(quote)).toBe(true);
    expect(long[quote.length]).toBe(' ');
    expect(citations[0]!.data).toMatchObject({ truncated: true });
  });

  it('gives targets the resolver finds', async () => {
    const results = await resolve(fromOpenAI(response).citations.map((c) => c.target));
    expect(results.map((r) => [r.status, r.page])).toEqual([['found', 1], ['found', 3]]);
  });
});

describe('fromGemini (CIT-26)', () => {
  const response = fixture('gemini');
  const answer = 'Le chiffre d’affaires a progressé de 12 % 📈. Hiring starts in March.';

  it('builds one quote per cited chunk, with page hints from the RAG page span', () => {
    const { citations, skipped } = fromGemini(response, { responseText: answer });
    expect(citations.map((c) => c.target)).toEqual([
      { type: 'quote', quote: 'Revenue grew by 12 percent in the third quarter, driven by strong subscription sales.', page: 1, pageEnd: 2 },
      { type: 'quote', quote: 'Hiring starts in March.' },
    ]);
    expect(citations[1]!.data).toMatchObject({ provider: 'gemini', chunkIndex: 1, uri: 'gs://fixture-bucket/memo.txt', claims: ['Hiring starts in March.'], confidence: [0.88] });
    expect(skipped.map((s) => s.reason).sort()).toEqual(['no-text', 'unknown-source', 'unsupported-type']);
  });

  it('reads a claim from UTF-8 byte offsets, not character offsets', () => {
    const { citations } = fromGemini(response, { responseText: answer });
    // The first support has no segment text and no startIndex (0): bytes 0..50 are 45 characters.
    expect((citations[0]!.data as { claims: string[] }).claims).toEqual(['Le chiffre d’affaires a progressé de 12 % 📈.']);
    expect(answer.slice(0, 50)).not.toBe('Le chiffre d’affaires a progressé de 12 % 📈.');
  });

  it('keeps only the shown document, from metadata or a candidate', () => {
    const meta = (response as { candidates: Array<{ groundingMetadata: unknown }> }).candidates[0]!.groundingMetadata;
    const { citations, skipped } = fromGemini(meta, { uri: (u) => u.endsWith('report.pdf') });
    expect(citations).toHaveLength(1);
    expect(skipped.some((s) => s.reason === 'other-document')).toBe(true);
    expect(fromGemini({ groundingMetadata: meta }, { uri: 'gs://fixture-bucket/memo.txt' }).citations).toHaveLength(1);
  });

  it('cites every chunk when there are no supports', () => {
    const meta = { groundingChunks: [{ retrievedContext: { uri: 'a', text: 'Costs were flat.' } }] };
    expect(fromGemini(meta).citations.map((c) => c.target)).toEqual([{ type: 'quote', quote: 'Costs were flat.' }]);
  });

  it('gives targets the resolver finds', async () => {
    const results = await resolve(fromGemini(response).citations.map((c) => c.target));
    expect(results.map((r) => [r.status, r.page])).toEqual([['found', 1], ['found', 3]]);
  });
});

describe('sliceUtf8', () => {
  it('slices by bytes and moves a boundary inside a character to its start', () => {
    expect(sliceUtf8('a€b', 1, 4)).toBe('€');
    expect(sliceUtf8('a€b', 2, 5)).toBe('€b'); // byte 2 is inside "€"
    expect(sliceUtf8('a€b', 0, 9)).toBeUndefined();
    expect(sliceUtf8('a€b', 3, 1)).toBeUndefined();
  });
});

describe('clampQuote', () => {
  it('leaves short quotes alone apart from trimming', () => {
    expect(clampQuote('  hello  ')).toEqual({ quote: 'hello', truncated: false });
  });
});

describe('fromAzureLayout', () => {
  const result = (fixture('azure') as { analyzeResult: { pages: unknown[]; paragraphs: unknown[] } }).analyzeResult;

  it('makes a region in inches per bounding region, one per page for an element over a page break', () => {
    const { citations, skipped } = fromAzureLayout(result.paragraphs, { pages: result.pages });
    expect(skipped).toEqual([]);
    expect(citations.map((c) => c.target)).toEqual([
      { type: 'region', page: 1, box: [1, 0.8, 2.5, 0.4], polygon: [1.0, 0.8, 3.5, 0.8, 3.5, 1.2, 1.0, 1.2], units: 'in', origin: 'top-left' },
      { type: 'region', page: 1, box: [1, 9.9, 6.5, expect.closeTo(0.4, 6)], polygon: [1.0, 9.9, 7.5, 9.9, 7.5, 10.3, 1.0, 10.3], units: 'in', origin: 'top-left' },
      { type: 'region', page: 2, box: [1, 1, 3.25, expect.closeTo(0.4, 6)], polygon: [1.0, 1.0, 4.25, 1.0, 4.25, 1.4, 1.0, 1.4], units: 'in', origin: 'top-left' },
    ]);
    expect(citations[1]!.data).toMatchObject({ provider: 'azure', content: expect.stringContaining('Revenue grew') });
  });

  it('takes bare regions, pixel pages and {x, y} points, and rejects bad numbers', () => {
    const { citations, skipped } = fromAzureLayout(
      [
        { pageNumber: 1, polygon: [{ x: 10, y: 20 }, { x: 110, y: 20 }, { x: 110, y: 60 }, { x: 10, y: 60 }] },
        { pageNumber: 0, polygon: [0, 0, 1, 0, 1, 1] },
        { pageNumber: 1, polygon: [0, 0, 1, Number.NaN, 1, 1] },
        { pageNumber: 1, polygon: [0, 0, 1] },
      ],
      { unit: 'pixel' },
    );
    expect(citations.map((c) => c.target)).toEqual([{ type: 'region', page: 1, box: [10, 20, 100, 40], polygon: [10, 20, 110, 20, 110, 60, 10, 60], units: 'px', origin: 'top-left' }]);
    expect(skipped.map((s) => s.reason)).toEqual(['bad-value', 'bad-value', 'bad-value']);
  });
});

describe('fromTextract', () => {
  const response = fixture('textract');

  it('makes fraction regions for every block but pages, defaulting to page 1', () => {
    const { citations, skipped } = fromTextract(response);
    expect(citations.map((c) => [(c.data as { id: string }).id, c.target])).toEqual([
      ['line-1', { type: 'region', page: 1, box: [0.118, 0.073, 0.29, 0.036], polygon: [0.118, 0.073, 0.408, 0.073, 0.408, 0.109, 0.118, 0.109], units: 'fraction', origin: 'top-left' }],
      ['word-1', expect.objectContaining({ page: 1, box: [0.118, 0.073, 0.17, 0.036] })],
      ['line-2', { type: 'region', page: 2, box: [0.118, 0.2, 0.41, 0.02], units: 'fraction', origin: 'top-left' }],
    ]);
    expect(citations[0]!.data).toMatchObject({ provider: 'textract', blockType: 'LINE', text: 'Quarterly report' });
    expect(skipped.map((s) => s.reason)).toEqual(['bad-value']);
  });

  it('picks blocks by id in the given order, or by type', () => {
    const byId = fromTextract(response, { ids: ['line-2', 'nope', 'line-1'] });
    expect(byId.citations.map((c) => (c.data as { id: string }).id)).toEqual(['line-2', 'line-1']);
    expect(byId.skipped).toEqual([{ source: 'nope', reason: 'unknown-source', detail: 'no block with Id nope' }]);
    expect(fromTextract((response as { Blocks: unknown[] }).Blocks, { types: ['WORD'] }).citations).toHaveLength(1);
  });
});

describe('W3C selectors', () => {
  const roundTrip: Array<[CitationTarget, unknown]> = [
    [{ type: 'quote', quote: 'grew by 12', prefix: 'Revenue ', suffix: ' percent' }, { type: 'TextQuoteSelector', exact: 'grew by 12', prefix: 'Revenue ', suffix: ' percent' }],
    [{ type: 'quote', quote: 'grew', page: 2 }, { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=2', refinedBy: { type: 'TextQuoteSelector', exact: 'grew' } }],
    [
      { type: 'quote', quote: 'grew', page: 2, pageEnd: 3 },
      { type: 'RangeSelector', startSelector: { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=2' }, endSelector: { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=3' }, refinedBy: { type: 'TextQuoteSelector', exact: 'grew' } },
    ],
    [{ type: 'chars', start: 4, end: 9 }, { type: 'TextPositionSelector', start: 4, end: 9 }],
    [{ type: 'pages', from: 3 }, { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=3' }],
    [{ type: 'pages', from: 3, to: 5 }, { type: 'RangeSelector', startSelector: { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=3' }, endSelector: { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=5' } }],
    [
      { type: 'region', page: 2, box: [0.1, 0.2, 0.3, 0.05], units: 'fraction', origin: 'top-left' },
      { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=2', refinedBy: { type: 'FragmentSelector', conformsTo: MEDIA_FRAGMENT, value: 'xywh=percent:10,20,30,5' } },
    ],
    [
      { type: 'region', page: 1, box: [10, 20, 100, 40], units: 'px', origin: 'top-left' },
      { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=1', refinedBy: { type: 'FragmentSelector', conformsTo: MEDIA_FRAGMENT, value: 'xywh=pixel:10,20,100,40' } },
    ],
    [{ type: 'region', page: 4, box: [72, 144, 200, 30], units: 'pt', origin: 'top-left' }, { type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=4&viewrect=72,144,200,30' }],
  ];

  it.each(roundTrip)('converts %j both ways', (target, selector) => {
    expect(toW3C(target)).toEqual(selector);
    expect(fromW3C(selector)).toEqual(target);
  });

  it('converts inches to points and point polygons to their box; leaves out what a selector cannot say', () => {
    expect(toW3C({ type: 'region', page: 1, box: [1, 2, 0.5, 0.25], units: 'in' })).toEqual({ type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=1&viewrect=72,144,36,18' });
    expect(toW3C({ type: 'region', page: 1, polygon: [72, 72, 144, 72, 144, 108], units: 'pt' })).toEqual({ type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=1&viewrect=72,72,72,36' });
    // Bottom-left points need the page's height.
    expect(toW3C({ type: 'region', page: 1, box: [0, 0, 10, 10], units: 'pt', origin: 'bottom-left' })).toBeUndefined();
    expect(toW3C({ type: 'region', page: 1, box: [0, 0, 10, 10], units: 'pt', origin: 'bottom-left' }, { pageHeight: Number.NaN })).toBeUndefined();
    expect(toW3C({ type: 'region', page: 1, box: [0, Number.NaN, 10, 10], units: 'pt' })).toBeUndefined();
    expect(toW3C({ type: 'cells', sheet: 'Summary', range: 'B2:D4' })).toBeUndefined();
    expect(toW3C({ type: 'slide', slide: 2 })).toBeUndefined();
  });

  it('polygons in fractions and pixels become SvgSelectors, and come back (C4D)', () => {
    const frac: CitationTarget = { type: 'region', page: 2, polygon: [0.1, 0.1, 0.5, 0.12, 0.45, 0.3], units: 'fraction', origin: 'top-left' };
    const sel = toW3C(frac);
    expect(sel).toEqual({
      type: 'FragmentSelector',
      conformsTo: PDF_FRAGMENT,
      value: 'page=2',
      refinedBy: { type: 'SvgSelector', value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" preserveAspectRatio="none"><polygon points="0.1,0.1 0.5,0.12 0.45,0.3"/></svg>' },
    });
    expect(fromW3C(sel)).toEqual(frac);
    const px: CitationTarget = { type: 'region', page: 1, polygon: [10, 20, 110, 20, 110, 60, 10, 60], units: 'px', origin: 'top-left' };
    expect(fromW3C(toW3C(px))).toEqual(px);
    // An SvgSelector from another tool: single quotes, extra attributes, pixels.
    expect(fromW3C({ type: 'SvgSelector', value: "<svg xmlns='http://www.w3.org/2000/svg' width='800'><polygon class='x' points='1 2, 3 4, 5 6' /></svg>" })).toEqual({ type: 'region', page: 1, polygon: [1, 2, 3, 4, 5, 6], units: 'px', origin: 'top-left' });
    // Shapes it can't read.
    expect(fromW3C({ type: 'SvgSelector', value: '<svg><circle cx="1" cy="1" r="1"/></svg>' })).toBeUndefined();
    expect(fromW3C({ type: 'SvgSelector', value: '<svg><polygon points="1,2 3"/></svg>' })).toBeUndefined();
    expect(fromW3C({ type: 'SvgSelector', value: '<svg><polygon data-points="1,2 3,4 5,6"/></svg>' })).toBeUndefined();
  });

  it('bottom-left regions convert in fractions, or with pageHeight (C4D)', () => {
    // Fractions: y flips without a page height.
    expect(toW3C({ type: 'region', page: 1, box: [0.1, 0.7, 0.3, 0.1], units: 'fraction', origin: 'bottom-left' })).toMatchObject({ refinedBy: { value: 'xywh=percent:10,20,30,10' } });
    // US letter in points: a box 1 in from the left and 2 in up from the bottom.
    expect(toW3C({ type: 'region', page: 3, box: [72, 144, 216, 72], units: 'pt', origin: 'bottom-left' }, { pageHeight: 792 })).toEqual({ type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=3&viewrect=72,576,216,72' });
    // Inches with the height in inches.
    expect(toW3C({ type: 'region', page: 1, box: [1, 2, 3, 1], units: 'in', origin: 'bottom-left' }, { pageHeight: 11 })).toEqual({ type: 'FragmentSelector', conformsTo: PDF_FRAGMENT, value: 'page=1&viewrect=72,576,216,72' });
    // The way back gives the same place measured from the top.
    expect(fromW3C(toW3C({ type: 'region', page: 3, box: [72, 144, 216, 72], units: 'pt', origin: 'bottom-left' }, { pageHeight: 792 }))).toEqual({ type: 'region', page: 3, box: [72, 576, 216, 72], units: 'pt', origin: 'top-left' });
  });

  it('reads alternatives, bare media fragments, position ranges, and rejects what it cannot show', () => {
    expect(fromW3C([{ type: 'SvgSelector', value: '<svg/>' }, { type: 'TextQuoteSelector', exact: 'x' }])).toEqual({ type: 'quote', quote: 'x' });
    expect(fromW3C([{ type: 'TextPositionSelector', start: 4, end: 9 }, { type: 'TextQuoteSelector', exact: 'hello' }])).toEqual({ type: 'chars', start: 4, end: 9, quote: 'hello' });
    expect(toW3C({ type: 'chars', start: 4, end: 9, quote: 'hello' })).toEqual({ type: 'TextPositionSelector', start: 4, end: 9 });
    expect(fromW3C({ type: 'FragmentSelector', conformsTo: MEDIA_FRAGMENT, value: 'xywh=160,120,320,240' })).toEqual({ type: 'region', page: 1, box: [160, 120, 320, 240], units: 'px', origin: 'top-left' });
    expect(fromW3C({ type: 'FragmentSelector', value: '#page=7' })).toEqual({ type: 'pages', from: 7 });
    expect(fromW3C({ type: 'RangeSelector', startSelector: { type: 'TextPositionSelector', start: 5, end: 9 }, endSelector: { type: 'TextPositionSelector', start: 20, end: 31 } })).toEqual({ type: 'chars', start: 5, end: 31 });
    expect(fromW3C({ type: 'RangeSelector', startSelector: { type: 'TextQuoteSelector', exact: 'a' }, endSelector: { type: 'TextQuoteSelector', exact: 'b' } })).toBeUndefined();
    expect(fromW3C({ type: 'TextPositionSelector', start: 9, end: 4 })).toBeUndefined();
    expect(fromW3C({ type: 'FragmentSelector', value: 't=10,20' })).toBeUndefined();
    expect(fromW3C({ type: 'FragmentSelector', value: 'xywh=percent:10,abc,1,1' })).toBeUndefined();
    expect(fromW3C('page=2')).toBeUndefined();
  });
});

describe('web and search results the viewer shows (C4C)', () => {
  it('fromClaude quotes a search result named in sources, by source or index', () => {
    const message = fixture('claude');
    for (const sources of [[{ url: 'https://intranet.example/minutes/april#top' }], [{ searchResultIndex: 0 }]]) {
      const { citations, skipped } = fromClaude(message, { sources });
      const c = citations.find((x) => (x.data as { searchResultIndex?: number }).searchResultIndex === 0);
      expect(c?.target).toEqual({ type: 'quote', quote: 'Confirmed at the April meeting.' });
      expect(c?.data).toMatchObject({ provider: 'claude', url: 'https://intranet.example/minutes/april', searchResultIndex: 0 });
      expect(skipped.map((s) => s.reason)).toEqual(['bad-value']);
    }
    // Another result: other-document, since the table names what is shown.
    expect(fromClaude(message, { sources: [{ searchResultIndex: 3 }] }).skipped.map((s) => s.reason)).toEqual(['other-document', 'bad-value']);
  });

  it('fromClaude quotes a web search result, ignoring utm parameters and a trailing slash', () => {
    const block = {
      type: 'text',
      text: 'Shipping is free.',
      citations: [
        { type: 'web_search_result_location', url: 'https://shop.example/help/shipping/?utm_source=x', title: 'Shipping', encrypted_index: 'abc', cited_text: 'Shipping is free on orders over 50 euros.' },
        { type: 'web_search_result_location', url: 'https://other.example/', title: 'Other', encrypted_index: 'def', cited_text: 'Elsewhere.' },
        { type: 'web_search_result_location', url: 'https://shop.example/help/shipping', encrypted_index: 'ghi', cited_text: '' },
      ],
    };
    const { citations, skipped } = fromClaude([block], { sources: [{ url: 'https://shop.example/help/shipping' }] });
    expect(citations.map((c) => c.target)).toEqual([{ type: 'quote', quote: 'Shipping is free on orders over 50 euros.' }]);
    expect(skipped.map((s) => s.reason)).toEqual(['other-document', 'no-text']);
    // A target stands in for missing text.
    const withTarget = fromClaude([block], { sources: [{ url: 'https://shop.example/help/shipping', target: { type: 'pages', from: 1 } }] });
    expect(withTarget.citations.map((c) => c.target)).toEqual([{ type: 'quote', quote: 'Shipping is free on orders over 50 euros.' }, { type: 'pages', from: 1 }]);
  });

  it('fromOpenAI cites a shown page through its target; url_citation has no text of its own', () => {
    const response = fixture('openai');
    const none = fromOpenAI(response, { sources: [{ url: 'https://example.com/press' }] });
    expect(none.skipped.find((s) => (s.source as { type?: string }).type === 'url_citation')?.reason).toBe('no-text');
    const { citations, skipped } = fromOpenAI(response, { sources: [{ url: 'https://example.com/press?utm_source=openai', target: { type: 'quote', quote: 'Press release' } }] });
    const web = citations.find((c) => (c.data as { url?: string }).url);
    expect(web?.target).toEqual({ type: 'quote', quote: 'Press release' });
    expect(web?.data).toMatchObject({ provider: 'openai', url: 'https://example.com/press', title: 'Press' });
    expect(skipped.map((s) => s.reason)).toEqual(['unknown-source']);
    expect(fromOpenAI(response, { sources: [{ url: 'https://example.com/other', target: { type: 'pages', from: 1 } }] }).skipped.map((s) => s.reason)).toEqual(['unknown-source', 'other-document']);
  });

  it('fromGemini cites a shown web chunk through its target', () => {
    const response = fixture('gemini');
    const answer = 'Le chiffre d’affaires a progressé de 12 % 📈. Hiring starts in March.';
    const { citations, skipped } = fromGemini(response, { responseText: answer, sources: [{ url: 'https://example.com/press', target: { type: 'pages', from: 1 } }] });
    const web = citations.find((c) => (c.data as { uri?: string }).uri === 'https://example.com/press');
    expect(web?.target).toEqual({ type: 'pages', from: 1 });
    expect(web?.data).toMatchObject({ provider: 'gemini', title: 'example.com' });
    expect(skipped.map((s) => s.reason).sort()).toEqual(['no-text', 'unknown-source']);
    expect(fromGemini(response, { responseText: answer, sources: [{ url: 'https://example.com/press' }] }).skipped.map((s) => s.reason).sort()).toEqual(['no-text', 'no-text', 'unknown-source']);
  });
});
