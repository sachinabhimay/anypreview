import type { DetectionResult } from '@anypreview/core';
import type { ParseKind } from './parsers';
import { preloadParser } from './parser-loaders';
import type { RendererDefinition } from './types';

/** Load a renderer together with the parser of its usual format, so they arrive as one step. */
const withParser =
  (load: RendererDefinition['load'], kind: ParseKind): RendererDefinition['load'] =>
  () =>
    Promise.all([load(), preloadParser(kind)]).then(([mod]) => mod);

/** Built-in renderers. Each one is code-split and only downloaded when a matching file opens. */
export const defaultRenderers: RendererDefinition[] = [
  { id: 'pdf', kinds: ['pdf'], load: () => import('./renderers/pdf/PdfRenderer'), zoom: 'native', rotate: true, fit: true },
  // TIFF: our own decoder (all browsers, multi-page, fax), shown as pages.
  { id: 'tiff', kinds: ['image'], test: (d) => d.mime === 'image/tiff', priority: 1, load: () => import('./renderers/TiffRenderer'), zoom: 'native', rotate: true, fit: true, search: false },
  { id: 'image', kinds: ['image', 'svg'], load: () => import('./renderers/ImageRenderer'), zoom: 'native', rotate: true, fit: true, search: false },
  { id: 'code', kinds: ['code', 'text', 'xml'], load: () => import('./renderers/CodeRenderer'), zoom: 'css' },
  { id: 'markdown', kinds: ['markdown'], load: () => import('./renderers/MarkdownRenderer'), zoom: 'css' },
  // Pages without scripts are drawn in a same-origin frame that search reads; with scripts the
  // frame's origin is opaque and search and text citations are off (C6).
  { id: 'html', kinds: ['html'], load: () => import('./renderers/HtmlRenderer'), zoom: 'native', search: (o) => !o.html?.allowScripts },
  { id: 'csv', kinds: ['csv', 'tsv'], load: withParser(() => import('./renderers/CsvRenderer'), 'csv'), zoom: 'css' },
  { id: 'json', kinds: ['json'], load: withParser(() => import('./renderers/JsonRenderer'), 'json'), zoom: 'css', ownText: true },
  {
    id: 'xlsx',
    // Excel 97–2003 (.xls) and ODS are read into the same workbook model.
    kinds: ['xlsx', 'xls', 'ods'],
    // XLSB is a binary format; it falls through to the unsupported view for now. Protected .xls
    // files and Excel 5/95 get the unsupported view's message (spec §5).
    test: (d) => d.ext !== 'xlsb' && !d.encrypted && !d.unsupportedVersion,
    // An .xls's parser is its own chunk, fetched when such a file opens (prefetchParser).
    load: withParser(() => import('./renderers/xlsx/XlsxRenderer'), 'xlsx'),
    // Zoom scales only the grid so the formula bar and sheet tabs stay put.
    zoom: 'native',
  },
  {
    id: 'docx',
    // ODT and RTF are read into the Word document model and laid out the same way.
    kinds: ['docx', 'odt', 'rtf'],
    test: (d) => !d.encrypted,
    // The RTF parser is its own chunk, fetched when such a file opens (prefetchParser).
    load: withParser(() => import('./renderers/docx/DocxRenderer'), 'docx'),
    ownText: true,
    // Zoom scales the pages; layout is measured at 100% so page breaks don't move.
    zoom: 'native',
    fit: true,
  },
  {
    // Word 97–2003: read into the Word model by its own parser chunk; older versions and protected
    // files fall through to the unsupported view, which says why.
    id: 'doc',
    kinds: ['doc'],
    test: (d) => !d.encrypted && !d.unsupportedVersion,
    load: withParser(() => import('./renderers/docx/DocxRenderer'), 'doc'),
    ownText: true,
    zoom: 'native',
    fit: true,
  },
  {
    id: 'pptx',
    // PowerPoint 97–2003 (.ppt) and ODP are read into the same slide model.
    kinds: ['pptx', 'ppt', 'odp'],
    // Protected files and PowerPoint 95 get the unsupported view's message (spec §5).
    test: (d) => !d.encrypted && !d.unsupportedVersion,
    // A .ppt's parser is its own chunk, fetched when such a file opens (prefetchParser).
    load: withParser(() => import('./renderers/pptx/PptxRenderer'), 'pptx'),
    zoom: 'native',
    fit: true,
  },
  { id: 'media', kinds: ['video', 'audio'], load: () => import('./renderers/MediaRenderer'), zoom: 'none', search: false },
  { id: 'notebook', kinds: ['notebook'], load: () => import('./renderers/NotebookRenderer'), zoom: 'css' },
  // Archives and mail show the files inside in nested viewers of their own.
  { id: 'zip', kinds: ['zip'], load: () => import('./renderers/ZipRenderer'), zoom: 'none' },
  { id: 'email', kinds: ['email'], load: () => import('./renderers/EmailRenderer'), zoom: 'none', ownText: true },
];

export const fallbackRenderer: RendererDefinition = {
  id: 'unsupported',
  kinds: [],
  load: () => import('./renderers/UnsupportedRenderer'),
  zoom: 'none',
  search: false,
};

export function pickRenderer(renderers: RendererDefinition[], detection: DetectionResult): RendererDefinition {
  const matches = renderers
    .filter((r) => r.kinds.includes(detection.kind) && (!r.test || r.test(detection)))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return matches[0] ?? fallbackRenderer;
}
