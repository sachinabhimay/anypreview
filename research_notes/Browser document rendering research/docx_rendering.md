# Browser-only DOCX (and DOC/RTF/ODT) rendering for a React component library — state as of Nov 2026

Data in this note was collected on 2026-11-21. npm and GitHub figures came from the live registry and API on that day. Vendor feature matrices are self-reported and have not been independently tested.

## Q1. JS library comparison: license, maintenance, size, fidelity

### Takeaway
There are now three tiers of browser DOCX rendering:
1. **HTML-flow converters** (mammoth, docx-preview). These are small and permissively licensed, but not page-accurate.
2. **True layout engines** that measure text and paginate like Word: eigenpal docx-editor (Apache-2.0 core plus a commercial "Pro" tier) and SuperDoc (AGPL-3.0, which now also depends on a proprietary engine).
3. **Commercial or office-suite ports** (Syncfusion, OnlyOffice-WASM, LibreOffice-WASM).

For a permissively licensed React viewer aiming at Word-like fidelity, the most capable candidate is the Apache-2.0 `@docx-editor.dev/core`. docx-preview is the lightweight fallback.

### Cited Findings

**docx-preview (VolodymyrBaydalka/docxjs)**
- Status and size:
  - Apache-2.0, latest 0.4.1 published 2026-09-21. Its only runtime dependency is jszip. — [npm registry](https://registry.npmjs.org/docx-preview)
  - Releases: 0.4.0 on 2026-07-07, 0.3.6 on 2025-07-22, 0.3.5 on 2025-03-18, so it is active but on a slow cadence. — [GitHub releases API](https://api.github.com/repos/VolodymyrBaydalka/docxjs/releases)
  - 2,158 stars and 109 open issues; last push 2026-09-21. — [GitHub API](https://api.github.com/repos/VolodymyrBaydalka/docxjs)
  - Bundlephobia: 172 KB minified, about 48.7 KB gzipped. — [bundlephobia](https://bundlephobia.com/package/docx-preview@0.4.1)
- How it renders:
  - It renders DOCX into HTML and tries to preserve HTML semantics, so it "is limited by HTML capabilities". — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
  - Headers, footers, footnotes, endnotes and altChunks render by default. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
- Experimental or opt-in features:
  - Comments (`renderComments`) and tracked changes (`renderChanges`) are experimental and default to off. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
  - Tab-stop calculation is behind `experimental`. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
  - `parseAsync` and `renderDocument` are separate experimental APIs; only `renderAsync` is stable. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
- Known gaps:
  - TOC fields are not supported. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
  - Pagination is not computed. Pages break only on manual `w:br type=page`, on `w:lastRenderedPageBreak` (only if `ignoreLastRenderedPageBreak:false`; the default is true), and on section page-setting changes. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
- Most-reacted open issues show the fidelity gaps:
  - Charts not rendered (#57, #91).
  - Shapes and drawings not rendered (#167, #61).
  - Text boxes not displayed (#80, #97).
  - Image wrap and position wrong, with images covering text (#59, #102).
  - Equation Editor 3.0 objects and shapes missing (#51).
  - Table background and text colour wrong (#174).
  - Bulleted lists wrong (#123).
  - Header/footer issues (#76).
  - CSP issues (#12).
  - Style tab stops ignored (#261).

  Source for all of the above: [GitHub issues search](https://github.com/VolodymyrBaydalka/docxjs/issues)
- Option behaviour: `useBase64URL:false` (the default) uses `URL.createObjectURL` for images and fonts. It extracts and uses embedded fonts unless `ignoreFonts` is set. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)

**mammoth.js**
- Status and size:
  - BSD-2-Clause, latest 1.13.0 published 2026-09-26. — [npm registry](https://registry.npmjs.org/mammoth)
  - 6,346 stars; last push 2026-10-16. — [GitHub API](https://api.github.com/repos/mwilliamson/mammoth.js)
  - Bundlephobia: 304 KB minified, about 92.5 KB gzipped. — [bundlephobia](https://bundlephobia.com/package/mammoth@1.13.0)
- Design intent: it deliberately produces semantic HTML and ignores visual styling. A "Heading 1" paragraph becomes `h1`, but font, size and colour are not copied. — [mammoth README](https://github.com/mwilliamson/mammoth.js)
- Element handling:
  - Table borders and formatting are ignored.
  - Text boxes become separate paragraphs after their anchor paragraph.
  - Comments are off by default.
  - Footnotes and endnotes are supported.

  — [mammoth README](https://github.com/mwilliamson/mammoth.js)
- The README says conversion is "unlikely to be perfect for more complicated documents" and that it does no sanitisation of source documents. — [mammoth README](https://github.com/mwilliamson/mammoth.js)

**eigenpal docx-editor (formerly @eigenpal/docx-js-editor)**
- Naming and status:
  - `@eigenpal/docx-js-editor` is deprecated (last 0.5.3 on 2026-05-31) and was renamed to `@eigenpal/docx-editor-react`. — [jsDelivr README](https://cdn.jsdelivr.net/npm/@eigenpal/docx-js-editor@0.5.3/README.md); [npm registry](https://registry.npmjs.org/@eigenpal%2Fdocx-js-editor)
  - The current line is the `@docx-editor.dev/*` scope at v2.39.0, published 2026-11-18. — [npm search](https://registry.npmjs.org/-/v1/search?text=scope:docx-editor.dev)
  - The repo has 591 stars; last push 2026-11-19. — [GitHub API](https://api.github.com/repos/eigenpal/docx-editor)
- Licensing (open core):
  - Apache-2.0 packages: `core`, `react`, `vue`, `i18n` and `docx-to-markdown`. `fonts` is Apache-2.0 + OFL-1.1 + GUST. — [npm search](https://registry.npmjs.org/-/v1/search?text=scope:docx-editor.dev)
  - Packages under "LicenseRef-EigenPal-Pro-Evaluation-1.0": `pro`, `editor-api`, `docx-to-pdf` and `telemetry`. Their production use requires a commercial agreement. — [npm search](https://registry.npmjs.org/-/v1/search?text=scope:docx-editor.dev); [GitHub README](https://github.com/eigenpal/docx-editor)
- Architecture:
  - It describes itself as a WYSIWYG editor plus a "headless layout engine that runs on both client and server". — [GitHub README](https://github.com/eigenpal/docx-editor)
  - Text measurement uses font bytes: "Pass usable font bytes to measure text for line and page breaks. Fallback measurement can change wrapping and pagination." — [GitHub README](https://github.com/eigenpal/docx-editor)
  - It needs client-only loading under SSR frameworks. — [GitHub README](https://github.com/eigenpal/docx-editor)
- Self-reported render fidelity (vendor matrix, unverified):

  | Render status | Features |
  |---|---|
  | Full | Pagination, headers/footers, merged cells, numbering, paragraph styles, fonts, embedded fonts, inline and floating images with wrap modes, sections, RTL, TOC |
  | Partial | Footnotes/endnotes, table borders/shading, text boxes, basic shapes, charts (Pro), SmartArt/DrawingML diagrams, OMML equations, multi-column, PAGE field |
  | Pro only | Comments and tracked changes (render Full but require Pro), shape effects |
  | Server only | DOCX→PDF export runs on Node only |

  — [docx-editor.dev DOCX fidelity](https://www.docx-editor.dev/docs/2.x/docx-fidelity)
- Unpacked sizes on npm: `@eigenpal/docx-editor-core` 1.9.0 is about 3.5 MB, with dependencies docxtemplater, dompurify, jszip, pizzip and xml-js. I found no bundlephobia figure for the 2.x scope. — [npm registry](https://registry.npmjs.org/@eigenpal%2Fdocx-editor-core)

**SuperDoc (Harbour Enterprises)**
- License: **AGPL-3.0**, with a commercial license available. — [GitHub README](https://github.com/superdoc/docx-editor)
- Status:
  - The `superdoc` package is at 2.34.0, published 2026-11-21, so it is very active. — [npm registry](https://registry.npmjs.org/superdoc)
  - 1,154 stars. — [GitHub API](https://api.github.com/repos/superdoc/docx-editor)
  - The older `@harbour-enterprises/superdoc` is at 1.46.3 (Aug 2026). — [npm registry](https://registry.npmjs.org/@harbour-enterprises%2Fsuperdoc)
- **License warning:**
  - `superdoc` 2.x depends on `@superdoc/docx-engine` (0.33.0, about 121 MB unpacked), which is licensed "SEE LICENSE IN DOCX-ENGINE-LICENSE.md". — [npm registry](https://registry.npmjs.org/@superdoc%2Fdocx-engine)
  - That license states the engine "is proprietary software and is not open source". It permits use only as a dependency of SuperDoc. Production or commercial use needs a written agreement. It contains anti-reverse-engineering clauses and "Prohibited AI Use" clauses. — [DOCX-ENGINE-LICENSE.md via unpkg](https://unpkg.com/@superdoc/docx-engine@0.33.0/DOCX-ENGINE-LICENSE.md)
- Architecture:
  - "The layout engine paginates that state, and the browser paints the resolved pages."
  - On save it writes changes back into the OOXML package rather than rebuilding the file from HTML.
  - It supports `documentMode: 'viewing'`, a `@superdoc/react` wrapper, and an optional `@superdoc/fonts` package of metric-compatible font substitutes.

  — [GitHub README](https://github.com/superdoc/docx-editor)
- Dependencies include vue, pinia, konva, pdfjs-dist and y-websocket, so the footprint is heavy. — [npm registry](https://registry.npmjs.org/superdoc)

**docx4js**
- MIT, last release 3.3.0 on 2024-09-09. Last repo push 2026-03-31, 402 stars, and no license detected on the repo. It is a parser and object model, not a renderer, so it is effectively stale for rendering. — [npm registry](https://registry.npmjs.org/docx4js); [GitHub API](https://api.github.com/repos/lalalic/docx4js)

**Syncfusion React DocumentEditor (commercial)**
- `@syncfusion/ej2-react-documenteditor` 35.2.12 was published 2026-11-18, under "SEE LICENSE IN license", which is proprietary. — [npm registry](https://registry.npmjs.org/@syncfusion%2Fej2-react-documenteditor)

**OnlyOffice React wrapper**
- `@onlyoffice/document-editor-react` 2.3.0 (Oct 2026, Apache-2.0) is only an iframe wrapper around a Document Server, so it is not browser-only by itself. — [npm registry](https://registry.npmjs.org/@onlyoffice%2Fdocument-editor-react)

**Forks**
- `docx-preview-sync` is a fork that adds konva and lodash. Its last release was 0.4.20 on 2024-08-13, so it is stale. — [npm registry](https://registry.npmjs.org/docx-preview-sync)

### Inferences
- For a component library that must stay permissively licensed:
  - The only maintained, page-layout-capable open option found is `@docx-editor.dev/core` (Apache-2.0).
  - Comments and tracked changes rendering there needs the Pro license, so a viewer that must show review markup would either pay or fall back to docx-preview's experimental rendering of those features.
- SuperDoc is now effectively a commercial product for closed-source use, because AGPL applies to the wrapper and the proprietary engine applies to the core. Shipping it inside a reusable component library would push AGPL obligations and the engine license onto every consumer.
- docx-preview is the best lightweight, MIT-like, zero-config baseline: about 49 KB gzipped, with headers, footers, footnotes and styles. What it gets wrong:
  - pagination
  - floating and anchored objects
  - text boxes
  - DrawingML shapes
  - charts
  - SmartArt
  - OMML
  - TOC/fields
- mammoth is unsuitable for a fidelity goal. It is only useful for "reader mode" or text extraction.

### Gaps
- I did not find independent, third-party fidelity benchmarks comparing docx-preview, eigenpal and SuperDoc on a shared corpus. The eigenpal matrix is vendor-reported.
- No gzipped bundle sizes were available for `@docx-editor.dev/core` 2.x or for `superdoc` 2.x, which includes the 121 MB-unpacked engine. These need measuring with a real build.
- I could not verify whether the current Syncfusion DocumentEditor can open DOCX purely client-side. Older versions required a server-side DOCX→SFDT conversion service; that is not verified for 2026.
- For SuperDoc, the support level of footnotes, fields, charts, OMML and columns was not documented on the README.

## Q2. WASM approaches: LibreOffice (ZetaOffice/ZetaJS, LOWA), OnlyOffice, Collabora

### Takeaway
Full office engines in WASM do run purely in the browser. The cost is tens to hundreds of MB to download, a cross-origin-isolation requirement (COOP/COEP for SharedArrayBuffer), and MPL-2.0 or AGPL-3.0 licensing. They are viable as an opt-in "high-fidelity mode", not as a default renderer.

### Cited Findings

**ZetaOffice / ZetaJS (allotropia)**
- ZetaJS is a JS wrapper for embedding and automating WASM builds of LibreOffice ("ZetaOffice") through the UNO API. — [allotropia blog](https://blog.allotropia.de/2024/11/08/launching-zetaoffice/)
- Delivery and requirements:
  - It loads by default from `cdn.zetaoffice.net`.
  - It renders to an HTML canvas.
  - It requires the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers.

  — [allotropia blog](https://blog.allotropia.de/2024/11/08/launching-zetaoffice/)
- Repo status: the `allotropia/zetajs` repo is MIT, has 231 stars, and was last pushed 2026-04-01. — [GitHub API](https://api.github.com/repos/allotropia/zetajs)
- Size history:
  - The size was reduced to "32 MB binary and 15 MB data", with further stripping ongoing. — [SFSCON 2024 slides (allotropia)](https://sfscon.it/wp-content/uploads/2024/11/17307577791742024-11-08-Moritz-Duge-Allotropia-LibreOffice-JavaScript-WebWidget-SFSCON-2024.pdf)
  - The early 2022 LOWA experimental build was about 300 MB. — [The Register 2022](https://www.theregister.com/2022/02/19/webassembly_port_libreoffice/)

**@matbee/libreoffice-converter**
- MPL-2.0, version 2.7.2 published 2026-07-21, about 254 MB unpacked. — [npm registry](https://registry.npmjs.org/@matbee%2Flibreoffice-converter)
- Browser usage:
  - `WorkerBrowserConverter` runs in a Web Worker.
  - It needs COOP/COEP headers for SharedArrayBuffer.
  - The README cites "~240MB initial download (cached after first load)" and "~35ms per conversion after initialization".

  — [README via unpkg](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)
- Formats:
  - Input: doc, docx, odt, rtf and others.
  - Output: pdf, png, svg, html and others.

  — [README via unpkg](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)
- Fonts:
  - The build bundles Latin, Arabic and Hebrew fonts.
  - CJK fonts must be injected separately (the `fonts-cjk.zip` bundle is about 250 MB; the core Latin/Cyrillic/Greek bundle is about 6 MB).

  — [README via unpkg](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)

**@bentopdf/libreoffice-wasm**
- MPL-2.0, version 2.3.1 (2025-12-30), about 78 MB unpacked: "LibreOffice WASM files for browser-based document conversion". — [npm registry](https://registry.npmjs.org/@bentopdf%2Flibreoffice-wasm)

**OnlyOffice in the browser**
- There is no official browser-only build. Community projects replace the Document Server conversion service with x2t compiled to WASM:
  - `ranuts/document`: AGPL-3.0, 2,030 stars, last push 2026-11-06. — [GitHub API](https://api.github.com/repos/ranuts/document)
  - `sweetwisdom/onlyoffice-web-local` (AGPL-3.0) and `electroluxcode/mvp-onlyoffice` (React). — [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Fsweetwisdom%2Fonlyoffice-web-local); [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Felectroluxcode%2Fmvp-onlyoffice)
- A secondary blog post claims about 200 MB of downloads for an OnlyOffice-WASM-based suite (ZIZIYI). This figure is unverified. — [brightcoding blog](https://blog.brightcoding.dev/2026/03/24/office-by-ziziyi-the-privacy-first-office-suite-that-runs-in-your-browser)

### Inferences
- **Collabora Online** is a server (COOL) that streams tiles. I found no browser-only Collabora build. For a pure browser, the LibreOffice options are therefore ZetaOffice or LOWA-derived builds. This conclusion is from knowledge plus the absence of results; it was not directly sourced.
- LibreOffice-WASM gives the best fidelity of any free browser option for DOCX→PDF/PNG, but it is "LibreOffice fidelity", not Word fidelity. LibreOffice's DOCX import differs from Word on things like floating-object layout and some fields.
- The real cost is the 47 MB to 240 MB first load. Lazy-load it only on demand, cache it with Cache Storage or a Service Worker, and note that it forces COOP/COEP onto the host app. COOP/COEP can break third-party embeds, which matters for a component library whose consumers control the headers.
- LibreOffice core is MPL-2.0, which is file-level copyleft and acceptable for most uses. OnlyOffice-based routes are AGPL-3.0, which is problematic for a distributable library.

### Gaps
- I found no measured cold-start times (WASM compile and instantiate plus document load) for ZetaOffice in 2026. The current total ZetaOffice CDN download size was also not found; the latest number is the late-2024 figure of 32 + 15 MB.
- The ZetaOffice CDN binary license or terms of use were not stated in the launch post.

## Q3. DOCX → PDF in the browser, then pdf.js?

### Takeaway
Yes, this is possible fully client-side with LibreOffice-WASM (for example `@matbee/libreoffice-converter` in a Worker), followed by rendering with pdf.js. The cost is large downloads and LibreOffice-grade, not Word-grade, layout. eigenpal's DOCX→PDF is Node-only and Pro-licensed.

### Cited Findings
- `@matbee/libreoffice-converter` converts DOCX to PDF in a browser worker, with a listed output of pdf, png, jpg and svg. It needs about 240 MB on the initial download and COOP/COEP. — [README via unpkg](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)
- eigenpal's `@docx-editor.dev/docx-to-pdf` is "Convert DOCX to PDF on Node.js" and carries the Pro evaluation license. — [GitHub README](https://github.com/eigenpal/docx-editor); [npm search](https://registry.npmjs.org/-/v1/search?text=scope:docx-editor.dev)
- SuperDoc 2.x lists `pdfjs-dist` as a dependency. — [npm registry](https://registry.npmjs.org/superdoc)

### Inferences
- The PDF route gives perfect page virtualization for free, because pdf.js renders page by page. It loses text reflow, editing and DOCX semantics (comments as data, tracked changes as data).
- A pragmatic architecture:
  1. Make the fast HTML or layout-engine renderer the default.
  2. Offer "Exact print preview" via LibreOffice-WASM to PDF, loaded on demand.

### Gaps
- No side-by-side fidelity comparison was found between LibreOffice-WASM PDF output and Word PDF output for complex DOCX.

## Q4. How pagination works and approaches for accurate page breaking

### Takeaway
DOCX stores flow, not pages. Accurate pagination requires your own line-layout engine with real font metrics, as eigenpal and SuperDoc do. HTML renderers like docx-preview only split pages at explicit breaks or at Word's cached `lastRenderedPageBreak` hints.

### Cited Findings
- docx-preview breaks pages only on manual page breaks, on `lastRenderedPageBreak` (opt-in), and on page-setting changes. It recommends that authors insert manual breaks. It explicitly declines "realtime pagination" for performance reasons. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
- eigenpal measures text using font bytes for line and page breaks. It warns that fallback fonts change wrapping and pagination. — [GitHub README](https://github.com/eigenpal/docx-editor)
- SuperDoc: "The layout engine paginates that state, and the browser paints the resolved pages." It ships metric-compatible substitute fonts. — [SuperDoc README](https://github.com/superdoc/docx-editor)
- LibreOffice-WASM does full layout internally; CJK and other script fonts must be supplied. — [matbee README](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)

### Inferences
Approaches, ordered by fidelity:

1. **Trust `lastRenderedPageBreak`.**
   - These markers are cheap to use and match Word's last save.
   - They are absent in files generated by docx libraries, Google Docs and some LibreOffice saves, and they go stale whenever fonts differ.
   - Rendering also has to handle a paragraph split mid-way across pages.
2. **Post-render DOM measurement.** Render the flow into a fixed-width page box, measure with `getBoundingClientRect`, then split blocks at overflow (paragraph-line splitting through Range rects, and table-row splitting with repeated header rows).
   - This is moderately accurate.
   - It is slow on large documents because of layout thrash.
   - Browser line breaking differs from Word's: kerning, justification, widow/orphan control, keep-with-next and the "compat" options.
3. **Own layout engine.**
   - Shape text using real font metrics (fontkit, harfbuzzjs WASM, or canvas `measureText`).
   - Compute lines, then pages, then position floats.
   - This is what eigenpal and SuperDoc do, and it is the only route to near-Word accuracy.
   - It also enables virtualization, because page geometry is known before painting.

Font substitution dominates accuracy. Without Calibri, Cambria or Times metrics, use metric-compatible fonts (Carlito for Calibri, Caladea for Cambria, Liberation for Arial, Times and Courier), or fonts embedded in the DOCX. This is standard knowledge, not sourced here; eigenpal and SuperDoc both ship substitute font packages ([eigenpal](https://github.com/eigenpal/docx-editor), [SuperDoc](https://github.com/superdoc/docx-editor)).

### Gaps
- No published accuracy numbers were found (for example, "% of pages matching Word") for any JS engine.

## Q5. Legacy .doc / RTF / ODT client-side options

### Takeaway
The pure-JS options for .doc, RTF and ODT are stale and low-fidelity. The only high-quality browser-only route for all three is LibreOffice-WASM, converting to PDF or to DOCX and then using the DOCX renderer.

### Cited Findings
- **rtf.js** (tbluemel): MIT, last release 3.0.9 in July 2022, last push 2023-08-19, 164 stars. It is unmaintained. — [npm registry](https://registry.npmjs.org/rtf.js); [GitHub API](https://api.github.com/repos/tbluemel/rtf.js)
- **SheetJS js-word** (`word` on npm):
  - Apache-2.0, last release 0.4.0 in July 2020, last push 2022. — [npm registry](https://registry.npmjs.org/word); [GitHub API](https://api.github.com/repos/SheetJS/js-word)
  - It claims a clean-room parser for MS-CFB, MS-DOC and RTF, but it does text-level parsing, not rendering. — [js-word GitHub](https://github.com/SheetJS/js-word)
- **WebODF**: last push 2020-02-04, 805 stars, effectively dead. — [GitHub API](https://api.github.com/repos/webodf/WebODF)
- **@iarna/rtf-to-html**: ISC, last release 2018. — [npm registry](https://registry.npmjs.org/@iarna%2Frtf-to-html)
- **Thinkfree Office Binary Converter**: converts .doc to .docx locally in the browser, from a commercial vendor. — [Thinkfree docs](https://www.developers.thinkfree.com/docs/office-binary-converter/)
- **officeparser**: MIT, 8.9.0 (2026-11-18). It extracts text and AST, not a visual rendering, and pulls in pdfjs-dist and tesseract.js. — [npm registry](https://registry.npmjs.org/officeparser)
- **LibreOffice-WASM (`@matbee/libreoffice-converter`)**: accepts doc, rtf and odt, and outputs docx, pdf or html. — [README via unpkg](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)
- The binary .doc format is documented in Microsoft's Word 97-2007 spec. — [Microsoft spec PDF](https://download.microsoft.com/download/0/b/e/0be8bdd7-e5e8-422a-abfd-4342ed7ad886/word97-2007binaryfileformat(doc)specification.pdf)

### Inferences
- Recommended pipeline: lazy-load LibreOffice-WASM, convert .doc, .rtf or .odt to .docx (or PDF), then feed the result through the same DOCX renderer. This keeps one rendering path.
- rtf.js remains usable for simple RTF (it also ships WMF and EMF renderers, which is useful for RTF and DOC images), but it has had no updates since 2022.
- For ODT, there is no maintained pure-JS visual renderer.

### Gaps
- I found no maintained pure-JS ODT renderer, and no evaluation of how complete Thinkfree's .doc→.docx conversion is.

## Q6. Efficiency: workers, lazy images, incremental rendering, virtualization prep

### Takeaway
Parse off the main thread: unzip and parse the XML in a Worker. Keep images as Blob URLs created lazily. Pick a renderer whose layout model exposes page geometry. Virtualization is only possible once pagination is computed, so it is not feasible with docx-preview's DOM-flow output.

### Cited Findings
- docx-preview:
  - It uses `URL.createObjectURL` for images and fonts by default (`useBase64URL:false`). This avoids base64 memory bloat. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
  - Its parse and render split (`parseAsync` / `renderDocument`) exists but is experimental. — [docxjs README](https://github.com/VolodymyrBaydalka/docxjs)
- LibreOffice-WASM conversion is designed to run in a Web Worker (`WorkerBrowserConverter`), at about 35 ms per conversion after init per the vendor. — [matbee README](https://unpkg.com/@matbee/libreoffice-converter@2.7.2/README.md)
- The eigenpal engine is "headless" and runs on client and server, which implies that layout is separable from painting. — [GitHub README](https://github.com/eigenpal/docx-editor)
- SuperDoc keeps a model, then paginated layout, then paint. — [SuperDoc README](https://github.com/superdoc/docx-editor)

### Inferences
Plan for later virtualization:

1. Unzip (JSZip or fflate) and parse the XML in a Worker into a serializable document model. DOMParser is unavailable in Workers, so use a JS XML parser (xml-js, @xmldom/xmldom, saxes).
2. Run layout, either in the Worker using OffscreenCanvas `measureText` and font bytes, or on the main thread in chunks. Produce a page list with per-page block ranges and heights.
3. Render only the visible pages and their neighbours, using a virtual list keyed by page index with known page heights from `sectPr` (`pgSz`/`pgMar`).
4. Decode images lazily per page with `createImageBitmap` or `<img loading=lazy>` on Blob URLs, and revoke the object URLs when pages unmount.
5. Load fonts via the FontFace API from embedded `word/fonts` (after de-obfuscating `.odttf` with the font key) or from substitute packages, before layout.

Also:
- docx-preview renders the whole document into the DOM in one pass, so large documents (hundreds of pages) mean large DOMs. It has no built-in virtualization and no page model to virtualize against, because page breaks are only hints.
- For PDF routes, pdf.js already supports per-page lazy rendering.

### Gaps
- No published performance benchmarks (parse and render time, memory) were found for docx-preview, eigenpal or SuperDoc on large documents.
- I could not confirm whether eigenpal or SuperDoc run layout in a Worker or virtualize page painting by default.
