# Text-Format Rendering and Browser Performance/Architecture for a React Document Viewer (as of Nov 2026)

Convention: claims marked **[verified]** were confirmed against the cited page during this research session (Nov 2026). Claims marked **[canonical, not re-fetched]** come from the project's own docs or repo, which is cited, but the page was not re-read in this session. Re-check those before treating them as final. Vendor-published benchmarks are flagged as such.

---

## A1. HTML: safely previewing untrusted HTML

### Takeaway
Render untrusted HTML in a `<iframe sandbox srcdoc>` without `allow-same-origin`, and add `allow-scripts` only if script execution is truly wanted. Sanitize with DOMPurify as well, as defense in depth and for inline (non-iframe) rendering. The native Sanitizer API (`setHTML`) is now in Chrome/Edge 146+ and Firefox 148+ but **not Safari**, so it can only be a progressive enhancement in 2026.

### Cited Findings
- **Sandbox tokens.** An empty `sandbox` applies all restrictions, and each token lifts one: `allow-scripts`, `allow-same-origin`, `allow-forms`, `allow-popups`, `allow-popups-to-escape-sandbox`, `allow-modals`, `allow-downloads`, `allow-top-navigation(-by-user-activation)`, and others. **[verified]** — [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
- **Never combine `allow-scripts` and `allow-same-origin` for same-origin content.** The framed document could remove its own sandbox, making it "no more secure than having no sandbox". Without `allow-same-origin`, the content gets an opaque origin that fails same-origin checks, which blocks cookies, storage and some APIs. **[verified]** — [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
- **Sandbox only protects inside the frame.** It is ineffective if the content can be opened outside the frame, for example in a new tab, so such content should also be served from a separate origin. Popups inherit sandbox restrictions unless `allow-popups-to-escape-sandbox` is set. **[verified]** — [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
- **`srcdoc` behavior:**
  - The document's location is `about:srcdoc`.
  - Relative URLs, including anchors, resolve against the **embedding document's URL**. In-document anchors need `about:srcdoc#id`.
  - `srcdoc` overrides `src`.
  - Markup in the attribute must be escaped (`&amp;`, `&quot;`). Setting the DOM property from React avoids manual escaping.

  **[verified]** — [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
- **Other iframe attributes:**
  - The `csp` attribute (an embedder-enforced CSP) exists. MDN links to `HTMLIFrameElement.csp` but gives no details. It is Chromium-only per prior knowledge and not verified this session.
  - `credentialless` loads the frame in an ephemeral context with no cookies or storage, and relaxes COEP embedding rules.

  **[verified]** — [MDN iframe](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe)
- **Sanitizer API / `Element.setHTML` support:**
  - Chrome 146+, Edge 146+, Firefox 148+ (desktop).
  - Chrome Android 157 and Samsung Internet 31+.
  - **Safari and iOS Safari: not supported** through 27.x.

  **[verified]** — [caniuse setHTML](https://caniuse.com/mdn-api_element_sethtml,mdn-api_sanitizer)
- Firefox 148 (Feb 2026) was the first browser to ship `setHTML`. **[verified via search snippet]** — [Mozilla Hacks](https://hacks.mozilla.org/2026/02/goodbye-innerhtml-hello-sethtml-stronger-xss-protection-in-firefox-148/)
- The web-features explorer marked the Sanitizer as "limited availability" (not Baseline), and some trackers lagged on Chrome status. — [web-features Sanitizer](https://web-platform-dx.github.io/web-features-explorer/features/sanitizer/); [web.dev Sanitizer](https://web.dev/articles/sanitizer)
- **DOMPurify** is the de-facto sanitizer: DOM-based, works in browsers, Apache-2.0 / MPL-2.0 dual license, about 20 KB min+gz. It supports `RETURN_DOM_FRAGMENT`, hooks, and `FORBID_TAGS` / `ADD_ATTR`. **[canonical, not re-fetched]** — [DOMPurify GitHub](https://github.com/cure53/DOMPurify)
- **CSP via `<meta http-equiv="Content-Security-Policy">`.** A `<meta>` CSP can be injected at the top of the `srcdoc` document, for example `default-src 'none'; img-src data: blob: https:; style-src 'unsafe-inline' https:`. The `frame-ancestors`, `report-uri` and `sandbox` directives are ignored in meta CSP. **[canonical, not re-fetched]** — [MDN CSP meta](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP)

### Inferences
- **Recommended pipeline:**
  1. Decode the bytes with an encoding check (see A4).
  2. Run DOMPurify, or `setHTML`/`Sanitizer` where available, with `WHOLE_DOCUMENT` to strip scripts and event handlers.
  3. Inject `<meta CSP>` and `<base href>`. Set `<base>` to the document's source URL so relative resources resolve.
  4. Render in `<iframe sandbox="" srcdoc=...>`, adding `allow-popups allow-popups-to-escape-sandbox` only if links should open, and set `referrerpolicy="no-referrer"`.
- **Relative resources** from a local file or ZIP (images, CSS) have no URL. Rewrite them to `blob:` URLs created in the parent. A sandboxed opaque-origin frame can load blob URLs minted by the parent. This needs testing per browser and is flagged as a gap.
- **srcdoc vs blob URL for the document itself:**
  - Both work with `sandbox`.
  - `srcdoc` has no lifecycle to manage.
  - A blob URL needs `URL.revokeObjectURL` and is same-origin with the parent if sandboxing is omitted, which is dangerous.
  - Prefer `srcdoc` plus `sandbox`.
- **Auto-resizing.** Without `allow-same-origin`, the parent cannot read `contentDocument`. Auto-resizing therefore needs a tiny trusted script inside the frame that posts `scrollHeight` through a `ResizeObserver` and `postMessage`. That requires `allow-scripts`, which conflicts with "no scripts". Alternatives:
  - Use a fixed-height frame with internal scrolling (simplest and safest).
  - Inject only your own script and have the CSP permit only that script by nonce or hash, while DOMPurify removes all user scripts.

  The nonce approach is the best compromise for a viewer.
- **Inline (non-iframe) rendering** of sanitized HTML through `dangerouslySetInnerHTML` lets document CSS leak into the host app. If you render inline, use Shadow DOM for style isolation.

### Gaps
- Exact current status of the `csp` iframe attribute (Chromium-only "CSP Embedded Enforcement") was not verified this session.
- Whether Safari Technology Preview has the Sanitizer behind a flag: caniuse says "unknown".
- No source confirmed cross-browser behavior of parent-minted `blob:` URLs inside opaque-origin sandboxed frames.

---

## A2. Markdown: markdown-it vs marked vs remark/rehype (react-markdown) vs micromark; math and Mermaid

### Takeaway
For a viewer, use **markdown-it**, or **marked** if size matters most, to produce HTML, then sanitize with DOMPurify, or use **react-markdown** (remark/rehype) if you want React elements and the plugin ecosystem without `dangerouslySetInnerHTML`. markdown-it is the fastest, marked is the smallest, and micromark/remark are the most spec-correct but around 10x slower. Lazy-load KaTeX and Mermaid only when math or mermaid fences are detected.

### Cited Findings
- **Bundle size (TanStack's esbuild-measured comparison, gzip):** marked about 12.5 KB, micromark about 15.4 KB, unified+remark+rehype about 36.8 KB, markdown-it about 52.7 KB. Feature sets differ, and TanStack has a competing product. **[search snippet; the TanStack page defers numbers to a generated report]** — [TanStack Markdown comparison](https://tanstack.com/markdown/latest/docs/comparison); [sizes report](https://github.com/TanStack/markdown/blob/main/reports/sizes.md)
- **GFM:** marked and markdown-it include GFM tables, task lists and strikethrough. micromark adds them through extensions (`micromark-extension-gfm`, and `remark-gfm` for remark). commonmark.js has no GFM. **[verified]** — [TanStack comparison](https://tanstack.com/markdown/latest/docs/comparison)
- **Raw HTML defaults:** disabled by default in markdown-it and micromark, **enabled by default in marked** (and commonmark.js). For unified it depends on the pipeline. **[verified]** — [TanStack comparison](https://tanstack.com/markdown/latest/docs/comparison)
- **Speed (one benchmark):** markdown-it about 2.08 ms, marked about 3.06 ms, micromark/remark about 35–42 ms on the same input. This is a third-party benchmark on a single fixture. — [ox-content performance](https://ox-content.void.app/performance/index.html)
- **Newcomer:** TanStack Markdown (2026) targets small, deterministic docs rendering with a serializable AST and React renderer. Raw HTML is off by default and full syntax compatibility is not a goal. **[verified]** — [TanStack comparison](https://tanstack.com/markdown/latest/docs/comparison)
- **react-markdown** (MIT) builds on remark/rehype and renders to React elements, not HTML strings, so it is safe by default: raw HTML is ignored unless `rehype-raw` is added, and `rehype-sanitize` is available. **[canonical, not re-fetched]** — [react-markdown GitHub](https://github.com/remarkjs/react-markdown)
- **Math:** `remark-math` + `rehype-katex`, or `markdown-it-texmath` / `@vscode/markdown-it-katex`. KaTeX (MIT) needs its CSS and fonts. **[canonical, not re-fetched]** — [KaTeX](https://katex.org/)
- **Mermaid** (MIT) is large (several hundred KB+), so dynamic-import it on demand. Its `securityLevel: 'strict'` (default) or `'sandbox'` renders into a sandboxed iframe. **[canonical, not re-fetched]** — [Mermaid config](https://mermaid.js.org/config/usage.html)
- **Licenses:** marked (MIT), markdown-it (MIT), micromark/remark/unified (MIT). **[canonical]** — [npm-compare](https://npm-compare.com/markdown-it,marked,micromark,remark,showdown)

### Inferences
- **Recommendation:** use markdown-it with `html: false` and `linkify` plus a plugin set (footnote, task-lists, texmath), then DOMPurify, then render. Or use react-markdown with `remark-gfm` for a pure-React tree. With marked, always sanitize, because raw HTML is on by default.
- Run the parse in a worker for large files (markdown-it is pure JS and worker-safe), and post the HTML string back.
- Hand code fences to the code highlighter (A3) lazily.

### Gaps
- No independent 2026 benchmark covering all four libraries on identical large inputs.
- Exact current Mermaid bundle size was not verified.

---

## A3. Code highlighting: Shiki, Prism, highlight.js, CodeMirror 6 as read-only viewer; language detection

### Takeaway
Use **Shiki with the JavaScript regex engine** and fine-grained `shiki/core` imports (VS Code-quality TextMate grammars, no WASM) for small and medium files. Use **CodeMirror 6 read-only** for large files, since its built-in viewport virtualization handles millions of lines and it includes search. Use highlight.js `highlightAuto` only when language auto-detection is needed, or a heuristic by file extension.

### Cited Findings
- **Shiki regex engines:**
  - The default **Oniguruma engine is WASM** (a C regex engine) and gives maximum compatibility.
  - The **JavaScript RegExp engine** avoids loading the large WASM, cuts startup and bundle cost, and is sometimes faster. It transpiles patterns with oniguruma-to-es.
  - As of Shiki 3.9.1 **all built-in languages are supported** by the JS engine.
  - It needs the RegExp `v` flag (ES2024), with a fallback to `u` (fewer grammars). It throws on unconvertible patterns unless `forgiving: true`.
  - Shiki recommends the JS engine for browsers.

  **[verified]** — [Shiki regex engines](https://shiki.style/guide/regex-engines)
- **Fine-grained bundles:** `createHighlighterCore` from `shiki/core` takes languages and themes as dynamic imports (`import('@shikijs/langs/javascript')`) and an `engine`. `createJavaScriptRawEngine` with precompiled langs (`@shikijs/langs-precompiled`, `shiki-codegen --precompiled`) skips transpilation, but precompiled langs had a known issue at the time. **[verified]** — [Shiki regex engines](https://shiki.style/guide/regex-engines)
- **Shiki license and output:** MIT. It outputs HTML strings or HAST, and has `codeToHast` for React integration. **[canonical, not re-fetched]** — [Shiki](https://shiki.style/)
- **CodeMirror 6 viewport rendering:**
  - It renders only the viewport, replacing off-screen content with sized placeholders. The viewport cannot be disabled because the performance design depends on it. — [CM Discuss](https://discuss.codemirror.net/t/improve-scroll-performance-tradeoff/8825)
  - The official example loads a few million lines, and highlighting stops partway down when scrolled far. — [CodeMirror huge doc example](https://codemirror.net/examples/million/)
  - The incremental parser pauses when the editor is unfocused, which is intentional. — [CM Discuss](https://discuss.codemirror.net/t/long-document-stops-parsing-halfway/3605)
- **CodeMirror read-only setup:** `EditorState.readOnly.of(true)` + `EditorView.editable.of(false)`. `@codemirror/search` provides find, and `@codemirror/language-data` lazy-loads languages. License MIT. **[canonical, not re-fetched]** — [CodeMirror docs](https://codemirror.net/docs/ref/)
- **highlight.js** (BSD-3) has `highlightAuto()` relevance-based language detection. **Prism** (MIT) is small and regex-based, has no auto-detect, and its v2 has been long-pending. **[canonical, not re-fetched]** — [highlight.js](https://highlightjs.org/); [Prism](https://prismjs.com/)

### Inferences
- **Size-based strategy:**
  - Under about 5k lines: Shiki (JS engine), output to HAST and React, theme follows light/dark via CSS variables (`themes: {light, dark}`).
  - Over about 5k lines, or over a byte threshold such as 1 MB: CodeMirror 6 read-only with a lezer grammar.
  - Plain text over 50 MB: a custom virtualized line list, without CodeMirror.
- **Language detection:** extension or MIME map first, then shebang or modeline, then highlight.js `highlightAuto` restricted to a short subset. Lazy-load highlight.js only for the fallback.

### Gaps
- Concrete 2026 KB numbers for Shiki JS-engine core vs the WASM file (about 600 KB+ per prior knowledge, unverified).
- Lighter detectors such as `guesslang` / `vscode-languagedetection` (ML models) were not researched.

---

## A4. JSON/XML viewers and text encoding detection

### Takeaway
No dominant virtualized React JSON tree exists in 2026. Either use **react-json-view-lite** (fast, zero-dependency) for small and medium JSON, or build a "flatten visible nodes + @tanstack/virtual" tree for large JSON, with parsing in a worker. For XML, pretty-print and show a tree using DOMParser (main thread or a worker-compatible parser). For encoding, use a BOM check, then `TextDecoder('utf-8', {fatal:true})`, then a jschardet fallback.

### Cited Findings
- **react-json-view-lite:** focused on performance for large JSON over features, written in TypeScript, zero dependencies. — [socket.dev react-json-view-lite](https://socket.dev/npm/package/react-json-view-lite)
- **Virtualized alternatives:**
  - `@juxtapos/json-viewer` switches to a virtualized renderer above 3000 nodes and needs a bounded height. — [pkgstats](https://www.pkgstats.com/pkg:@juxtapos/json-viewer)
  - `@stingr/json-viewer` offers virtual scrolling and search but is young (v0.1.5). — [pkgstats](https://www.pkgstats.com/pkg:@stingr/json-viewer)
  - `react-obj-view` is built for massive objects. — [DEV](https://dev.to/vothanhdat/introducing-react-obj-view-a-high-performance-object-inspector-for-react-4hab)
- **react-json-tree** (redux-devtools lineage) is popular, has themes and Immutable support, and **no virtualization**. — [socket.dev react-json-tree](https://socket.dev/npm/package/react-json-tree)
- **Common DIY pattern:** flatten the expanded nodes into an array and virtualize with react-window. A developer found no library doing both deep navigation and virtualization. — [DEV: virtualizing huge JSON](https://dev.to/utku_akyuz/virtualizing-huge-json-files-in-react-the-technical-breakdown-3ef4); [DEV: 1M JSON nodes](https://dev.to/vothanhdat/how-i-render-1-million-json-nodes-without-blocking-the-browser-4o67)
- **`@uiw/react-json-view`** (MIT) is the maintained successor-style option to the abandoned `react-json-view` (mac-s-g). **[canonical, not re-fetched]** — [@uiw/react-json-view](https://classic.yarnpkg.com/en/package/@uiw/react-json-view)
- **TextDecoder:** with `{fatal: true}` it throws on invalid sequences, which makes it a cheap UTF-8 validity test. It supports the WHATWG encodings (windows-1252, shift_jis, gbk, and others) for decoding. **[canonical, not re-fetched]** — [MDN TextDecoder](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder)
- **jschardet** (LGPL-2.1, a port of Mozilla's universal charset detector) detects legacy encodings. The LGPL license matters for bundling. **[canonical, not re-fetched]** — [jschardet GitHub](https://github.com/aadsm/jschardet)

### Inferences
- **Large JSON:**
  - `JSON.parse` in a worker blocks only the worker, but transferring the parsed object back costs a structured clone. Better: keep the object in the worker and expose `getChildren(path, range)` through Comlink, so the UI requests only visible nodes.
  - For files over about 100 MB, consider a streaming parser (e.g. `@streamparser/json`, unverified) or a text-mode view in CodeMirror.
- **XML:**
  - DOMParser is fast and native but main-thread only (it is not available in workers).
  - For worker parsing, use txml or saxes (see B4).
  - Check `parsererror` in the DOMParser output for malformed XML.
- **Encoding decision order:**
  1. BOM (UTF-8/16LE/16BE).
  2. Try UTF-8 fatal on the first about 64 KB.
  3. jschardet on a sample.
  4. Default to windows-1252.

  Only load jschardet in the fallback branch.

### Gaps
- The maintenance status and benchmarks of the JSON viewers in 2026 were not found.
- Encoding detectors with permissive licenses (e.g. `chardet` npm, MIT, which works in browsers?) were not verified.

---

## B1. Web workers, Comlink, transferables, SharedArrayBuffer/COOP-COEP, OffscreenCanvas

### Takeaway
Parse in module workers wrapped with Comlink. Move `ArrayBuffer`s as transferables (zero-copy). **Avoid depending on SharedArrayBuffer**, because it requires COOP/COEP headers that a library cannot impose on host apps. OffscreenCanvas is available in all major browsers, including Safari 16.4+ (2D), but iOS has crash reports and tight canvas memory caps.

### Cited Findings
- **Cross-origin isolation requirements:**
  - `COOP: same-origin` + `COEP: require-corp` on the top document.
  - CORP or CORS on all cross-origin subresources.
  - `allow="cross-origin-isolated"` on iframes.
  - Check `self.crossOriginIsolated`.

  These are **HTTP headers**, and the article describes no meta-tag route. **[verified]** — [web.dev COOP/COEP](https://web.dev/articles/coop-coep)
- **COEP `credentialless`** relaxes the CORP requirement. web.dev lists it as Chrome 96+/Edge only. That article is old: Firefox has since added it, but this was not verified this session. **[verified that web.dev says Chrome/Edge only; possibly outdated]** — [web.dev COOP/COEP](https://web.dev/articles/coop-coep)
- **OffscreenCanvas in Safari:**
  - Safari 16.4 shipped OffscreenCanvas 2D only. WebGL in OffscreenCanvas was tracked in WebKit bug 254071, and a commenter infers Safari 17+.
  - caniuse lists iOS Safari 16.4–26.3 as supported.

  — [caniuse OffscreenCanvas](https://caniuse.com/offscreencanvas); [WebKit 254071](https://bugs.webkit.org/show_bug.cgi?id=254071)
- **iOS crash report:** OffscreenCanvas on iOS 16.4 crashed the page after a few draws, where a regular canvas did not. — [WebKit bug 254974](https://bugs.webkit.org/show_bug.cgi?id=254974)
- **Comlink** (Apache-2.0, about 1.1 KB) wraps `postMessage` in RPC proxies. `Comlink.transfer(value, [buffers])` marks transferables. **[canonical, not re-fetched]** — [Comlink GitHub](https://github.com/GoogleChromeLabs/comlink)

### Inferences
- **Architecture:**
  - Use one worker per heavy format (zip/xml, markdown, pdf), created lazily and terminated on unmount or idle.
  - Pass the `ArrayBuffer` with transfer (the caller loses access; clone first if the original is still needed).
  - Return results as strings, or as typed-array-encoded structures rather than deep object graphs, to cut clone cost.
- **OffscreenCanvas** suits rasterizing pages in a worker (PDF/PPTX thumbnails). Feature-detect `transferControlToOffscreen`, and fall back to main-thread canvas on iOS if instability is observed.

### Gaps
- Current Firefox/Safari support for COEP credentialless was not verified.
- No 2026 measurements of structured-clone cost vs transfer were collected.

---

## B2. Lazy-loading renderers and shipping workers/WASM from an npm library (Vite, Webpack 5, Next.js); CSP

### Takeaway
Ship ESM-only, with `sideEffects: false`. Put each renderer behind `React.lazy(() => import('./renderers/x'))` with per-format subpath exports. Create workers with the literal `new Worker(new URL('./x.worker.js', import.meta.url), { type: 'module' })` form, which Webpack 5, Vite and Next.js statically detect. Also expose escape hatches (`workerUrl` / `wasmUrl` / a worker factory option) for setups where detection breaks, such as Vite dependency pre-bundling or strict CSP.

### Cited Findings
- **Webpack 5** natively bundles `new Worker(new URL('./worker.js', import.meta.url))` with no loader, **ESM only**. CommonJS workers are unsupported. — [webpack Web Workers guide](https://webpack.js.org/guides/web-workers)
- **Vite dependency pre-bundling (esbuild)** can break `new URL(..., import.meta.url)` inside node_modules, because relative paths are lost when deps are folded into one file. Workarounds: `optimizeDeps.exclude: ['your-lib']`, or package-qualified paths. Some reports show failure in dev but success in build. — [Vite issue #10839](https://github.com/vitejs/vite/issues/10839); [Vite issue #7015](https://redirect.github.com/vitejs/vite/issues/7015)
- **Next.js** detects the `new Worker(new URL(...))` form and bundles it. Libraries wrap worker creation in a factory because the literal pattern must be visible to the bundler. — [next-webworker-pool](https://www.npmjs.org/package/next-webworker-pool)
- **General pattern for non-JS assets** (WASM, workers): `new URL('./file.wasm', import.meta.url)` is the cross-bundler standard. — [web.dev bundling non-JS resources](https://web.dev/articles/bundling-non-js-resources)
- **Avoid** the deprecated `rollup-plugin-replace-worker-import-meta-url`. — [npm](https://npmjs.com/package/rollup-plugin-replace-worker-import-meta-url)

### Inferences
- **Library packaging checklist:**
  1. ESM output preserving modules (Rollup/tsup with `preserveModules`, or Vite library mode with multiple entries) so the `new URL` literals survive unbundled.
  2. `exports` subpaths per renderer (`your-lib/markdown`, `your-lib/docx`) plus a default registry that lazy-imports.
  3. Document `optimizeDeps.exclude` for Vite users.
  4. Next.js: mark components `'use client'`, and guard `window` and `Worker` behind effects (no SSR).
  5. Provide a `createWorker?: () => Worker` and a `wasmUrl?` option.
  6. **CSP for consumers:**
     - Module workers from the same origin need `worker-src 'self'`.
     - Blob-URL workers (inlined worker strings) need `worker-src blob:`, which many strict CSPs forbid, so do not inline by default.
     - WASM needs `script-src 'wasm-unsafe-eval'`.

     Shiki's JS engine avoids WASM entirely, which is a CSP win.
- **Inline-worker fallback** (a `?worker&inline`-style blob) is convenient but conflicts with CSP. Offer it as an opt-in.

### Gaps
- No official 2026 Next.js (Turbopack) documentation was fetched that confirms worker `new URL` support in Turbopack specifically. Flag this for testing.
- No source found on how `wasm-unsafe-eval` support varies across browsers in 2026 (prior knowledge: supported in all evergreen browsers).

---

## B3. Streaming fetch, Range requests, progress, AbortController

### Takeaway
Use `fetch` + `response.body.getReader()` to stream with progress (bytes read / `Content-Length`, which is unknown when the response is compressed). Pass an `AbortSignal` through every stage, including fetch, worker messages and lazy imports. Use HTTP `Range` requests (`206 Partial Content`) for formats with indexes at the end, such as ZIP's central directory or PDF xref, when the server supports `Accept-Ranges: bytes` and CORS exposes the headers.

### Cited Findings
- `Range: bytes=start-end` returns `206 Partial Content` with `Content-Range`. Servers advertise support via `Accept-Ranges: bytes`. **[canonical, not re-fetched]** — [MDN Range requests](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Range_requests)
- `Range` is a CORS-safelisted request header only for a single simple byte range. `Content-Range` / `Content-Length` must be exposed through `Access-Control-Expose-Headers` for JS to read them cross-origin. **[canonical, not re-fetched]** — [Fetch spec CORS-safelisted](https://fetch.spec.whatwg.org/#cors-safelisted-request-header)
- zip.js has `HttpRangeReader` / `HttpReader` with `useRangeHeader` to read only the central directory and the needed entries remotely. **[canonical, not re-fetched]** — [zip.js docs](https://gildas-lormeau.github.io/zip.js/)
- The existing cyntler viewer does a `HEAD` prefetch to guess Content-Type, configurable via `prefetchMethod` because some servers reject HEAD. **[verified]** — [cyntler README](https://cdn.jsdelivr.net/npm/@cyntler/react-doc-viewer@1.17.1/README.md)

### Inferences
- **Progress:** `Content-Length` reflects compressed bytes when `Content-Encoding: gzip`, so show an indeterminate state when the encoding is non-identity.
- **Cancellation:** cancel with `controller.abort()`. In the worker, check a cancellation flag between chunks, or call `worker.terminate()` for hard cancel.
- **Content-type sniffing:** sniff magic bytes from the first chunk (`%PDF`, `PK\x03\x04`, `{`/`[` for JSON) rather than relying on HEAD.

### Gaps
- No benchmarks were gathered for range-based ZIP reading vs a full download.

---

## B4. Unzipping OOXML (fflate vs JSZip vs zip.js) and fast XML parsing

### Takeaway
**fflate** (MIT, about 8 KB base) is the best default: fastest pure-JS, low memory, worker-capable async APIs, and per-entry `filter` in `unzip`/`unzipSync` so only needed parts are inflated. **zip.js** (BSD-3) wins for huge or remote archives (streams, Range reads, built-in worker pool, native `DecompressionStream`). **Avoid JSZip** for new work: it is slower and memory-hungry (buffers everything). For XML, DOMParser is the fastest on the main thread. In workers use **txml** (near-DOMParser speed, MIT) or **saxes** (streaming SAX). fast-xml-parser is slower.

### Cited Findings
- **Vendor benchmarks (zip.js's own BENCHMARKS.md, so vendor-published):**
  - fflate was the fastest pure-JS compressor. Peak memory for compression: fflate 62 MB vs JSZip (pako) 69 MB vs zip.js pure-JS 114 MB. — [zip.js BENCHMARKS 2.15.0](https://jsr.io/@zip-js/zip-js/2.15.0/BENCHMARKS.md)
  - Another run: fflate zipSync 3103 ms, zip.js WASM zlib 4176 ms, JSZip 5758 ms. — [zip.js BENCHMARKS 2.8.52](https://jsr.io/@zip-js/zip-js/2.8.52/BENCHMARKS.md)
  - An older run: JSZip about 527 MB memory vs fflate about 87 MB. — [zip.js BENCHMARKS 2.9.0](https://jsr.io/@zip-js/zip-js/2.9.0/BENCHMARKS.md)
- fflate README: about 8 KB minified base bundle. **[search snippet]** — [fflate README](https://unpkg.com/fflate@0.6.4/README.md)
- **fflate features:** `unzip` (async, uses workers internally), `unzipSync`, streaming `Unzip` class with `UnzipInflate`, and the `filter` option to skip entries. License MIT. **[canonical, not re-fetched]** — [fflate GitHub](https://github.com/101arrowz/fflate)
- **zip.js features:** Web Workers (configurable `maxWorkers`), uses native Compression Streams when available, Range-based `HttpRangeReader`, lazy per-entry `entry.getData()`. License BSD-3-Clause. **[canonical, not re-fetched]** — [zip.js](https://github.com/gildas-lormeau/zip.js)
- **XML parser speeds (author-reported, tXml README):** tXml 100 ms, fast-xml-parser 250 ms, DOMParser 95 ms (browser only). tXml claims 2–3x faster than fast-xml-parser. — [tXml v6 README](https://cdn.jsdelivr.net/npm/txml@6.0.3/README.md)
- **saxes:** one sax-wasm comparison put saxes at 41 ms vs sax-js 117 ms (workload unclear). eksml claims 1.2–1.5x over tXml (competitor claim). — [sax-wasm](https://npmjs.com/package/sax-wasm); [eksml](https://github.com/evoactivity/eksml)
- No rigorous independent browser benchmark of all four XML parsers on the same input was found. — [comparison gist](https://gist.github.com/bmaupin/eeab2b4dffab18f12a1b5f279e0dcb75)

### Inferences
- **OOXML flow:**
  1. Read the central directory.
  2. Inflate `[Content_Types].xml`, `_rels/.rels`, and the main part (`word/document.xml`, `ppt/presentation.xml` + `slideN.xml`, `xl/workbook.xml` + `sharedStrings.xml` + `sheetN.xml`) on demand.
  3. Leave media entries compressed until displayed, then convert them to Blob URLs.

  fflate `unzip` with `filter`, or a custom lazy reader built on fflate's `Inflate` over entry offsets, gives per-entry lazy decompression.
- **XLSX:** `sheetN.xml` can be hundreds of MB. Use streaming SAX (saxes) in a worker rather than a DOM tree.
- **DOCX/PPTX:** parts are small enough for txml or DOMParser. DOMParser is not available in workers, so choose txml or saxes for worker-side parsing.
- **Native alternative:** `DecompressionStream('deflate-raw')` is now in all evergreen browsers per prior knowledge (Safari 16.4+, unverified this session). It enables a near-zero-size custom ZIP reader.

### Gaps
- The `DecompressionStream('deflate-raw')` support matrix was not verified this session.
- No independent (non-vendor) zip benchmark for decompression specifically; the benchmarks cited focus on compression.

---

## B5. Virtualization, IntersectionObserver lazy pages, memory and canvas limits

### Takeaway
Use **@tanstack/react-virtual** (headless, MIT, dynamic measurement) as the default virtualizer. Use **react-virtuoso** when variable-height items with minimal setup matter. **react-window** (MIT) is small and stable but fixed or variable sizes need more manual work. For paged documents, render placeholders sized from page metadata and rasterize via IntersectionObserver with `rootMargin` prefetch, capping the number of live canvases. Budget for Safari/iOS canvas limits: about 16.7 MP per canvas historically and about 256–384 MB total canvas memory on iOS.

### Cited Findings
- **Safari canvas area limit:** 16,777,216 px (4096×4096), plus warnings that the canvas is "too big". — [PQINA canvas area](https://pqina.nl/blog/canvas-area-exceeds-the-maximum-limit/)
- **iOS total canvas memory:** capped at about 384 MB on iOS 15, lower on earlier versions, likely device-specific. A WebKit regression on iOS 12 cites 256 MB. These are older figures, and current iOS limits are unconfirmed. — [PQINA total canvas memory](https://www.pqina.nl/blog/total-canvas-memory-use-exceeds-the-maximum-limit/); [WebKit 195325-era reports via search](https://bugs.webkit.org/show_bug.cgi?id=183720)
- **CodeMirror** already virtualizes internally (see A3), so do not wrap it in another virtualizer. — [CM Discuss](https://discuss.codemirror.net/t/improve-scroll-performance-tradeoff/8825)
- **Virtualizer libraries:**
  - @tanstack/virtual (MIT): headless, supports dynamic `measureElement`, React/Vue/Solid/Svelte adapters.
  - react-virtuoso (MIT core): auto-measures variable heights.
  - react-window (MIT): v2 (2025) rewrote the API with `List`/`Grid`.

  **[canonical, not re-fetched]** — [TanStack Virtual](https://tanstack.com/virtual/latest); [react-virtuoso](https://virtuoso.dev/); [react-window](https://github.com/bvaughn/react-window)

### Inferences
- **Page rendering policy:**
  - Keep at most N rendered canvases (e.g. visible ±2 pages).
  - Release off-screen canvases by setting `width = height = 0`, which frees iOS memory.
  - Render at `devicePixelRatio` but clamp the total pixel count per canvas below 16 MP, using tiling for zoom.
- Use `IntersectionObserver` with `rootMargin: '100% 0px'` to prefetch.

### Gaps
- No authoritative current (iOS 18–26) canvas memory limits found.
- Chrome and Firefox max canvas dimensions (prior knowledge: about 32767 px per side and about 268 MP area in Chrome) were not verified.

---

## B6. Existing multi-format React viewers: architecture and weaknesses

### Takeaway
Open-source React multi-format viewers are thin plugin registries over per-format renderers. They are typically unmaintained and **outsource Office formats to Microsoft's online viewer** (public URLs only, so not browser-only). Commercial SDKs (Apryse WebViewer, Nutrient Web SDK) solve this with WASM rendering engines at large bundle and licensing cost. This is the gap a modern browser-only library can fill.

### Cited Findings
- **@cyntler/react-doc-viewer architecture:**
  - A provider and reducer store with styled-components.
  - Each format is a renderer component with static `fileTypes` and `weight`, selected by MIME or extension, with custom renderers via the `pluginRenderers` prop.
  - Per-renderer `fileLoader(documentURI, signal, fileLoaderComplete)` overrides loading.
  - A HEAD prefetch guesses Content-Type.

  **[verified]** — [cyntler README](https://cdn.jsdelivr.net/npm/@cyntler/react-doc-viewer@1.17.1/README.md); [awesome.ecosyste.ms summary](https://awesome.ecosyste.ms/api/v1/projects/github.com%2Fcyntler%2Freact-doc-viewer)
- **cyntler weaknesses:**
  - doc/docx/xls/xlsx/ppt/pptx are rendered **through Microsoft's online document viewer iframe** and are "public URL only".
  - The maintainer says development has **stopped** for lack of time.
  - It is itself a fork of the inactive Alcumus/react-doc-viewer.

  **[verified]** — [cyntler README](https://cdn.jsdelivr.net/npm/@cyntler/react-doc-viewer@1.17.1/README.md)
- **cyntler supported types:** bmp, csv, odt, doc(x), gif, htm(l), jpg/jpeg, pdf, png, ppt(x), tiff, txt, xls(x), mp4, webp. Text and code formats are limited to txt/html/csv, with no markdown, syntax highlighting or JSON. **[verified]** — [cyntler README](https://cdn.jsdelivr.net/npm/@cyntler/react-doc-viewer@1.17.1/README.md)
- **react-file-viewer** (Plangrid) has been archived and unmaintained for years. It was built on old React and webpack, used mammoth for DOCX and pdf.js, and has known SSR and bundle issues. **[canonical, not re-fetched]** — [react-file-viewer GitHub](https://github.com/plangrid/react-file-viewer)
- **Commercial references:**
  - Apryse WebViewer (formerly PDFTron) and Nutrient Web SDK (formerly PSPDFKit) render PDF and Office **client-side via WASM engines**, at multi-MB payloads.
  - Both are proprietary per-domain or seat licenses.
  - Both ship assets that must be self-hosted (a `path`/`baseUrl` to a copied `lib` folder), which shows the "assets outside the bundle" pattern.

  **[canonical, not re-fetched]** — [Apryse WebViewer](https://docs.apryse.com/web/guides/get-started); [Nutrient Web](https://www.nutrient.io/guides/web/)

### Inferences
- **Design lessons:**
  1. Keep the plugin/renderer registry (weight-based selection is a good idea), but make each renderer a **lazy chunk** rather than importing all of them.
  2. Do content sniffing from bytes rather than HEAD.
  3. Never depend on a third-party server, to stay truly browser-only.
  4. Support `File`/`Blob`/`ArrayBuffer` inputs, not only URLs.
  5. Allow `AbortSignal` per load (cyntler's `fileLoader` signal is a good pattern).
  6. Use a headless core plus an optional UI, so CSS-in-JS does not get forced on consumers.
- **The commercial-SDK asset folder pattern** (copy `/lib` to public and pass `path`) is a robust fallback when bundler `new URL` detection fails. Offer both.

### Gaps
- The license file for @cyntler/react-doc-viewer was not stated on the README page; it is believed to be Apache-2.0 but unverified.
- Current 2026 bundle sizes for Apryse and Nutrient were not verified.
- No other 2025–2026 OSS multi-format React viewers were surveyed (e.g. `@iamjariwala/react-doc-viewer` or similar forks).
