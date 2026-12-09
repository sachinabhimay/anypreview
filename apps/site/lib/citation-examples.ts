import type { Citation } from '@anypreview/react';

/**
 * Ready-made citations for the playground's Citations mode, one set per sample. Each one resolves
 * on the real sample file (tests/site/citations.spec.ts checks every one), so a reader sees what a
 * found quote, character range, page, region, cell range and slide look like before writing their own.
 */
export const CITATION_EXAMPLES: Record<string, Citation[]> = {
  'report.pdf': [
    { id: '1', label: '[1]', target: { type: 'quote', quote: 'This PDF is drawn with pdf.js running in a Web Worker.', page: 1 } },
    // A typo: found as an approximate match.
    { id: '2', label: '[2]', target: { type: 'quote', quote: 'Pages are re-rendred at the new scale so text stays sharp.' } },
    // Offsets into the text extractText() returns: "Try selecting this text…".
    { id: '3', label: '[3]', target: { type: 'chars', start: 128, end: 204 } },
    { id: '4', label: '[4]', target: { type: 'pages', from: 2 } },
    // A layout tool's box in PDF points, from the bottom-left corner.
    { id: '5', label: '[5]', target: { type: 'region', page: 1, box: [56, 560, 500, 120], units: 'pt' } },
  ],
  'report.docx': [
    { id: '1', label: '[1]', target: { type: 'quote', quote: 'Support tickets about previews fell by 60%.' } },
    // Offsets into the text extractText() returns.
    { id: '2', label: '[2]', target: { type: 'chars', start: 581, end: 629 } },
    { id: '3', label: '[3]', target: { type: 'pages', from: 5 } },
    // A box 1 in from the top-left corner of the first laid-out page.
    { id: '4', label: '[4]', target: { type: 'region', page: 1, box: [1, 1, 6.5, 1.25], units: 'in' } },
  ],
  'slides.pptx': [
    { id: '1', label: '[1]', target: { type: 'quote', quote: 'Faster opening: 0.6 s median', page: 2 } },
    { id: '2', label: '[2]', target: { type: 'chars', start: 347, end: 394 } },
    { id: '3', label: '[3]', target: { type: 'pages', from: 4 } },
    { id: '4', label: '[4]', target: { type: 'region', page: 1, box: [0.05, 0.25, 0.9, 0.3], units: 'fraction' } },
    // A whole slide, and one shape on a slide by its name in the file.
    { id: '5', label: '[5]', target: { type: 'slide', slide: 4 } },
    { id: '6', label: '[6]', target: { type: 'slide', slide: 5, shape: 'Chart' } },
  ],
  'budget.xlsx': [
    // A block of cells on a sheet by name, in A1 notation.
    { id: '1', label: '[1]', target: { type: 'cells', sheet: 'Summary', range: 'B4:D5' } },
    // A whole column, on a sheet by its place (1-based).
    { id: '2', label: '[2]', target: { type: 'cells', sheet: 1, range: 'E:E' } },
    { id: '3', label: '[3]', target: { type: 'cells', sheet: 'Data', range: 'A1:C3' } },
  ],
  'people.csv': [
    // A CSV is one sheet; row 1 is the header line.
    { id: '1', label: '[1]', target: { type: 'cells', sheet: 1, range: 'B2:D2' } },
    { id: '2', label: '[2]', target: { type: 'cells', sheet: 1, range: '4:4' } },
  ],
  'README.md': [
    { id: '1', label: '[1]', target: { type: 'quote', quote: 'previews documents in the browser — no server, no uploads' } },
    { id: '2', label: '[2]', target: { type: 'quote', quote: 'Markdown markdown-it Sanitized, highlighted code' } },
    // A typo: found as an approximate match.
    { id: '3', label: '[3]', target: { type: 'quote', quote: 'Raw HTML in Markdown is ignord, so this is safe' } },
  ],
  'landscape.png': [
    { id: '1', label: '[1]', target: { type: 'region', page: 1, box: [60, 40, 520, 300], units: 'px' } },
    { id: '2', label: '[2]', target: { type: 'region', page: 1, polygon: [0.62, 0.55, 0.95, 0.6, 0.9, 0.95, 0.58, 0.88], units: 'fraction' } },
  ],
  'scan.tiff': [
    // An OCR tool's box: fractions of the page from the top-left corner.
    { id: '1', label: '[1]', target: { type: 'region', page: 1, box: [0.08, 0.1, 0.84, 0.25], units: 'fraction' } },
    { id: '2', label: '[2]', target: { type: 'pages', from: 1 } },
  ],
};

export type ProviderId = 'claude' | 'openai' | 'gemini' | 'azure' | 'textract';

export interface ProviderExample {
  id: ProviderId;
  name: string;
  /** The sample the example payload cites. */
  sample: string;
  /** The adapter call, as code: shown in the snippet and above the editor. */
  call: string;
  /** What to paste. */
  hint: string;
  payload: unknown;
}

/**
 * Small provider responses, shaped as each API returns them, that cite a sample. Each has one item
 * the adapter skips, so the skipped list and its reasons show too.
 */
export const PROVIDER_EXAMPLES: ProviderExample[] = [
  {
    id: 'claude',
    name: 'Claude',
    sample: 'report.pdf',
    call: 'fromClaude(message, { documentIndex: 0 })',
    hint: 'A Messages API response, or its content, from a request with citations enabled on the document.',
    payload: {
      role: 'assistant',
      content: [
        { type: 'text', text: 'The report says rendering happens off the main thread' },
        {
          type: 'text',
          text: ', in a worker.',
          citations: [{ type: 'page_location', cited_text: 'This PDF is drawn with pdf.js running in a Web Worker. ', document_index: 0, document_title: 'report.pdf', start_page_number: 1, end_page_number: 2 }],
        },
        { type: 'text', text: ' Zooming keeps text sharp' },
        {
          type: 'text',
          text: ' because pages are drawn again.',
          citations: [
            { type: 'page_location', cited_text: 'Pages are re-rendered at the new scale so text stays sharp.', document_index: 0, document_title: 'report.pdf', start_page_number: 1, end_page_number: 2 },
            { type: 'web_search_result_location', cited_text: 'Canvas rendering is resolution independent…', url: 'https://example.com/canvas', title: 'Canvas', encrypted_index: 'Eo8BCi…' },
          ],
        },
      ],
    },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    sample: 'report.docx',
    call: 'fromOpenAI(response)',
    hint: "A Responses API response from file search, requested with include: ['file_search_call.results'].",
    payload: {
      output: [
        {
          type: 'file_search_call',
          id: 'fs_1',
          status: 'completed',
          queries: ['support tickets about previews'],
          results: [
            { file_id: 'file-report', filename: 'report.docx', score: 0.92, text: 'Support tickets about previews fell by 60%.' },
            { file_id: 'file-report', filename: 'report.docx', score: 0.41, text: 'Delivery stayed on schedule through the quarter.' },
          ],
        },
        {
          type: 'message',
          role: 'assistant',
          content: [
            {
              type: 'output_text',
              text: 'Support tickets fell by 60%. See also the blog post.',
              annotations: [
                { type: 'file_citation', file_id: 'file-report', filename: 'report.docx', index: 28 },
                { type: 'url_citation', url: 'https://example.com/blog', title: 'Blog', start_index: 29, end_index: 52 },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    id: 'gemini',
    name: 'Gemini',
    sample: 'README.md',
    call: 'fromGemini(response)',
    hint: 'A generateContent response, a candidate, or its groundingMetadata, from a model grounded on your documents.',
    payload: {
      candidates: [
        {
          content: { role: 'model', parts: [{ text: 'It previews documents without a server, and renders Markdown with markdown-it.' }] },
          groundingMetadata: {
            groundingChunks: [
              { retrievedContext: { uri: 'gs://docs/README.md', title: 'README.md', text: 'previews documents in the browser — no server, no uploads' } },
              { web: { uri: 'https://example.com', title: 'example.com' } },
            ],
            groundingSupports: [
              { segment: { endIndex: 38, text: 'It previews documents without a server' }, groundingChunkIndices: [0], confidenceScores: [0.94] },
              { segment: { startIndex: 40, endIndex: 79, text: 'and renders Markdown with markdown-it.' }, groundingChunkIndices: [1], confidenceScores: [0.7] },
            ],
          },
        },
      ],
    },
  },
  {
    id: 'azure',
    name: 'Azure Document Intelligence',
    sample: 'report.pdf',
    call: 'fromAzureLayout(analyzeResult.paragraphs, { pages: analyzeResult.pages })',
    hint: 'The analyzeResult of a layout or prebuilt model. Its paragraphs become citations.',
    payload: {
      pages: [{ pageNumber: 1, width: 8.5, height: 11, unit: 'inch' }],
      paragraphs: [
        { role: 'title', content: 'Rendered in your browser', boundingRegions: [{ pageNumber: 1, polygon: [0.75, 0.9, 5.2, 0.9, 5.2, 1.4, 0.75, 1.4] }] },
        { content: 'This PDF is drawn with pdf.js running in a Web Worker.', boundingRegions: [{ pageNumber: 1, polygon: [0.75, 1.6, 7.6, 1.6, 7.6, 2.4, 0.75, 2.4] }] },
        { content: 'A paragraph with a broken region', boundingRegions: [{ pageNumber: 0, polygon: [] }] },
      ],
    },
  },
  {
    id: 'textract',
    name: 'AWS Textract',
    sample: 'scan.tiff',
    call: "fromTextract(response, { types: ['LINE'] })",
    hint: 'An AnalyzeDocument or DetectDocumentText response, or its Blocks.',
    payload: {
      Blocks: [
        { BlockType: 'PAGE', Id: 'p1', Page: 1, Geometry: { BoundingBox: { Left: 0, Top: 0, Width: 1, Height: 1 } } },
        { BlockType: 'LINE', Id: 'l1', Page: 1, Text: 'First line of the scan', Geometry: { BoundingBox: { Left: 0.08, Top: 0.1, Width: 0.84, Height: 0.06 } } },
        { BlockType: 'LINE', Id: 'l2', Page: 1, Text: 'Second line', Geometry: { BoundingBox: { Left: 0.08, Top: 0.2, Width: 0.6, Height: 0.06 } } },
        { BlockType: 'LINE', Id: 'l3', Page: 1, Text: 'Third line', Geometry: { BoundingBox: { Left: 0.08, Top: 0.3, Width: 0.5, Height: 0.06 } } },
        { BlockType: 'LINE', Id: 'l4', Page: 1, Text: 'A line with no geometry' },
      ],
    },
  },
];

const TYPES = ['quote', 'chars', 'pages', 'region', 'cells', 'slide'] as const;

/**
 * Check pasted citations and say what is wrong, item by item, in words a reader can act on. The
 * viewer itself also rejects bad numbers; this catches shape mistakes before they reach it.
 */
export function parseCitations(json: string): { citations: Citation[]; error?: undefined } | { citations?: undefined; error: string } {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (e) {
    return { error: `Not valid JSON: ${(e as Error).message}` };
  }
  if (!Array.isArray(value)) return { error: 'Expected an array of citations: [{ "id": "1", "target": { "type": "quote", "quote": "…" } }].' };
  const ids = new Set<string>();
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  for (const [i, c] of value.entries()) {
    const at = `Citation ${i + 1}`;
    if (!c || typeof c !== 'object' || Array.isArray(c)) return { error: `${at}: expected an object with id and target.` };
    const { id, label, target } = c as Record<string, unknown>;
    if (typeof id !== 'string' || !id) return { error: `${at}: "id" must be a non-empty string.` };
    if (ids.has(id)) return { error: `${at}: the id "${id}" is used twice.` };
    ids.add(id);
    if (label !== undefined && typeof label !== 'string') return { error: `${at}: "label" must be a string.` };
    if (!target || typeof target !== 'object') return { error: `${at}: "target" is missing.` };
    const t = target as Record<string, unknown>;
    if (!TYPES.includes(t.type as (typeof TYPES)[number])) return { error: `${at}: target.type must be one of ${TYPES.join(', ')}.` };
    switch (t.type) {
      case 'quote':
        if (typeof t.quote !== 'string' || !t.quote.trim()) return { error: `${at}: a quote target needs a non-empty "quote".` };
        break;
      case 'chars':
        if (!num(t.start) || !num(t.end)) return { error: `${at}: a chars target needs numbers "start" and "end".` };
        break;
      case 'pages':
        if (!num(t.from)) return { error: `${at}: a pages target needs a number "from".` };
        break;
      case 'region':
        if (!num(t.page)) return { error: `${at}: a region target needs a number "page".` };
        if (!['fraction', 'pt', 'px', 'in'].includes(t.units as string)) return { error: `${at}: a region target needs "units": fraction, pt, px or in.` };
        if (!Array.isArray(t.box) && !Array.isArray(t.polygon)) return { error: `${at}: a region target needs a "box" [x, y, w, h] or a "polygon".` };
        break;
      case 'cells':
        if (typeof t.range !== 'string' || (typeof t.sheet !== 'string' && !num(t.sheet))) return { error: `${at}: a cells target needs a "sheet" and a "range" such as "B2:D4".` };
        break;
      case 'slide':
        if (!num(t.slide)) return { error: `${at}: a slide target needs a number "slide".` };
        break;
    }
  }
  return { citations: value as Citation[] };
}
