# @openpreview/react

Open Word, Excel, PowerPoint, PDF, OpenDocument, CSV, Markdown, code, images, email and ZIP files inside your React app. Everything is drawn in the browser: files never leave the reader's device and there is no server to run.

**[Docs](https://openpreview.pages.dev/docs) · [Playground](https://openpreview.pages.dev/playground) · [GitHub](https://github.com/sachinabhimay/doc-preview)**

```bash
npm i @openpreview/react
```

```tsx
import { DocViewer } from '@openpreview/react';
import '@openpreview/react/styles.css';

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
| Word (DOCX, DOCM, DOTX) | Paged layout, styles, tables, headers and footers, footnotes, comments, charts |
| Excel (XLSX, XLSM, XLTX) | Sheet tabs, number formats, merges, frozen panes, charts, conditional formatting, 100,000-row sheets |
| PowerPoint (PPTX, PPSX, POTX) | Masters and layouts, 187 preset shapes, tables, charts, notes, presenter mode |
| PDF | pdf.js in a worker, selectable text, passwords, smooth 1,000-page files |
| OpenDocument (ODT, ODS, ODP) | Through the same Word, Excel and PowerPoint renderers |
| CSV, TSV, JSON, XML | Delimiter detection, a million rows windowed, JSON tree |
| Markdown, code, text, notebooks | Shiki highlighting, sanitised Markdown, Jupyter outputs, huge logs |
| Images | PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG, TIFF, HEIC, EMF, WMF |
| Email and archives | EML, MSG, ZIP; attachments and entries open in a nested viewer |
| HTML, audio, video | Sandboxed HTML, native media players |

Also built in: search, thumbnails and outline, zoom and rotation, printing, keyboard shortcuts, translations and right-to-left UI, screen-reader support, password-protected files, and headless hooks for building your own UI.

## Licence

MIT
