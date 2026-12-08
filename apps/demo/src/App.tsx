import { useCallback, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { CustomViewer } from './CustomViewer';
import { DocViewer, formatBytes, type Citation, type CitationResult, type DetectionResult, type DocKind, type DocSource, type DocViewerHandle, type ThemeMode, pseudoMessages } from '@anypreview/react';
import { SAMPLE_GROUPS } from './samples';
import { CitationsPanel, SAMPLE_ANSWERS } from './CitationsPanel';

const SAMPLE_BASE = `${import.meta.env.BASE_URL}samples/`;
const PDF_ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

const OVERRIDES: Array<DocKind | ''> = ['', 'pdf', 'image', 'svg', 'csv', 'tsv', 'json', 'markdown', 'html', 'xml', 'code', 'text'];

interface Current {
  id: string;
  source: DocSource;
  label: string;
}

interface LoadInfo {
  detection: DetectionResult;
  byteLength: number;
  fileName?: string;
}

const initial: Current = { id: 'sample:report.pdf', source: `${SAMPLE_BASE}report.pdf`, label: 'report.pdf' };

export function App() {
  const [current, setCurrent] = useState<Current>(initial);
  const [theme, setTheme] = useState<ThemeMode>('auto');
  const [info, setInfo] = useState<LoadInfo>();
  const [error, setError] = useState<string>();
  const [allowScripts, setAllowScripts] = useState(false);
  const [allowNetwork, setAllowNetwork] = useState(false);
  const [remember, setRemember] = useState(true);
  const [ui, setUi] = useState<'stock' | 'custom'>('stock');
  const [language, setLanguage] = useState<'en' | 'pseudo' | 'pseudo-rtl'>('en');
  const messages = useMemo(() => (language === 'en' ? undefined : pseudoMessages({ rtl: language === 'pseudo-rtl' })), [language]);
  const [override, setOverride] = useState<DocKind | ''>('');
  const [url, setUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Citations: the sample answer's, plus quotes added in the panel.
  const viewerRef = useRef<DocViewerHandle>(null);
  const answer = SAMPLE_ANSWERS[current.label];
  const [citations, setCitations] = useState<Citation[]>(answer?.citations ?? []);
  const [cited, setCited] = useState<{ results: CitationResult[]; active?: string }>({ results: [] });

  const open = useCallback((next: Current) => {
    setInfo(undefined);
    setError(undefined);
    setCurrent(next);
    setCitations(SAMPLE_ANSWERS[next.label]?.citations ?? []);
    setCited({ results: [] });
  }, []);
  const syncCitations = useCallback(() => setCited(viewerRef.current?.getState().citations ?? { results: [] }), []);

  const openFile = (file: File) => open({ id: `file:${file.name}:${file.size}:${file.lastModified}`, source: file, label: file.name });

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) openFile(file);
  };

  const onUrl = (e: FormEvent) => {
    e.preventDefault();
    const value = url.trim();
    if (value) open({ id: `url:${value}`, source: value, label: value });
  };

  const html = useMemo(() => ({ allowScripts, allowExternalResources: allowNetwork }), [allowScripts, allowNetwork]);
  const pdf = useMemo(() => ({ assetsUrl: PDF_ASSETS }), []);

  return (
    <div
      className="demo"
      data-theme={theme}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <header className="demo__header">
        <div className="demo__brand">
          <span className="demo__logo" aria-hidden>
            ▤
          </span>
          <div>
            <h1>AnyPreview</h1>
            <p>Open-source document viewer for React — everything renders in your browser.</p>
          </div>
        </div>
        <div className="demo__seg" role="radiogroup" aria-label="Theme">
          {(['auto', 'light', 'dark'] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => setTheme(t)}>
              {t[0]!.toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </header>

      <div className="demo__layout">
        <aside className="demo__sidebar">
          <section className="demo__card">
            <h2>Open your own file</h2>
            <button type="button" className="demo__drop" onClick={() => fileInput.current?.click()}>
              <strong>Choose a file</strong>
              <span>or drop it anywhere on the page</span>
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) openFile(f);
                e.target.value = '';
              }}
            />
            <form className="demo__url" onSubmit={onUrl}>
              <input type="url" placeholder="https://… (CORS must allow it)" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Document URL" />
              <button type="submit">Open</button>
            </form>
            <p className="demo__fineprint">Files never leave your device.</p>
          </section>

          <section className="demo__card">
            <h2>Samples</h2>
            {SAMPLE_GROUPS.map((group) => (
              <div key={group.title} className="demo__group">
                <h3>
                  {group.title}
                  {group.status === 'next' && <span className="demo__pill">detection only · renderer next</span>}
                </h3>
                <ul>
                  {group.samples.map((s) => {
                    const id = `sample:${s.file}`;
                    return (
                      <li key={s.file}>
                        <button
                          type="button"
                          aria-current={current.id === id || undefined}
                          onClick={() => open({ id, source: `${SAMPLE_BASE}${s.file}`, label: s.file })}
                        >
                          <span>{s.label}</span>
                          {s.hint && <small>{s.hint}</small>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </section>
        </aside>

        <main className="demo__main">
          {ui === 'custom' ? (
            <CustomViewer
              key={current.id}
              source={current.source}
              type={override || undefined}
              theme={theme}
              html={html}
              pdf={pdf}
              rememberPosition={remember}
              messages={messages}
              dir={language === 'pseudo-rtl' ? 'rtl' : undefined}
              onLoad={setInfo}
              onError={(e) => setError(e.message)}
            />
          ) : (
            <DocViewer
              ref={viewerRef}
              key={current.id}
              citations={citations}
              onCitationsResolved={(results) => setCited((c) => ({ ...c, results }))}
              onCitationClick={(c) => setCited((s) => ({ ...s, active: c.id }))}
              source={current.source}
              type={override || undefined}
              theme={theme}
              html={html}
              pdf={pdf}
              rememberPosition={remember}
              messages={messages}
              dir={language === 'pseudo-rtl' ? 'rtl' : undefined}
              onLoad={setInfo}
              onError={(e) => setError(e.message)}
              className="demo__viewer"
            />
          )}
        </main>

        <aside className="demo__inspector">
          {ui === 'stock' && (
            <CitationsPanel
              answer={answer}
              citations={citations}
              results={cited.results}
              active={cited.active}
              onGoTo={(id) => {
                viewerRef.current?.citations.goTo(id);
                setCited((c) => ({ ...c, active: id }));
              }}
              onStep={(dir) => {
                viewerRef.current?.citations[dir]();
                // The handle's state is read after the viewer re-renders.
                requestAnimationFrame(syncCitations);
              }}
              onAdd={(c) => setCitations((list) => [...list, c])}
            />
          )}
          <section className="demo__card">
            <h2>Detection</h2>
            {info ? (
              <dl className="demo__facts">
                <dt>File</dt>
                <dd title={info.fileName}>{info.fileName ?? current.label}</dd>
                <dt>Kind</dt>
                <dd>
                  <code>{info.detection.kind}</code>
                </dd>
                <dt>Format</dt>
                <dd>
                  <code>.{info.detection.ext}</code>
                </dd>
                <dt>MIME</dt>
                <dd className="demo__break">{info.detection.mime}</dd>
                <dt>Signal</dt>
                <dd>
                  {info.detection.source} · {info.detection.confidence}
                </dd>
                {info.detection.language && (
                  <>
                    <dt>Language</dt>
                    <dd>{info.detection.language}</dd>
                  </>
                )}
                {info.detection.encoding && (
                  <>
                    <dt>Encoding</dt>
                    <dd>{info.detection.encoding}</dd>
                  </>
                )}
                {info.detection.encrypted && (
                  <>
                    <dt>Encrypted</dt>
                    <dd>yes</dd>
                  </>
                )}
                {info.detection.macroEnabled && (
                  <>
                    <dt>Macros</dt>
                    <dd>macro-enabled variant</dd>
                  </>
                )}
                <dt>Size</dt>
                <dd>{formatBytes(info.byteLength)}</dd>
                {info.detection.notes?.length ? (
                  <>
                    <dt>Notes</dt>
                    <dd>{info.detection.notes.join('; ')}</dd>
                  </>
                ) : null}
              </dl>
            ) : error ? (
              <p className="demo__error">{error}</p>
            ) : (
              <p className="demo__muted">Loading…</p>
            )}
          </section>

          <section className="demo__card">
            <h2>Options</h2>
            <label className="demo__field">
              <span>Force type</span>
              <select value={override} onChange={(e) => setOverride(e.target.value as DocKind | '')}>
                {OVERRIDES.map((k) => (
                  <option key={k} value={k}>
                    {k || 'Auto-detect'}
                  </option>
                ))}
              </select>
            </label>
            <label className="demo__toggle">
              <input type="checkbox" checked={allowScripts} onChange={(e) => setAllowScripts(e.target.checked)} />
              <span>HTML: allow scripts</span>
            </label>
            <label className="demo__toggle">
              <input type="checkbox" checked={allowNetwork} onChange={(e) => setAllowNetwork(e.target.checked)} />
              <span>HTML: allow network</span>
            </label>
            <label className="demo__toggle">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>Remember reading position</span>
            </label>
            <label className="demo__field">
              <span>Viewer UI</span>
              <select value={ui} onChange={(e) => setUi(e.target.value as typeof ui)}>
                <option value="stock">Built-in</option>
                <option value="custom">Custom (headless hooks)</option>
              </select>
            </label>
            <label className="demo__field">
              <span>Viewer language</span>
              <select value={language} onChange={(e) => setLanguage(e.target.value as typeof language)}>
                <option value="en">English</option>
                <option value="pseudo">Pseudo (accented, longer)</option>
                <option value="pseudo-rtl">Pseudo right-to-left</option>
              </select>
            </label>
          </section>
        </aside>
      </div>

      {dragging && (
        <div className="demo__dropzone" aria-hidden>
          Drop to preview
        </div>
      )}
    </div>
  );
}
