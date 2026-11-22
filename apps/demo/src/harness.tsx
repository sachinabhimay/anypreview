// Bare viewer used by the visual regression tests: renders one file full-window and reports status.
//   /harness.html?file=/corpus/poi/sample.docx&theme=light&toolbar=0[&password=...][&remember=1][&lang=pseudo|pseudo-rtl][&locale=ar]
import { createRoot } from 'react-dom/client';
import '@doc-preview/react/styles.css';
import '@doc-preview/react/office-fonts';
import { DocViewer, pseudoMessages, type ThemeMode } from '@doc-preview/react';

declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
  }
}

const params = new URLSearchParams(location.search);
const file = params.get('file') ?? '';
const theme = (params.get('theme') ?? 'light') as ThemeMode;
window.__dp = { status: 'loading' };

createRoot(document.getElementById('root')!).render(
  <DocViewer
    source={file}
    theme={theme}
    password={params.get('password') ?? undefined}
    toolbar={params.get('toolbar') === '1'}
    rememberPosition={params.get('remember') === '1'}
    messages={params.get('lang')?.startsWith('pseudo') ? pseudoMessages({ rtl: params.get('lang') === 'pseudo-rtl' }) : undefined}
    dir={params.get('lang') === 'pseudo-rtl' ? 'rtl' : undefined}
    locale={params.get('locale') ?? undefined}
    pdf={{ assetsUrl: `${import.meta.env.BASE_URL}pdfjs/` }}
    style={{ height: '100%', borderRadius: 0, border: 0 }}
    onLoad={({ detection }) => Object.assign(window.__dp, { status: 'loaded', kind: detection.kind, loadedAt: performance.now() })}
    onError={(e) => Object.assign(window.__dp, { status: 'error', error: e.message })}
  />,
);
