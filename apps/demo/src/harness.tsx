// Bare viewer used by the visual regression tests: renders one file full-window and reports status.
//   /harness.html?file=/corpus/poi/sample.docx&theme=light&toolbar=0[&password=...][&remember=1][&lang=pseudo|pseudo-rtl][&locale=ar]
//   [&ui=custom][&slot=toolbar][&toolbar=custom][&links=intercept][&workers=0|broken][&matchworker=blob]
//   [&edit=1|lines][&mode=edit][&save=ok|fail|download][&autosave=debounced|immediate][&leave=1][&drafts=idb][&docid=…]
//   HTML pages: [&scripts=1] turns on allowScripts.
//   Citations: window.__cite drives the viewer's citations and records its events; [&cite=panel] shows the Citations panel.
import { createRoot } from 'react-dom/client';
import '@anypreview/react/styles.css';
import '@anypreview/react/office-fonts';
import { createRef } from 'react';
import { defaultRenderers, DocViewer, pseudoMessages, type Citation, type CitationResult, type DocKind, type DocViewerController, type DocViewerHandle, type ThemeMode } from '@anypreview/react';
import { linesRenderer } from './LinesEditor';
import { indexedDbDraftStore } from '@anypreview/react/drafts-indexeddb';
import { CustomViewer } from './CustomViewer';
import { extractText, type ExtractedText } from '@anypreview/react';
// Search's own text reader, so tests compare extractText with exactly what search sees.
import { collectText } from '../../../packages/react/src/search';

/** A worker that fails to load, to check the viewer's fallbacks. */
const brokenWorker = () => new Worker(URL.createObjectURL(new Blob(['throw new Error("worker failed to load")'], { type: 'text/javascript' })));

/**
 * An app-supplied citation matching worker (C1E), started from a blob: URL as an app under a
 * strict CSP (`worker-src blob:`) might: it loads the matcher worker module. Counted in __matchWorkers.
 */
const blobMatchWorker = () => {
  window.__matchWorkers = (window.__matchWorkers ?? 0) + 1;
  const src = `import ${JSON.stringify(new URL('../../../packages/react/src/citations/matcher.worker.ts', import.meta.url).href)};`;
  return new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), { type: 'module' });
};

declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
    __matchWorkers?: number;
    /** Renders of the custom (headless) viewer, to check it settles. */
    __renders?: number;
    /** Editing checks: what onSave received, every save status and change. */
    __edit: { saved: string[]; savedBase64: string[]; statuses: string[]; changes: string[]; failSaves: number };
    /** Text checks: extractText over the open file, and search's text of an element. */
    __text: { extract: () => Promise<ExtractedText>; collect: (el: Element) => string };
    /** Citation checks: the viewer's citations API, and what its events reported. */
    __cite: {
      handle: () => DocViewerHandle | null;
      resolved: CitationResult[][];
      clicks: string[];
    };
  }
}

const params = new URLSearchParams(location.search);
const file = params.get('file') ?? '';
const theme = (params.get('theme') ?? 'light') as ThemeMode;
window.__dp = { status: 'loading' };
window.__text = {
  extract: async () => extractText(await (await fetch(file)).arrayBuffer(), { fileName: file.split('/').pop(), pdf: { assetsUrl: `${import.meta.env.BASE_URL}pdfjs/` } }),
  collect: (el) => collectText(el).text,
};

/** Stable, so the page is not drawn again on every render. */
const HTML_SCRIPTS = { allowScripts: true };

const Viewer = params.get('ui') === 'custom' ? CustomViewer : DocViewer;
const viewerRef = createRef<DocViewerHandle>();
window.__cite = { handle: () => viewerRef.current, resolved: [], clicks: [] };
const citationProps = {
  onCitationsResolved: (results: CitationResult[]) => window.__cite.resolved.push(results),
  onCitationClick: (c: Citation) => window.__cite.clicks.push(c.id),
};

// Editing checks: a plain-text file becomes editable line by line. `save=fail` rejects the next
// `failSaves` saves (default: all), to check the error banner, retry and autosave back-off.
window.__edit = { saved: [], savedBase64: [], statuses: [], changes: [], failSaves: Infinity };
const editParams = params.get('edit')
  ? {
      renderers: params.get('edit') === 'lines' ? [linesRenderer, ...defaultRenderers] : undefined,
      edit: {
        author: 'Test',
        initialMode: params.get('mode') === 'edit' ? ('edit' as const) : undefined,
        autoSave: (params.get('autosave') ?? 'off') as 'off' | 'debounced' | 'immediate',
        autoSaveDelay: 300,
        confirmLeave: params.get('leave') === '1',
        drafts: params.get('drafts') === 'idb' ? { store: indexedDbDraftStore({ name: 'anypreview-test-drafts' }), documentId: params.get('docid') ?? undefined, delay: 200 } : undefined,
      },
      onSave:
        params.get('save') === 'download'
          ? undefined
          : async (bytes: Uint8Array) => {
              if (params.get('save') === 'fail' && window.__edit.failSaves-- > 0) throw new Error('The server is not reachable.');
              window.__edit.saved.push(new TextDecoder().decode(bytes));
              window.__edit.savedBase64.push(btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')));
            },
      onSaveStateChange: (s: string) => window.__edit.statuses.push(s),
      onChange: (c: { source: string; ops: unknown[] }) => window.__edit.changes.push(`${c.source}:${c.ops.length}`),
    }
  : {};

createRoot(document.getElementById('root')!).render(
  <Viewer
    ref={viewerRef}
    {...citationProps}
    showCitations={params.get('cite') === 'panel'}
    source={file}
    type={(params.get('type') ?? undefined) as DocKind | undefined}
    theme={theme}
    password={params.get('password') ?? undefined}
    toolbar={
      params.get('toolbar') === 'custom'
        ? { start: ['fileName'], center: [], end: ['zoom', 'separator', { id: 'hello', render: () => <button className="dp-btn test-item">Hi</button> }] }
        : params.get('toolbar') === '1'
    }
    rememberPosition={params.get('remember') === '1'}
    // Worker checks: off, or ones that fail to load (the viewer must fall back).
    workers={params.get('workers') !== '0'}
    createParseWorker={params.get('workers') === 'broken' ? brokenWorker : undefined}
    createHighlightWorker={params.get('workers') === 'broken' ? brokenWorker : undefined}
    createMatchWorker={params.get('matchworker') === 'blob' ? blobMatchWorker : undefined}
    // Headless API checks: a replaced toolbar slot, and intercepted links.
    {...(params.get('slot') === 'toolbar' ? { slots: { toolbar: (v: DocViewerController) => <div className="test-slot">{`${v.fileName ?? ''} · ${v.pageCount} · ${v.status}`}</div> } } : {})}
    onLinkClick={
      params.get('links') === 'intercept'
        ? (href: string, e: MouseEvent) => {
            e.preventDefault();
            (window as unknown as { __link?: string }).__link = href;
          }
        : undefined
    }
    messages={params.get('lang')?.startsWith('pseudo') ? pseudoMessages({ rtl: params.get('lang') === 'pseudo-rtl' }) : undefined}
    dir={params.get('lang') === 'pseudo-rtl' ? 'rtl' : undefined}
    locale={params.get('locale') ?? undefined}
    pdf={{ assetsUrl: `${import.meta.env.BASE_URL}pdfjs/`, rangeRequests: params.get('ranges') !== '0' }}
    html={params.get('scripts') === '1' ? HTML_SCRIPTS : undefined}
    style={{ height: '100%', borderRadius: 0, border: 0 }}
    {...editParams}
    onLoad={({ detection }) => Object.assign(window.__dp, { status: 'loaded', kind: detection.kind, loadedAt: performance.now() })}
    onError={(e) => Object.assign(window.__dp, { status: 'error', error: e.message })}
  />,
);
