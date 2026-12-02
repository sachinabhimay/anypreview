// Bare viewer used by the visual regression tests: renders one file full-window and reports status.
//   /harness.html?file=/corpus/poi/sample.docx&theme=light&toolbar=0[&password=...][&remember=1][&lang=pseudo|pseudo-rtl][&locale=ar]
//   [&ui=custom][&slot=toolbar][&toolbar=custom][&links=intercept][&workers=0|broken]
import { createRoot } from 'react-dom/client';
import '@anypreview/react/styles.css';
import '@anypreview/react/office-fonts';
import { DocViewer, pseudoMessages, type DocViewerController, type ThemeMode } from '@anypreview/react';
import { CustomViewer } from './CustomViewer';

/** A worker that fails to load, to check the viewer's fallbacks. */
const brokenWorker = () => new Worker(URL.createObjectURL(new Blob(['throw new Error("worker failed to load")'], { type: 'text/javascript' })));

declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
  }
}

const params = new URLSearchParams(location.search);
const file = params.get('file') ?? '';
const theme = (params.get('theme') ?? 'light') as ThemeMode;
window.__dp = { status: 'loading' };

const Viewer = params.get('ui') === 'custom' ? CustomViewer : DocViewer;

createRoot(document.getElementById('root')!).render(
  <Viewer
    source={file}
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
    // Headless API checks: a replaced toolbar slot, and intercepted links.
    {...(params.get('slot') === 'toolbar'
      ? { slots: { toolbar: (v: DocViewerController) => <div className="test-slot">{`${v.fileName ?? ''} · ${v.pageCount} · ${v.status}`}</div> } }
      : {})}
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
    style={{ height: '100%', borderRadius: 0, border: 0 }}
    onLoad={({ detection }) => Object.assign(window.__dp, { status: 'loaded', kind: detection.kind, loadedAt: performance.now() })}
    onError={(e) => Object.assign(window.__dp, { status: 'error', error: e.message })}
  />,
);
