# @anypreview/react

A React document viewer and editor. Open Word, Excel, PowerPoint, PDF, OpenDocument, CSV, Markdown, code, images, email and ZIP files inside your React app, fill PDF forms, annotate PDFs and edit Word, Excel and CSV files, saving them back in their own format, and highlight the passages an AI answer cites. Everything runs in the browser: files never leave the reader's device and there is no server to run.

**[Docs](https://anypreview.pages.dev/docs) · [Playground](https://anypreview.pages.dev/playground) · [GitHub](https://github.com/sachinabhimay/anypreview)**

```bash
npm i @anypreview/react
```

```tsx
import { DocViewer } from '@anypreview/react';
import '@anypreview/react/styles.css';

export function Preview({ file }: { file: File }) {
  return (
    <div style={{ height: 640 }}>
      <DocViewer source={file} />
    </div>
  );
}
```

`source` takes a `File`, `Blob`, `ArrayBuffer`, `Uint8Array`, a URL, or `{ url, headers, credentials }`.

## What it opens

| Format | Highlights |
| --- | --- |
| Word (DOCX, DOCM, DOTX) | Paged layout, styles, tables, headers and footers, footnotes, comments, tracked changes, charts |
| Excel (XLSX, XLSM, XLTX) | Sheet tabs, number formats, merges, frozen panes, tables, charts, conditional formatting, a status bar and name box, 100,000-row sheets |
| PowerPoint (PPTX, PPSX, POTX) | Masters and layouts, 187 preset shapes, tables, charts, notes, presenter mode |
| PDF | pdf.js in a worker, selectable text, passwords, smooth 1,000-page files |
| OpenDocument (ODT, ODS, ODP) | Through the same Word, Excel and PowerPoint renderers |
| Office 97–2003 (DOC, XLS, PPT) | Through the same Word, Excel and PowerPoint renderers, for viewing |
| Rich Text Format (RTF) | Through the Word renderer: lists, tables, pictures, links, footnotes |
| CSV, TSV, JSON, XML | Delimiter detection, a million rows windowed, JSON tree |
| Markdown, code, text, notebooks | Shiki highlighting, sanitised Markdown, Jupyter outputs, huge logs |
| Images | PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG, TIFF, HEIC, EMF, WMF |
| Email and archives | EML, MSG, ZIP; attachments and entries open in a nested viewer |
| HTML, audio, video | Sandboxed HTML, native media players |

## Editing (experimental)

Turn editing on and the same viewer can change documents, saving them back in their own format:

```tsx
<DocViewer source={file} edit onSave={(bytes) => upload(bytes)} />
```

| Format | What can be edited |
| --- | --- |
| PDF | Highlights, text, drawings and images (pdf.js's editors), and form fields. Saved as an incremental update |
| CSV, TSV | Cells, rows and columns, spreadsheet-style. Untouched rows are kept byte for byte |
| Excel (XLSX) | Cell values and formulas, with the formula bar; insert, delete, hide and unhide rows and columns, with every reference moving as in Excel. Only the changed parts are rewritten |
| Word (DOCX) | Paragraph text in place, keeping each run's formatting; split and join paragraphs; bold, italic, underline; accept or reject tracked changes. Only the edited paragraphs change |

Undo and redo, a save status, autosave, a leave guard and optional drafts (unsaved changes kept in IndexedDB with `@anypreview/react/drafts-indexeddb`) come with it. Nothing is stored or sent unless you handle `onSave`. See [Editing](https://anypreview.pages.dev/docs/guides/editing).

## Citations

Show where an AI answer came from. Pass the citations a model returned (quotes, character ranges, pages or boxes on a page) and the viewer finds each one, highlights it and scrolls to it. `showCitations` adds a side panel that lists them with their status:

```tsx
import { DocViewer, type Citation } from '@anypreview/react';

const citations: Citation[] = [
  { id: '1', label: '[1]', target: { type: 'quote', quote: 'Revenue grew by 12 percent', page: 2 } },
  { id: '2', label: '[2]', target: { type: 'region', page: 1, box: [0.12, 0.31, 0.42, 0.05], units: 'fraction' } },
];

<DocViewer source={file} citations={citations} showCitations />;
```

Adapters in `@anypreview/react/citations` turn Claude, OpenAI, Gemini, Azure Document Intelligence and AWS Textract output into citations: `const { citations } = fromClaude(message, { documentIndex: 0 })`. See [Citations](https://anypreview.pages.dev/docs/guides/citations), [Citation adapters](https://anypreview.pages.dev/docs/guides/citation-adapters), or [try them in the playground](https://anypreview.pages.dev/playground?sample=report.pdf&citations=examples).

Also built in: search, thumbnails and outline, zoom and rotation, printing, keyboard shortcuts, translations and right-to-left UI, screen-reader support, password-protected files, and headless hooks for building your own UI.

## Licence

MIT
