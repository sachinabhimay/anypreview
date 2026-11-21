# Browser-only PPTX (and PPT/ODP) rendering for a React component library (state as of Nov 2026)

Research date: 2026-11-21. About 20 tool calls. Sites that blocked fetches: npmjs.com, socket.dev (HTTP 403). Bundlephobia was not checked, so gzip sizes are mostly gaps. Treat star counts and versions as snapshots.

## Existing JS/TS libraries: license, maintenance, rendering method, fidelity

### Takeaway
The field changed a lot in 2025–2026. Several TypeScript renderers that output HTML/SVG now go well past the old jQuery-era PPTXjs. The strongest open-source candidates are:
- **@aiden0z/pptx-renderer** (Apache-2.0, HTML/SVG, tested against real PowerPoint output with visual-oracle tests, has lazy slides).
- **pptx-react-viewer / pptx-viewer-core** (Apache-2.0, HTML/CSS/SVG, very large claimed feature set including animations, editing and export).
- **pptx-svg** (MIT, WASM core of about 280KB, SVG output, strong chart coverage).
- **PPTXjs v2** (MIT, a TypeScript rewrite, but still alpha).

Older libraries (pptx-preview, PPTXjs v1, pptx2html) are weaker on fidelity and/or carry heavy dependencies.

### Cited Findings

**@aiden0z/pptx-renderer** (also mirrored by many forks: mozzie49, 0xez, irlo-org, JuampiCarosi, nthomsencph)
- License: Apache-2.0. About 145 stars and 38 forks. Latest release v1.4.0, dated 2026-10-18; that release added a browser ESM entry that works without a bundler. — [GitHub](https://github.com/aiden0z/pptx-renderer); [Releases](https://github.com/aiden0z/pptx-renderer/releases)
- Method: parses OOXML into an HTML/SVG DOM. Charts use ECharts. Static DrawingML 3D uses SVG/Canvas plus projection math. JSZip and ECharts are bundled in the browser build. pdfjs-dist is optional and only used for EMF PDF previews. Browser-only, because it needs the DOM. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- Masters/layouts: backgrounds resolve slide → layout → master, and layout/master shapes are serialized as templates. Autofit: selected `spAutoFit` growth, with wrapped text measured after wrapping. Supports bullets, CJK, vertical text and theme fonts; the host can supply font faces, and the README warns that font availability changes line breaks. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- Shapes: "broad set of common presets". Only 29 definitions are compiled from the spec and the rest are handwritten; no total count is given. Custom geometry works for numeric paths, including multi-path; arbitrary symbolic guides are NOT supported. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- Fills and effects: gradients and pattern fills are supported, though background gradient interpolation can differ from PowerPoint. Outer shadow and reflection work within tested combinations. Theme-inherited text shadows are a known difference. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- Other content:
  - Image crop and geometry clipping: yes.
  - Tables: styles, merges, borders and margins, validated against an 8-case PowerPoint matrix.
  - Charts: bar/line/area/pie/doughnut/radar/scatter/bubble/stock/combo, with secondary axes. 3D charts fall back to 2D and layout is approximate.
  - SmartArt: renders the fallback drawing; fidelity varies.
  - Groups: recursive. 2D rotation and flip: yes.
  - Audio/video: whatever the browser supports.
  - Equations: an OMML subset rendered to MathML. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- NOT supported: animations/transitions, speaker-note rendering, general EMF/WMF vector rendering, true 3D charts, OLE objects. — [GitHub](https://github.com/aiden0z/pptx-renderer)
- Scaling: `lazySlides`, `lazyMedia`, and windowed list rendering with IntersectionObserver. `renderThumbnailToContainer` produces scaled DOM/SVG previews; the README says it is not a bitmap thumbnail generator. No general Web Worker mode. No React wrapper; integration goes through `renderSlideToContainer`. Bundle size is not stated. — [GitHub](https://github.com/aiden0z/pptx-renderer)

**pptx-react-viewer / pptx-viewer-core** (christophervr; docs have moved to /ooxml/pptx/)
- License: Apache-2.0, covering the core, the UI packages (React 18/19, Vue 3, Angular, Svelte 5, vanilla), an MCP server and the demos. — [Docs](https://christophervr.github.io/ooxml/pptx/)
- Method: live HTML, CSS and SVG, not a canvas bitmap, so text stays selectable and accessible. — [Docs](https://christophervr.github.io/ooxml/pptx/); [React docs](https://christophervr.github.io/pptx-viewer/react/)
- Claimed features: 187+ preset shapes, 23 chart types, SmartArt, animations, morph transitions, embedded fonts, EMF/WMF metafiles, 3D models. Also WYSIWYG editing, round-trip save (including Strict OOXML), Yjs co-editing, export to PNG/JPEG/SVG/PDF/GIF/video, AES encryption, and conversion to Markdown/HTML with speaker notes. — [Docs](https://christophervr.github.io/ooxml/pptx/)
- One search snippet says Vue/Angular are viewer-first and editing/export are React-only for now. — [search result, React docs](https://christophervr.github.io/pptx-viewer/react/)
- Version, maintenance cadence and bundle size were not found. — [Docs](https://christophervr.github.io/ooxml/pptx/)

**pptx-svg**
- License: MIT. The core is written in MoonBit and compiled to WebAssembly GC, wrapped by a TypeScript API. The WASM binary is about 280KB, with no npm dependencies. ZIP is handled with the platform's CompressionStreams. Runs in browsers and Node 22+. — [README v0.6.4](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md)
- Output: one SVG per slide, carrying `data-ooxml-*` attributes so edits can be round-tripped through `exportPptx()`. — [README](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md)
- Features:
  - Placeholder inheritance and color-map overrides.
  - About 154 preset geometries, plus custom geometry and connectors.
  - 13 classic chart types plus 6 Office 2016+ types (waterfall, treemap, sunburst, histogram, box and whisker, funnel), with trendlines and error bars.
  - Tables with styles, conditional formatting and diagonal borders.
  - Text with autofit, font scale, vertical text, multi-column and warp.
  - Fonts: Latin, East Asian, complex-script and Symbol, with custom fallback maps. — [README](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md)
- Limitations:
  - SmartArt renders only the fallback shapes.
  - Embedded fonts are preserved but not used for rendering (system font fallback instead).
  - Animations/transitions render statically.
  - TIFF depends on the browser.
  - No Web Worker support is mentioned. — [README](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md)

**PPTXjs (meshesha)**
- License: MIT. 279 stars. v2 is a TypeScript rewrite at `2.0.0-alpha.0`. The only runtime dependency is fflate; jQuery is no longer required, though a compatibility layer `installJQueryPlugin` is offered. v1 remains in `legacy/` for IE11. — [GitHub](https://github.com/meshesha/PPTXjs)
- v2 features: list and slideshow modes, transitions, an editor (move/resize/rotate/text editing, undo), lossless PPTX round trip, ODP conversion, and HTML strings for SSR. About 180 preset shapes, tables, charts (bar/line/area/pie/doughnut/scatter), SmartArt, media, RTL. Wrappers for React, Vue, Angular and Web Components. — [GitHub](https://github.com/meshesha/PPTXjs)
- Limitations: no EMF/WMF; shadow and glow only partially supported; WebP/TIFF depend on the browser; alpha stability. — [GitHub](https://github.com/meshesha/PPTXjs)

**pptx-preview** (npm)
- v1.0.7, ISC license, described as a frontend-only PPTX preview library (docs in Chinese). Dependencies: jszip, lodash, tslib, uuid, echarts ^5.5.1. No repository field. — [unpkg package.json](https://unpkg.com/pptx-preview/package.json); the ISC license is also listed by [depscope](https://mcp.depscope.dev/pkg/npm/pptx-preview)

**pptxtojson** (pipipi-pikachu, the PPTist author)
- License: MIT. It is a parser, not a renderer. It outputs JSON: slides with elements, layout elements, fill, transitions and notes, plus themeColors, usedFonts and size. Text is returned as HTML. All lengths are in pt; v0.x used px. — [README v2.2.0](https://cdn.jsdelivr.net/npm/pptxtojson@2.2.0/README.md)
- Element types: text and shape (path data, fills, borders, shadows, flip, rotation, autofit), image (with crop and filters), table, chart (data and type, not drawn), video/audio (opt-in blob mode), math (image plus LaTeX), SmartArt as child elements, and groups. — [README](https://cdn.jsdelivr.net/npm/pptxtojson@2.2.0/README.md)

**Other 2025–2026 newcomers**
- **pptx-browser**: MIT, zero dependencies, draws to Canvas 2D using `DecompressionStream` and `DOMParser`. Supports 50+ presets plus custom geometry, master/layout inheritance, shadow/glow, normAutoFit, tables and groups. Charts and SmartArt render as placeholder boxes. Office fonts are mapped to metric-compatible substitutes (Calibri→Carlito, Cambria→Caladea; 80+ mappings) loaded via Google Fonts. Needs Chrome 80+, Firefox 113+, Safari 16.4+. No OffscreenCanvas/worker support mentioned. — [README v4.1.5](https://cdn.jsdelivr.net/npm/pptx-browser@4.1.5/README.md)
- **Pagus** (`@pagus-kit/react`): MIT. Outputs a self-contained SVG string per slide; shapes are SVG paths, while text and tables sit in `<foreignObject>` so they stay selectable. Supports transitions and entrance animations via CSS in the React adapter, extracts embedded fonts, and substitutes Google Fonts. Maturity is not stated. — [Pagus site](https://pagus-kit.github.io/Pagus/)
- **pptx-glimpse**: MIT, 12 stars. Outputs SVG/PNG in Node or the browser and includes an editor package. — [GitHub](https://github.com/hirokisakabe/pptx-glimpse)
- **deck-ir**: **AGPL-3.0, with a commercial dual license**. Pipeline: raw IR → semantic IR (3-layer background merge, color resolution, EMU→px, SmartArt from its cached drawing) → HTML/SVG. Dependencies: jszip and fast-xml-parser. — [dev.to post](https://dev.to/darksun113/render-powerpoint-pptx-to-html-in-pure-javascript-no-libreoffice-no-headless-browser-2921)
- **Also seen but not evaluated**: pptxviewjs (canvas; React/Vue/Svelte examples) — [README](https://cdn.jsdelivr.net/npm/pptxviewjs@1.1.9/README.md); @silurus/ooxml / office-open-xml-viewer (canvas; PPTX, DOCX and XLSX) — [GitHub](https://github.com/yukiyokotani/office-open-xml-viewer); office2pdf (Rust→WASM, `convertPptxToPdf`) — [docs.rs](https://docs.rs/crate/office2pdf/latest/source/src/wasm.rs)
- **Commercial**: Nutrient (formerly PSPDFKit) Web SDK renders and converts PowerPoint client-side. — [Nutrient blog](https://nutrient.io/blog/how-to-build-an-html5-powerpoint-viewer)

### Inferences
- **Library to wrap.** A React library that wants Apache/MIT terms should look first at @aiden0z/pptx-renderer and pptx-svg:
  - @aiden0z/pptx-renderer is the most honest about fidelity, with an explicit limitations list and PowerPoint-oracle tests.
  - pptx-svg's SVG output is ideal for scaling and thumbnails, and it has the best chart coverage.
  - pptx-react-viewer has the broadest claims, but they are unverified and the library is heavy (editing, collaboration, export). It may be too much for a viewer.
- **Libraries to avoid.** Avoid deck-ir (AGPL). Treat pptx-preview as a low-transparency choice: no repo link, and lodash plus echarts make it heavy.
- **Charts and dependency weight.** Every library that draws charts either bundles ECharts (aiden0z, pptx-preview) or has its own chart engine (pptx-svg). ECharts alone typically adds several hundred KB minified, which is a reason to lazy-load the chart renderer (background knowledge, not measured here).
- **Gaps every library shares.** SmartArt is usually "render the fallback drawing (`dsp:drawing`)". Animations and notes are mostly missing. EMF/WMF is mostly missing.

### Gaps
- No verified gzip bundle sizes: npm and bundlephobia were not reachable or not checked.
- No independent side-by-side fidelity benchmark across these libraries was found.
- pptx2html and react-pptx-viewer were not researched in this pass (they appear old or small). Note that `wyozi/react-pptx` is a PPTX *generator*, not a viewer.
- Maintenance cadence (commit dates) for pptx-react-viewer, Pagus and pptx-browser was not verified.

## WASM approaches: LibreOffice (ZetaOffice/ZetaJS) and OnlyOffice

### Takeaway
LibreOffice WASM gives the highest coverage (PPT, PPTX, ODP, all via one engine), but costs tens of MB and requires COOP/COEP cross-origin isolation. It is best treated as an optional "heavy fallback" or conversion tier (e.g. PPT→PDF/PNG), not the default renderer. OnlyOffice x2t can be compiled to WASM (CryptPad does this), but license and size are unclear and it only converts formats; it does not render.

### Cited Findings
- **zetajs size and license.** The npm wrapper is MIT-licensed and 244 kB unpacked. Its demos load the ZetaOffice WASM build from `cdn.zetaoffice.net/zetaoffice_latest/`, or a custom build. — [npm search snippet](https://npmjs.com/package/zetajs); [allotropia blog, Nov 2024](https://blog.allotropia.de/2024/11/08/launching-zetaoffice/)
- **Hosting requirements.** Hosting requires `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. — [allotropia blog](https://blog.allotropia.de/2024/11/08/launching-zetaoffice/)
- **Binary size.** Reduced to about 32 MB binary plus 15 MB data as of Nov 2024, with further shrinking ongoing. **Possibly outdated.** — [SFSCON 2024 slides](https://sfscon.it/wp-content/uploads/2024/11/17307577791742024-11-08-Moritz-Duge-Allotropia-LibreOffice-JavaScript-WebWidget-SFSCON-2024.pdf); a 2025 deck also lists size reduction as ongoing — [CLT 2025 slides](https://chemnitzer.linux-tage.de/2025/media/programm/folien/354.pdf)
- **Earlier experimental port.** It was about 300MB, per a 2022 forum comment. **Outdated.** — [The Register forums](https://forums.theregister.com/forum/all/2022/02/19/webassembly_port_libreoffice/)
- **Architecture and stability.** Emscripten build with a Qt5 canvas UI and a JS binding layer, described as "highly experimental" across browsers (FOSDEM 2025). — [FOSDEM 2025 slides](https://fosdem.org/2025/events/attachments/fosdem-2025-5169-lowa-in-need-of-a-vcl-plug/slides/236790/FOSDEM25_mjUvdiJ.pdf)
- **ZetaOffice license.** Listed as "Free, Open Source (MIT)" by AlternativeTo and described as MIT by Slashdot. Both are secondary sources; core LibreOffice itself is MPL-2.0. — [AlternativeTo](https://alternativeto.net/software/zetaoffice/about); [Slashdot](https://news.slashdot.org/story/25/02/13/1813228/libreoffice-marks-40th-year-with-browser-based-overhaul); [The Register 2025](https://www.theregister.com/2025/02/13/libreoffice_wasm_zetaoffice/)
- **OnlyOffice x2t WASM.** CryptPad maintains `onlyoffice-x2t-wasm`, a modified copy of OnlyOffice `core` that makes the x2t converter compile to WebAssembly; the README refers to upstream tag v9.3.0.140. Size, license and supported formats are not stated on the README. — [GitHub](https://github.com/cryptpad/onlyoffice-x2t-wasm)

### Inferences
- **LibreOffice WASM costs.** First load is roughly 47MB+ before compression (from the 2024 figures). It needs cross-origin isolation (COOP/COEP), which in practice is what enables SharedArrayBuffer/threads. That header requirement constrains host apps that embed third-party iframes, scripts or images, which is significant for a component library consumed by others.
- **LibreOffice WASM fidelity.** LibreOffice Impress's PPTX fidelity is good but not identical to PowerPoint. Its value is breadth (PPT/ODP), not beating a dedicated renderer on PPTX.
- **OnlyOffice licensing.** OnlyOffice core is generally AGPL-3.0 (background knowledge; the license was not verified on the cryptpad repo). That is likely incompatible with a permissively licensed component library unless the converter is loaded as a separate, optional asset.
- **ZetaOffice license conflict.** The ZetaOffice binary build's license should be verified directly. The "MIT" claims may refer only to the zetajs wrapper, while LibreOffice code itself is MPL-2.0.

### Gaps
- No measured startup time for ZetaOffice in late 2026.
- No current 2026 binary size.
- No authoritative ZetaOffice binary license text.
- x2t WASM size and license.

## What a custom PPTX renderer must implement (OOXML structure, presets, EMU, inheritance; is SVG the right target?)

### Takeaway
A custom renderer needs at least these pieces:
- An OOXML package/relationship parser.
- A full inheritance resolver (slide → layout → master → theme, plus presentation-level `defaultTextStyle` and table styles).
- A DrawingML geometry engine that evaluates the guide formulas in `presetShapeDefinitions.xml`.
- A text layout engine with measured line breaking, autofit and bullets. This is the hardest fidelity problem, because it depends on fonts.

SVG, with HTML text either in `<foreignObject>` or measured SVG text, is the pattern most new high-fidelity projects converge on.

### Cited Findings
- **Pipeline used in practice.** Raw IR → semantic IR. The semantic step resolves the 3-layer background merge, color scheme, EMU→px conversion, text runs, geometry, groups, z-order, and SmartArt from its cached drawing. Then an HTML/SVG emitter runs. — [deck-ir post](https://dev.to/darksun113/render-powerpoint-pptx-to-html-in-pure-javascript-no-libreoffice-no-headless-browser-2921)
- **Preset coverage.**
  - aiden0z compiles only 29 preset definitions from the spec and handwrites the rest, and it does not support symbolic guides in custom geometry. This shows that evaluating the spec's formula language is non-trivial work. — [aiden0z](https://github.com/aiden0z/pptx-renderer)
  - pptx-react-viewer claims 187+ presets, PPTXjs v2 claims about 180, and pptx-svg about 154. — [ooxml docs](https://christophervr.github.io/ooxml/pptx/); [PPTXjs](https://github.com/meshesha/PPTXjs); [pptx-svg](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md)
- **Font metrics drive line breaks.**
  - aiden0z warns that font availability changes line breaks. — [aiden0z](https://github.com/aiden0z/pptx-renderer)
  - pptx-browser and Pagus use metric-compatible substitutes (Carlito for Calibri, Caladea for Cambria). — [pptx-browser](https://cdn.jsdelivr.net/npm/pptx-browser@4.1.5/README.md); [Pagus](https://pagus-kit.github.io/Pagus/)
- **Rendering targets.**
  - SVG/HTML: Pagus (SVG paths plus `<foreignObject>` text for selectability), pptx-svg (pure SVG), aiden0z and pptx-react-viewer (HTML/SVG DOM).
  - Canvas: pptx-browser, pptxviewjs, @silurus/ooxml. — sources above
- **Spec reference.** Microsoft documents the legacy MS-PPT binary format separately; it is an unrelated spec to ECMA-376. — [Microsoft Learn](https://learn.microsoft.com/en-us/previous-versions/office/developer/office-2010/gg615594(v=office.14)?redirectedfrom=MSDN)

### Inferences
These are based on background knowledge of ECMA-376; I did not fetch the spec text in this pass.

**Package structure**
- `[Content_Types].xml`, plus `_rels` files on each part.
- `ppt/presentation.xml`: holds `sldSz` (default 12192000×6858000 EMU = 13.333×7.5 in at 16:9), `sldIdLst`, `defaultTextStyle` and `notesSz`.
- Folders: `ppt/slides/`, `slideLayouts/`, `slideMasters/`, `theme/`, `notesSlides/`, `media/`, `charts/` (chartML plus an embedded xlsx), `diagrams/` (SmartArt data, layout, quickStyle, colors, and drawing), `tableStyles.xml`.

**Units**
- 914400 EMU per inch, 12700 per pt, 9525 per px at 96 DPI.
- Angles are in 60000ths of a degree; percentages are in 1000ths (e.g. `lumMod 75000`).

**Inheritance**
- Placeholders match by `type` plus `idx` in the chain slide `sp` → layout placeholder → master placeholder → master `txStyles` (title/body/other) → presentation `defaultTextStyle`.
- Theme fonts are referenced as `+mj-lt` / `+mn-lt`.
- Theme colors (`schemeClr`) are remapped through the master `clrMap` and the layout/slide `clrMapOvr`.
- `bg`/`bgRef` reference theme `fmtScheme` fills, and `style` elements (`lnRef`/`fillRef`/`effectRef`/`fontRef`) reference theme matrices.

**Geometry**
- `presetShapeDefinitions.xml` contains about 187 presets. Each defines `avLst` (adjust values), `gdLst` (guide formulas using operators such as `*/`, `+-`, `?:`, `sin`, `cos`, `at2` and `pin`), `pathLst`, `cxnLst` and `rect` (the text box).
- Writing a small formula interpreter and compiling the spec XML into path generators covers all presets generically. This beats handwriting each shape, which is the gap aiden0z admits.

**Text**
- Covers `bodyPr` (insets, anchor, wrap, vert, `normAutofit fontScale`/`lnSpcReduction`, `spAutoFit`), `lstStyle` levels 1–9, `buChar`/`buAutoNum`/`buBlip`, `lnSpc` (spcPct/spcPts), `spcBef`/`spcAft`, tabs, kerning and baseline.
- PowerPoint stores the autofit results it computed (`fontScale`), so a renderer can apply them rather than recompute them.

**SVG vs canvas**
- SVG gives resolution-independent scaling, crisp zoom, CSS transforms, selectable text, and native gradient/clipPath/filter primitives (feDropShadow and feGaussianBlur for shadow, glow and soft edges).
- Canvas is faster for many thumbnails and works in workers via OffscreenCanvas, but loses text selection and accessibility.
- Recommended split: a renderer-agnostic intermediate representation (scene graph in EMU), with an SVG backend for the main view and an optional Canvas/OffscreenCanvas backend for thumbnails.

### Gaps
- No primary-source fetch of ECMA-376 Part 1 (§19 PresentationML, §20 DrawingML) or of `presetShapeDefinitions.xml` this pass. The preset count (about 187) and unit constants above come from background knowledge and should be verified against [ECMA-376](https://ecma-international.org/publications-and-standards/standards/ecma-376/).

## Thumbnails, Web Workers, OffscreenCanvas, lazy rendering for decks with hundreds of slides

### Takeaway
Existing libraries handle scale mostly through lazy, IntersectionObserver-driven DOM rendering (aiden0z) and scaled SVG/DOM thumbnails. None of those researched documents a general worker or OffscreenCanvas pipeline. For large decks, the right design is to parse and resolve in a worker, then render visible slides on demand on the main thread (SVG). Thumbnails would be generated either as downscaled SVG or by canvas in a worker.

### Cited Findings
- aiden0z provides `lazySlides`, `lazyMedia` and windowed list rendering via IntersectionObserver, plus `renderThumbnailToContainer` for scaled DOM/SVG previews (explicitly not bitmaps). Workers are used only for the PDF.js fallback. — [aiden0z](https://github.com/aiden0z/pptx-renderer)
- pptx-browser's `renderAllSlides` returns an array of canvases for thumbnails; no worker support is mentioned. — [pptx-browser](https://cdn.jsdelivr.net/npm/pptx-browser@4.1.5/README.md)
- pptx-svg uses CompressionStreams for ZIP, and pptx-browser uses DecompressionStream, both of which are available in workers. — [pptx-svg](https://cdn.jsdelivr.net/npm/pptx-svg@0.6.4/README.md); [pptx-browser](https://cdn.jsdelivr.net/npm/pptx-browser@4.1.5/README.md)
- pptx-react-viewer exports to PNG, JPEG and SVG, and its SVG export runs headlessly in Node, which implies it does not depend on the DOM. — [ooxml docs](https://christophervr.github.io/ooxml/pptx/)

### Inferences
- **Worker constraints.** `DOMParser` is NOT available in Web Workers, so a worker-side parser needs a JS XML parser (fast-xml-parser, saxes, txml). pptx-browser and similar libraries that depend on `DOMParser` cannot move parsing to a worker as-is.
- **Lazy package access.** Read the ZIP lazily: fflate or a central-directory reader can fetch individual entries, so a 300-slide deck does not have to decompress all its media up front. Decode images with `createImageBitmap` in the worker.
- **Thumbnails.** One option is an OffscreenCanvas backend in a worker that rasterizes a simplified scene, cached as an ImageBitmap/Blob in IndexedDB keyed by file hash plus slide index. The other is rendering the SVG backend into an `<img>` via a Blob URL at small size. Note that `<foreignObject>` text inside SVG drawn to a canvas can taint or fail in Safari, which is another reason to prefer pure SVG text or canvas for thumbnails.
- **Scaling to hundreds of slides.**
  - Virtualize both the thumbnail strip and the main slide list.
  - Share resolved master and layout templates across slides; render each layout once and reuse it as a `<use>`/symbol or cached background.
  - Load fonts once with the FontFace API before measuring.
  - Lazy-load the chart engine (ECharts) and SmartArt only when a slide contains them.
  - Revoke Blob URLs when slides leave the viewport.

### Gaps
- No benchmarks found (time per slide, memory for 100+ slide decks) for any library.
- Whether any library supports OffscreenCanvas in a worker was not confirmed.

## Legacy .ppt and ODP client-side

### Takeaway
Rendering legacy binary .ppt purely client-side is possible but immature. The realistic options are:
- A dedicated JS .ppt parser or converter (convert .ppt→.pptx-like model, then reuse the PPTX renderer). Quality and maintenance are uncertain.
- LibreOffice WASM as a heavy fallback.

ODP is supported by PPTXjs v2 (as an export target) and by LibreOffice WASM; no dedicated JS ODP renderer was found.

### Cited Findings
- SheetJS js-ppt is a clean-room, pure-JS PPT parser/writer built from the Microsoft Open Specifications. — [GitHub](https://github.com/SheetJS/js-ppt)
- @file-viewer/ppt is a browser preview engine that parses binary .ppt directly (not .pptx). A 0.1.3 version was unpublished; v0.2.0 exists. — [socket.dev 0.2.0](https://socket.dev/npm/package/@file-viewer/ppt/overview/0.2.0)
- ppt-codec exposes `readPptContent(bytes, password?)`, which returns metadata and slides. — [README](https://cdn.jsdelivr.net/npm/ppt-codec@2.2.23/README.md)
- Docstream is a Node/browser parser for legacy and modern office formats, including .ppt; it warns that layout may differ. — [README](https://cdn.jsdelivr.net/npm/@jose.espana/docstream@0.1.3/README.md)
- Thinkfree "Office Binary to OOXML" converts .ppt→.pptx in pure TypeScript and runs in modern browsers. It is likely commercial; the license was not verified. — [Thinkfree docs](https://www.developers.thinkfree.com/docs/office-binary-converter/)
- The npm `ppt` package only dumps text. — [README](https://cdn.jsdelivr.net/npm/ppt@0.0.2/README.md)
- The Rust omniparse crate only extracts text and metadata from .ppt, noting that full parsing requires a complete implementation of the binary format. — [docs.rs](https://docs.rs/crate/omniparse/0.4.1/source/src/parsers/document/ppt.rs)
- PPTXjs v2 lists "ODP conversion" among its export features. — [PPTXjs](https://github.com/meshesha/PPTXjs)
- OnlyOffice's conversion tables cover ppt/odp→pptx on its server products; whether the x2t WASM build has the same coverage is unverified. — [OnlyOffice conversion tables](https://api.onlyoffice.com/docs/docs-api/additional-api/conversion-api/conversion-tables/)

### Inferences
- **Recommended path for .ppt.** Treat .ppt as best effort: detect it via the OLE2 compound-file signature `D0 CF 11 E0`, then try a pure-JS converter into the internal scene model. If that fails or quality is too low, offer an optional LibreOffice WASM fallback (lazy-loaded, needs COOP/COEP) or show a "cannot preview" state.
- **Recommended path for ODP.** ODP is XML (ODF), so mapping `draw:` and `presentation:` elements into the same scene IR is much more tractable than binary .ppt.
- **Why .ppt is hard.** MS-PPT is a record-based binary format inside OLE2 compound storage. Shapes are stored as Escher/OfficeArt records, text as TextCharsAtom/StyleTextPropAtom records, and many files also carry a PPTX-like "PP12" extension. Full fidelity requires very large effort (background knowledge).

### Gaps
- Licenses, maintenance and rendering quality of @file-viewer/ppt, ppt-codec and Docstream were not verified.
- js-ppt's actual completeness (its last activity appears old) was not verified.
- No JS-native ODP renderer was found.
