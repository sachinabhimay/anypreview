# Browser-only PDF and Image Rendering Engines (state as of Nov 2026)

Research date: 2026-11-21. Scope: client-side rendering in a React component library. Items labelled "(prior knowledge, verify)" come from the researcher's background knowledge and were not re-confirmed with a live source in this session.

## PDF engines: pdf.js vs PDFium-WASM (EmbedPDF) vs MuPDF.js vs React wrappers

### Takeaway
pdf.js (Apache-2.0) is still the default: very actively maintained (v6.x line through Nov 2026), and it now offloads canvas drawing to a dedicated renderer worker. PDFium-WASM through EmbedPDF (MIT/Apache-2.0) is the strongest permissive alternative when you need Chrome-grade fidelity, forms, annotations and redaction, at the cost of a WASM download of about 2.7 MB gzipped. MuPDF.js is AGPL-3.0 (or a paid commercial license), so it is ruled out for a commercial component library unless you buy a license. react-pdf (wojtekmaj, MIT) is a thin, solid React wrapper over pdfjs-dist.

### Cited Findings
**pdf.js / pdfjs-dist (Mozilla, Apache-2.0)**
- Release cadence is roughly monthly. v6.5.438 (01 Nov), v6.4.299 (03 Oct), v6.3.289 (29 Aug), v6.2.108 (28 Jul), v6.1.200 (27 Jun), v6.0.227 (30 May, major), v5.7.284 (27 Apr), v5.6.205 (29 Mar), v5.5.207 (01 Mar), v5.4.624 (01 Feb) — [mozilla/pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- v6.5.438: `[api-minor]` canvas drawing operations are offloaded to a new renderer worker. It yields via MessageChannel, caches operator lists, and falls back to main-thread rendering when the worker fails. It also fixes JPX images with subsampled or mismatched components — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- v6.0.227 (major): raised the minimum supported browsers and removed polyfills (exact versions are cut off in the notes). `getDocument()` must now be passed a parameter object, and `PDFDocumentProxy.prototype.destroy` was removed. `ImageDecoder` is used by default on Chrome. The JBIG2/CCITT and JPX decoders now share a `WasmImage` base class — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- v6.2.108 added digital signature and certificate verification and playback of sound annotations. v6.3.289 changed `getJSActions`/`getFieldObjects` to return Maps and `getPermissions` to return a Set. v6.1.200 removed `PageViewport.convertToViewportRectangle`, draws non-isolated blend groups against their backdrop, and uses checkbox/radio appearance streams from the PDF — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- WASM decoders: v5.4.624 uses PDFium's JBIG2 decoder compiled to WASM. v5.5.207 adds Brotli decompression and PDFium's CCITTFax decoder, and raises the minimum Chrome version to 118. v5.7.284 adds a small WASM compiler for PostScript functions and requires Node 22 — [pdf.js releases (part 2)](https://github.com/mozilla/pdf.js/releases)
- pdfjs-dist now ships a `wasm/` directory (JPEG 2000 / JBIG2 decoders, passed as `wasmUrl`), alongside `cmaps/` (`cMapUrl`) and `standard_fonts/` (`standardFontDataUrl`) — [wojtekmaj/react-pdf README](https://github.com/wojtekmaj/react-pdf)
- Version metadata is inconsistent across sources. npm mirrors show stale 5.4.x snapshots while GitHub shows 6.x, so confirm with `npm view pdfjs-dist version` — [npm pdfjs-dist](https://npmjs.com/package/pdfjs-dist), [newreleases 5.7.284](https://newreleases.io/project/npm/pdfjs-dist/release/5.7.284)

**PDFium WASM: @embedpdf/pdfium and EmbedPDF viewer**
- `@embedpdf/pdfium` 2.14.3 is MIT and bundles PDFium WASM under Apache-2.0 (LICENSE.pdfium). It lists high-fidelity rendering, text extraction and search, form filling, annotations, digital signature verification, and PDF modification/creation. It initializes with `init({ wasmBinary })` followed by `PDFiumExt_Init()` — [@embedpdf/pdfium README](https://cdn.jsdelivr.net/npm/@embedpdf/pdfium@2.14.3/README.md)
- The current EmbedPDF main README (v3 line, `@embedpdf/viewer@3`) says the whole project is **Apache-2.0**: viewer, engine, plugins, and all `@embedpdf/*` packages. It runs on "EmbedPDF Runtime", an Apache-2.0 fork of PDFium. Packages: `@embedpdf/viewer`, `-react`, `-vue`, `-svelte`, `-angular`, plus headless variants. Features: annotations (highlight, ink, notes, shapes, stamps, comment replies), form fill and form building, signatures, true redaction, search, text selection, thumbnails, outline, attachments, print, page editing with undo, measurement, and RTL. The related CloudPDF server is Fair Source (FCL-1.0-ALv2), not open source — [EmbedPDF README](https://cdn.jsdelivr.net/gh/embedpdf/embed-pdf-viewer@main/README.md). **Conflict:** older package READMEs and the EmbedPDF website say MIT ([EmbedPDF site](https://www.embedpdf.com/react-pdf-viewer)). Both licenses are permissive, but check the LICENSE file of the exact version you install.
- Size (from the launch post): about 77 kB gzipped main JS, about 43 kB worker, and about 2.7 MB `pdfium.wasm` (gzipped, loaded separately). By default PDFium runs in a Web Worker (`worker={true}`). A relative `wasmUrl` can fail because the worker is built from a blob URL, so use an absolute path or a full URL. The project claims tiling plus viewport rendering keeps memory constant on 1000+ page documents (vendor claim) — [HN launch thread](https://hn.nuxt.dev/item/44126177), [meldui DocumentViewer bundle/perf doc](https://meldui-eht.pages.dev/docs/document-viewer/bundle-and-perf)
- A third-party PDFium wrapper (pdfnova) quotes a 4.4 MB raw PDFium WASM, about 1.5 MB with Brotli. These figures depend on the build — [pdfnova WASM loading](https://amit641.github.io/pdfnova/guides/wasm-loading)

**MuPDF.js (Artifex, `mupdf` on npm)**
- Dual-licensed: AGPL-3.0 or a commercial license from Artifex. Snyk flags it as non-permissive. It is ESM-only. Snyk reports an install size of about 11.2 MB (version unspecified) — [npm mupdf](https://www.npmjs.com/package/mupdf), [Snyk advisor](https://snyk.io/advisor/npm-package/mupdf), [MuPDF license docs](https://mupdf.readthedocs.io/en/1.27.0/license.html)
- `mupdf-js` (andytango) is a separate third-party wrapper and is also AGPL-3.0 — [npm mupdf-js](https://www.npmjs.com/package/mupdf-js)

**React wrappers**
- react-pdf (wojtekmaj) 11.x: MIT, React 19+, Node 22.13+. The worker must match react-pdf's exact pdfjs-dist version. Legacy pdf.js builds cover Chrome 125 / Safari 18. Text and annotation layers need CSS imports (`react-pdf/dist/Page/TextLayer.css`, `AnnotationLayer.css`). With pnpm, `pdfjs-dist` must be hoisted — [react-pdf README](https://github.com/wojtekmaj/react-pdf)
- Comparison articles list EmbedPDF among open-source React PDF viewers alongside pdf.js-based options — [Nutrient top-5 JS PDF viewers](https://www.nutrient.io/blog/top-5-javascript-pdf-viewers.md)

### Inferences
- Fidelity ranking (prior knowledge, verify): PDFium and MuPDF are generally ahead of pdf.js on hard cases. These include complex transparency groups and blend modes, Type3 and odd fonts, overprint, and CMYK accuracy. pdf.js handles CMYK through its qcms (WASM) color pipeline when ICC profiles exist, and has steadily closed the gap: 2026 releases fixed non-isolated blend groups, JPX SMask, and transfer maps. For typical business documents, pdf.js fidelity is adequate.
- Forms and annotations: pdf.js renders AcroForms as an HTML annotation layer, with limited XFA and its own editor (FreeText, ink, highlight, stamp, signatures). PDFium-based EmbedPDF has more complete native form and annotation handling and writes back into the PDF.
- @react-pdf-viewer (react-pdf-viewer.dev) (prior knowledge, verify): it is pinned to older pdfjs-dist 2.x/3.x. Its maintenance status in 2026 is unclear, and parts of it were commercially licensed. **Flag as likely outdated**. Do not adopt it without re-checking.
- Recommendation for a commercial React library: wrap **pdfjs-dist directly** (or through react-pdf) as the default engine, behind an engine interface. Offer **EmbedPDF/PDFium** as an optional "high-fidelity / annotation" engine that is lazy-loaded, so the 2.7 MB WASM is only fetched when needed. **Avoid MuPDF.js** unless the consumer has an Artifex commercial license.

### Gaps
- No independent, recent benchmark comparing pdf.js vs PDFium-WASM vs MuPDF.js render time or memory was found. The constant-memory and speed claims are vendor claims only.
- Exact pdfjs-dist minified size in v6 was not checked live. Prior knowledge: about 300-400 kB min for `pdf.min.mjs` plus about 1 MB for the worker. The v6 minimum browser versions were truncated in the release notes.
- How the new v6.5 "renderer worker" interacts with user-supplied canvases and OffscreenCanvas was not detailed in the notes.

## Efficiency: workers, OffscreenCanvas, DPR, range requests, caching, cancellation, virtualization

### Takeaway
pdf.js already parses in a worker and, as of v6.5, also draws in a renderer worker. A host component should render into canvases sized at CSS size × devicePixelRatio (capped), cancel in-flight `RenderTask`s on scroll or zoom, use range requests for large remote files, and virtualize pages by keeping a small LRU of rendered bitmaps. EmbedPDF ships tiling and viewport virtualization built in.

### Cited Findings
- pdf.js v6.5.438 offloads canvas drawing to a renderer worker, caches operator lists, and falls back to the main thread on failure — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- pdf.js v5.7.284 uses OffscreenCanvas unconditionally for thumbnails in the viewer — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)
- EmbedPDF renders only the pages in the viewport plus overscan, using tiling and viewport plugins, and runs PDFium in a worker by default — [meldui DocumentViewer bundle/perf](https://meldui-eht.pages.dev/docs/document-viewer/bundle-and-perf)
- react-pdf: define the `options` object (cMapUrl and similar) outside the component or memoize it. A new object identity reloads the document — [react-pdf README](https://github.com/wojtekmaj/react-pdf)

### Inferences
(These pdf.js API points are prior knowledge, verify against the current `api.js` docs.)
- **Range/streaming:** `getDocument({ url, rangeChunkSize, disableRange, disableStream, disableAutoFetch })`. With a server that supports `Accept-Ranges` and a linearized PDF, setting `disableAutoFetch: true` (and `disableStream: true`) makes pdf.js fetch only the chunks needed for visible pages. The server must expose CORS headers: `Access-Control-Allow-Headers: Range` and `Access-Control-Expose-Headers: Accept-Ranges, Content-Range, Content-Length`. Custom fetching can use `PDFDataRangeTransport`.
- **DPR:** render with `page.getViewport({ scale: cssScale * dpr })`, set `canvas.width/height` to the device pixels and CSS width/height to the CSS pixels, and cap the effective DPR or scale. pdf.js has a `maxCanvasPixels` setting (default about 16.7 MP in the viewer, larger on newer builds). Beyond that, iOS Safari's canvas memory limits cause blank canvases. At high zoom, render a visible-region tile (the `transform`/`viewport` offset) instead of the whole page.
- **Cancellation:** `const task = page.render({ canvasContext, viewport }); task.cancel()` rejects with `RenderingCancelledException`. Cancel on unmount or zoom, and never render twice into the same canvas at once (pdf.js throws).
- **Caching:** keep `PDFPageProxy` objects (cheap). Cache rendered output as `ImageBitmap` in an LRU keyed by (page, scale, rotation), and call `bitmap.close()` on eviction. Call `page.cleanup()` for off-screen pages and `pdfDocument.destroy()` / `loadingTask.destroy()` on unmount (v6 removed `PDFDocumentProxy.destroy`, so use the loading task).
- **Virtualization (later):** pre-compute page sizes with `getViewport({scale:1})` for every page, or lazily with estimates, so a virtual list knows its total height. Render only visible ± 1-2 pages, render the text layer only for visible pages, and use low-res thumbnails as placeholders during fast scroll.

### Gaps
- No source confirmed whether the pdf.js renderer worker in 6.5 uses `OffscreenCanvas.transferControlToOffscreen` on the caller's canvas, or whether it needs to be opted into.
- No measured memory figures per rendered page were found.

## Known pitfalls: worker setup (Vite/Webpack/Next.js), CMaps/standard fonts, CSP

### Takeaway
Most integration bugs come from three things: a worker version that doesn't match the API, missing `cmaps/`, `standard_fonts/` and (new) `wasm/` assets, and SSR evaluating pdf.js on the server. Copy the assets with your bundler, use `new URL(..., import.meta.url)` for the worker, and load the viewer client-only in Next.js.

### Cited Findings
- Recommended worker setup: `pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();`, set in the same module that renders `<Document>`. A CDN alternative is `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`. Parcel 2 needs an `npm:` prefix. Legacy builds need the `legacy/build/` path plus Vite aliases — [react-pdf README](https://github.com/wojtekmaj/react-pdf)
- Copy `pdfjs-dist/cmaps` → `/cmaps/`, `standard_fonts` → `/standard_fonts/`, and `wasm` → `/wasm/` with `vite-plugin-static-copy` (Vite) or `copy-webpack-plugin` (Webpack). Then pass `cMapUrl`, `standardFontDataUrl`, and `wasmUrl` in `options` — [react-pdf README](https://github.com/wojtekmaj/react-pdf)
- Next.js: skip SSR for the module importing react-pdf. Versions before 15.0.0-canary.53 may need `swcMinify: false` — [react-pdf README](https://github.com/wojtekmaj/react-pdf)
- EmbedPDF: a relative `wasmUrl` breaks in worker mode (blob-URL worker), so use an absolute path or a full URL — [meldui DocumentViewer bundle/perf](https://meldui-eht.pages.dev/docs/document-viewer/bundle-and-perf)

### Inferences
- CSP (prior knowledge, verify): pdf.js needs `worker-src 'self' blob:` (or the CDN origin). Its font loading uses `@font-face` with blob or data URLs, so it needs `font-src 'self' data: blob:`, and canvas images need `img-src blob: data:`. Set `isEvalSupported: false` to avoid `new Function` for PostScript functions. This also hardens against CVE-2024-4367 (arbitrary JS via FontMatrix, fixed in pdfjs-dist 4.2.67). The v5.7 PostScript-to-WASM compiler likely reduces reliance on eval. Any WASM engine (PDFium, MuPDF, pdf.js decoders) needs `script-src 'wasm-unsafe-eval'`.
- In a component library, do not set `GlobalWorkerOptions.workerSrc` at module top level in a way that clashes with the host app. Expose a `workerSrc`/`workerPort` prop or provider, and share one `PDFWorker` across documents.
- Pin `pdfjs-dist` as a peer or exact dependency so the API and worker versions always match.

### Gaps
- The exact CSP directives needed by pdf.js v6 (with the renderer worker) and by EmbedPDF were not confirmed from official docs in this session.

## Native image format support matrix (late 2026)

### Takeaway
PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG are universally native. JPEG XL became broadly native in 2026: Safari since 17, Chrome from 155 (Oct 2026), and Firefox intends to ship in 157, which is not confirmed. HEIC/HEIF is still **Safari-only**. TIFF is effectively **Safari-only**. Camera RAW is native nowhere.

### Cited Findings
- HEIF/HEIC: Safari desktop 17.0+ and iOS Safari 17.0+ support it. Chrome (through 160), Edge (through 156), Firefox (through 163) and the Android browsers do not. caniuse attributes this to HEVC licensing costs. Global support is about 15.26% — [caniuse heif](https://caniuse.com/heif)
- JPEG XL: Chrome ships decoding from **Chrome 155** using the Rust decoder jxl-rs (blog dated Oct 6, 2026). It was behind a flag since about Chrome 145 — [Chrome for Developers: Shipping JPEG XL in Chrome](https://developer.chrome.com/blog/jpeg-xl-in-chrome), [The Register](https://www.theregister.com/2026/01/14/google_rekindles_relationship_with_jilted/)
- Firefox: an intent-to-ship says JPEG XL will be on by default "as of Firefox 157", also based on jxl-rs — [mozilla dev-platform intent to ship](https://groups.google.com/a/mozilla.org/g/dev-platform/c/3YMV4MS34KA), [Mozilla Hacks](https://hacks.mozilla.org/?p=48385). **Conflict:** caniuse snapshots show Firefox desktop as "disabled by default" through 150 and Firefox Android as supported from 159 — [caniuse jpegxl](https://caniuse.com/jpegxl)
- Safari has supported JXL since Sept 2023 (Safari 17). caniuse marks it "partial" (e.g. no progressive decoding / animation in some versions) — [caniuse jpegxl](https://caniuse.com/jpegxl)
- Interop 2026 includes a JPEG XL investigation — [Chrome blog](https://developer.chrome.com/blog/jpeg-xl-in-chrome)

### Inferences
- (Prior knowledge, verify on caniuse) AVIF: Chrome 85+, Firefox 93+, Safari 16.4+, Edge 121+, so it can be treated as universal in 2026. WebP has been universal since Safari 14 / macOS 11. TIFF renders natively only in Safari (via ImageIO). BMP and ICO are native everywhere.
- Strategy: sniff magic bytes (not the extension). Try native decode first (`createImageBitmap(blob)` or `<img>.decode()`), and only lazy-load a WASM fallback on failure or for known-unsupported types (HEIC outside Safari, TIFF outside Safari, JXL on older browsers, RAW).

### Gaps
- The caniuse TIFF page did not return data in the fetch. TIFF support is from prior knowledge only.
- Whether Firefox 157 actually shipped JXL by default by Nov 2026 is unconfirmed.

## Decoders for unsupported formats (HEIC, TIFF, JXL/AVIF fallbacks, RAW)

### Takeaway
HEIC: use libheif compiled to WASM (libheif-js, LGPL-3.0) in a worker, and use heic2any only for convenience. TIFF: use UTIF.js (MIT, Photopea, handles multi-page IFDs). Use geotiff.js only for GeoTIFF or remote tiled TIFFs. JXL/AVIF/WebP fallbacks: jSquash (Apache-2.0). RAW: UTIF.js can pull the embedded JPEG preview, which is usually the right "preview" answer.

### Cited Findings
- heic2any: about 2.72 MB unpacked. It is an asm.js (pure JS) build of libheif, needs the DOM/window, uses web workers, and outputs a JPEG, PNG or GIF Blob, not raw pixels — [npm heic2any](https://npmjs.com/package/heic2any), [DEV post](https://dev.to/rushikes-dev/how-i-added-browser-based-heic-to-jpg-conversion-no-server-no-upload-28kf)
- libheif-js: about 6.4 MB unpacked package (the browser WASM bundle is reported at about 1.4 MB, with WASM embedded in the JS). License **LGPL-3.0**. One anecdotal report says WASM libheif decodes 2-3× faster than heic2any in Chrome and avoids the JPEG intermediate step (unverified) — [npm libheif-js](https://www.npmjs.com/package/libheif-js), [libheif-js README](https://unpkg.com/libheif-js@1.19.8/README.md), [DEV: browser-only HEIC converter](https://dev.to/forze-dev/why-heic-breaks-websites-and-how-i-built-a-browser-only-converter-to-fix-it-gp0)
- Other WASM HEIF options exist: `@saschazar/wasm-heif`, `elheif`, and `icodec` (a multi-codec bundle) — [npm wasm-heif](https://www.npmjs.com/package/@saschazar/wasm-heif), [icodec](https://github.com/Kaciras/icodec), [elheif](https://npmjs.com/package/elheif)
- UTIF.js: a lightweight TIFF/EXIF decoder and encoder, the main TIFF library of Photopea. It takes an ArrayBuffer and also parses DNG, CR2 and NEF, but for RAW it returns only sensor data and embedded JPEG previews, not display RGBA — [UTIF.js GitHub](https://www.github.com/photopea/UTIF.js), [utif 3.1.0 README](https://unpkg.com/utif@3.1.0/README.md)
- geotiff.js (v3.0.5): built for geospatial metadata and raster arrays. It reads remote images (HTTP range) or local buffers and has a worker `Pool` for parallel decoding — [geotiff.js GitHub](https://github.com/geotiffjs/geotiff.js/), [geotiff 3.0.5 README](https://unpkg.com/geotiff@3.0.5/README.md)
- `tiff` (image-js): pure JS. It decodes greyscale and RGB 8/16/32-bit with LZW and alpha — [npm tiff](https://www.npmjs.com/package/tiff)
- jSquash: WASM codecs derived from Squoosh. `@jsquash/avif` (libavif), `@jsquash/jxl` (libjxl), `@jsquash/webp` (libwebp), plus jpeg/png/resize. License Apache-2.0 (per aggregator and the avif npm listing). Built for the browser; WASM is loaded by a bundler or a manual `init(wasmModule)` — [jSquash GitHub](https://github.com/jamsinclair/jSquash), [@jsquash/jxl README](https://unpkg.com/@jsquash/jxl@1.3.0/README.md), [@jsquash/avif README](https://cdn.jsdelivr.net/npm/@jsquash/avif@2.1.1/README.md)

### Inferences
- LGPL-3.0 (libheif-js) is workable in a commercial library if the WASM is shipped as a separate, replaceable dynamically-loaded asset, not inlined. Get legal review. heic2any bundles libheif too, so it has the same LGPL lineage; check its LICENSE. Also note HEVC patent exposure for decoding HEIC in software. Treat HEIC support as an optional plug-in.
- tiff.js (seikichi, an Emscripten build of libtiff) is old and unmaintained (prior knowledge). Prefer UTIF.js. For multi-page TIFF, `UTIF.decode(buf)` returns an IFD array (one per page); call `UTIF.decodeImage(buf, ifd)` per page lazily and `UTIF.toRGBA8(ifd)`. Do this in a worker.
- Camera RAW: show the embedded JPEG preview (UTIF.js, or an EXIF parser such as exifr's thumbnail extraction). Full demosaic (LibRaw-WASM builds exist) is heavy and usually GPL/LGPL/CDDL-licensed. Mark it as optional or out of scope.

### Gaps
- No controlled benchmark of libheif-js vs heic2any vs other HEIF WASM decoders was found.
- Exact gzipped sizes of UTIF.js and the jSquash WASM files were not verified. Prior knowledge: UTIF is about 30-50 kB min; jSquash avif decode WASM is about 1 MB, jxl about 1 MB+.

## Decoding APIs: createImageBitmap, ImageDecoder, off-main-thread, EXIF orientation, huge images

### Takeaway
Use `createImageBitmap(blob, { imageOrientation: 'from-image' })` in a worker as the universal decode path. Use WebCodecs `ImageDecoder` for animated GIF/WebP/AVIF frame access in Chrome/Edge and Firefox 133+, but not Safari stable. For gigapixel images, use OpenSeadragon-style tiling.

### Cited Findings
- ImageDecoder: Firefox desktop 133+. Safari stable not supported through 27.2 (Technology Preview only) per caniuse's ImageDecoder table. **Conflict:** caniuse's broader WebCodecs page lists Safari 26+ (which covers Video/AudioDecoder, not necessarily ImageDecoder) — [caniuse ImageDecoder](https://caniuse.com/mdn-api_imagedecoder), [caniuse WebCodecs](https://caniuse.com/webcodecs), [Bugzilla 1923755](https://bugzilla.mozilla.org/show_bug.cgi?id=1923755), [MDN ImageDecoder](https://developer.mozilla.org/docs/Web/API/ImageDecoder)
- pdf.js v6 itself uses `ImageDecoder` by default on Chrome for embedded images — [pdf.js releases](https://github.com/mozilla/pdf.js/releases)

### Inferences
- (Prior knowledge, verify) `createImageBitmap` is available in workers in all modern engines. Pass `resizeWidth/resizeHeight` to downscale while decoding (memory win for thumbnails). Transfer `ImageBitmap` to the main thread zero-copy and draw it into canvas or `bitmaprenderer`. `<img decoding="async">` plus `img.decode()` is the simplest path for plain display.
- EXIF orientation: CSS `image-orientation: from-image` is now the default in all browsers for `<img>`, and `createImageBitmap` defaults to honoring EXIF (`imageOrientation: 'from-image'`). WASM-decoded output (HEIC/TIFF) needs manual rotation, read via exifr or the decoder's metadata.
- Very large images: decoding a 20k×20k image fully blows past canvas limits (especially iOS Safari, about 16 MP per canvas). Use a tiled viewer (OpenSeadragon, BSD-3-Clause, supports DZI/IIIF and can be fed client-generated tiles). For later: generate tiles in a worker with `createImageBitmap(blob, sx, sy, sw, sh, {resizeWidth})`.

### Gaps
- No primary source was fetched this session for the `createImageBitmap` `imageOrientation` defaults or for OpenSeadragon's current version and license. Both are prior knowledge.

## Safe SVG rendering

### Takeaway
Render untrusted SVG via `<img src={blobURL}>` (scripts, external loads and interactivity are disabled). Use inline SVG only after DOMPurify with the SVG profile, and preferably inside a sandboxed iframe if interactivity is needed.

### Cited Findings
- SVG in an `<img>` context has all dynamic features, including script, disabled by default — [Grida: untrusted SVG rendering](https://grida.co/docs/wg/research/untrusted-svg-rendering), [Simon Willison](https://simonwillison.net/b/8256)
- For inline SVG, an allowlist sanitizer is required. DOMPurify's SVG profile is the standard starting point, but sanitizing is not the same as validating the SVG. Alternatively, use a sandboxed iframe with neither `allow-scripts` nor `allow-same-origin` — [Grida research](https://grida.co/docs/wg/research/untrusted-svg-rendering), [Simon Willison gist](https://gist.github.com/simonw/bb5a267f8144dfe4e92e50a014e49e98)
- OWASP ASVS 4.0.2 requires that user-supplied SVG scriptable content be sanitized, disabled, or sandboxed — [Grida research](https://grida.co/docs/wg/research/untrusted-svg-rendering)

### Inferences
- Recommended: `DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } })` only for inline needs (e.g. text selection or theming). Otherwise use `URL.createObjectURL(new Blob([svg], {type:'image/svg+xml'}))` into `<img>` and revoke it on unmount. Never use `<object>`/`<embed>`/`<iframe src>` on the same origin for untrusted SVG. For a zoomable SVG, an `<img>` scaled with CSS transform stays crisp (vector).

### Gaps
- DOMPurify's current version and any 2025-2026 bypass advisories were not checked.

## Zoom/pan libraries for React

### Takeaway
react-zoom-pan-pinch remains the default choice (about 930k weekly downloads, MIT), but its release cadence is slow. @panzoom/panzoom (framework-agnostic, about 4 kB) is a light alternative. For PDFs, prefer re-rendering at the new scale over CSS-scaling a bitmap.

### Cited Findings
- react-zoom-pan-pinch: about 933k weekly downloads. Latest is v3.7.0 per one listing; the GitHub releases page's newest is 3.6.1 (Jul 2024). Snyk's maintenance ratings conflict ("Sustainable" vs "Inactive") — [npm react-zoom-pan-pinch](https://npmjs.com/package/react-zoom-pan-pinch), [GitHub releases](https://github.com/prc5/react-zoom-pan-pinch/releases), [Snyk](https://dev.snyk.io/advisor/npm-package/react-zoom-pan-pinch)
- Forks: `@pronestor/react-zoom-pan-pinch` is deprecated, and the `@kosmotema` v3 fork repo is archived — [npm @pronestor](https://npmjs.com/package/@pronestor/react-zoom-pan-pinch), [kosmotema fork](https://github.com/kosmotema/react-zoom-pan-pinch-v3)
- react-svg-pan-zoom is SVG-only and rated inactive. react-responsive-pinch-zoom-pan's last release was about 5 years ago — [Snyk react-svg-pan-zoom](https://security.snyk.io/package/npm/react-svg-pan-zoom), [Snyk react-responsive-pinch-zoom-pan](https://snyk.io/advisor/npm-package/react-responsive-pinch-zoom-pan)

### Inferences
- (Prior knowledge, verify) @panzoom/panzoom (timmywil, MIT) is small and works on any element, and is easy to wrap in a hook. Many teams also write a small custom hook over Pointer Events and `wheel` with ctrl-key pinch detection, which avoids dependency risk in a component library.
- For PDF zoom: apply a CSS transform for instant feedback during the gesture, then debounce and re-render at `scale × dpr` (cancelling stale render tasks). For images, CSS transform on `<img>` is fine. Switch to a tiled viewer above about 16 MP.

### Gaps
- The current react-zoom-pan-pinch version and React 19 compatibility status were not confirmed from the npm registry.
