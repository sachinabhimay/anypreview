import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { MimeBundle, Notebook, NotebookCell, NotebookOutput } from '@anypreview/core';
import { parseAnsi, parseNotebook } from '@anypreview/core/internal/notebook/parse';
import { decodeText } from '@anypreview/core/internal/text/decode';
import type { RendererProps } from '../types';
import { domOutline } from '../outline';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';
import { md, purifier, sanitizeFragment } from './markdown';
import { useI18n } from '../messages';
import { toError } from '../util';

/** Richest representation first, as Jupyter picks it. */
const MIME_ORDER = ['text/html', 'image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/markdown', 'text/latex', 'application/json', 'text/plain'];

type Highlight = (code: string) => string | undefined;

/** Markdown cell attachments ("attachment:name.png") become data: URLs. */
function withAttachments(source: string, attachments: Record<string, MimeBundle> | undefined): string {
  if (!attachments) return source;
  return source.replace(/attachment:([^)\s"']+)/g, (m, name: string) => {
    const bundle = attachments[decodeURIComponent(name)];
    const mime = bundle && Object.keys(bundle).find((k) => k.startsWith('image/'));
    return mime ? `data:${mime};base64,${bundle[mime]!.replace(/\s+/g, '')}` : m;
  });
}

function Ansi({ text, className }: { text: string; className?: string }) {
  return (
    <pre className={className}>
      {parseAnsi(text).map((s, i) =>
        s.color || s.bold ? (
          <span key={i} className={s.color ? `dp-ansi-${s.color}` : undefined} style={s.bold ? { fontWeight: 600 } : undefined}>
            {s.text}
          </span>
        ) : (
          s.text
        ),
      )}
    </pre>
  );
}

function DataOutput({ data }: { data: MimeBundle }) {
  const mime = MIME_ORDER.find((m) => data[m] !== undefined) ?? Object.keys(data)[0];
  if (!mime) return null;
  const value = data[mime]!;
  if (mime === 'text/html') return <div className="dp-nb__html" dangerouslySetInnerHTML={{ __html: sanitizeFragment(value) }} />;
  if (mime === 'image/svg+xml') return <img className="dp-nb__img" alt="" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(value)}`} />;
  if (mime.startsWith('image/')) return <img className="dp-nb__img" alt="" src={`data:${mime};base64,${value.replace(/\s+/g, '')}`} />;
  if (mime === 'text/markdown') return <div className="dp-markdown dp-nb__md" dangerouslySetInnerHTML={{ __html: purifier.sanitize(md.render(value)) }} />;
  return <Ansi text={value} className="dp-nb__text" />;
}

function Output({ output }: { output: NotebookOutput }) {
  switch (output.type) {
    case 'stream':
      return <Ansi text={output.text} className={`dp-nb__text dp-nb__stream${output.name === 'stderr' ? ' dp-nb__stream--err' : ''}`} />;
    case 'error':
      return <Ansi text={output.traceback.length ? output.traceback.join('\n') : `${output.ename}: ${output.evalue}`} className="dp-nb__text dp-nb__error" />;
    case 'data':
      return <DataOutput data={output.data} />;
  }
}

function Cell({ cell, n, highlight }: { cell: NotebookCell; n: number; highlight: Highlight }) {
  // Citations say which cell they are in, and whether in its output (C6).
  const part = `cell:${n}`;
  if (cell.type === 'markdown') {
    return <div className="dp-nb__cell dp-nb__cell--md dp-markdown" data-citation-part={part} dangerouslySetInnerHTML={{ __html: purifier.sanitize(md.render(withAttachments(cell.source, cell.attachments))) }} />;
  }
  if (cell.type === 'raw')
    return (
      <pre className="dp-nb__cell dp-nb__raw" data-citation-part={part}>
        {cell.source}
      </pre>
    );
  const html = cell.source ? highlight(cell.source) : undefined;
  const prompt = (label: string) => (
    <div className="dp-nb__prompt" aria-hidden data-search-skip>
      {label}[{cell.executionCount ?? ' '}]:
    </div>
  );
  return (
    <div className="dp-nb__cell dp-nb__cell--code" data-citation-part={part}>
      <div className="dp-nb__row">
        {prompt('In ')}
        {html ? <div className="dp-nb__input" dangerouslySetInnerHTML={{ __html: html }} /> : <pre className="dp-nb__input">{cell.source}</pre>}
      </div>
      {cell.outputs.map((o, i) => (
        <div key={i} className="dp-nb__row dp-nb__row--out" data-citation-part={`output:${n}`}>
          {o.type === 'data' && o.executionCount !== undefined ? prompt('Out') : <div className="dp-nb__prompt" aria-hidden />}
          <div className="dp-nb__output">
            <Output output={o} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function NotebookRenderer({ data, detection, onInfo }: RendererProps) {
  const parsed = useMemo((): { nb: Notebook } | { error: Error } => {
    try {
      return { nb: parseNotebook(decodeText(data, detection.encoding).text) };
    } catch (err) {
      return { error: toError(err) };
    }
  }, [data, detection.encoding]);

  // Code cells are highlighted once the grammar for the notebook's language loads.
  const [highlight, setHighlight] = useState<{ fn: Highlight }>({ fn: () => undefined });
  const { m } = useI18n();
  const language = 'nb' in parsed ? parsed.nb.language : undefined;
  useEffect(() => {
    if (!language) return;
    let alive = true;
    void (async () => {
      const hl = await getHighlighter();
      const lang = await ensureLanguage(hl, language);
      if (alive && lang !== 'text') setHighlight({ fn: (code) => highlightToHtml(hl, code, lang) });
    })().catch(() => {});
    return () => {
      alive = false;
    };
  }, [language]);

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const heads = [...root.querySelectorAll<HTMLElement>('.dp-nb__cell--md :is(h1, h2, h3, h4, h5, h6)')];
    onInfo?.({ outline: domOutline(heads, (el) => Number(el.tagName[1])) });
  }, [parsed, onInfo]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('notebook')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  const { nb } = parsed;
  const cells: ReactNode[] = nb.cells.map((c, i) => <Cell key={i} cell={c} n={i + 1} highlight={highlight.fn} />);
  return (
    <div ref={rootRef} className="dp-nb">
      <div className="dp-subbar">
        <span>
          {m.notebookInfo(nb.language, nb.cells.length)}
        </span>
        <span>{m.savedOutputs}</span>
      </div>
      <div className="dp-nb__cells">{cells}</div>
    </div>
  );
}
