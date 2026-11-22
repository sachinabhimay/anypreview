import { useEffect, useMemo, useState } from 'react';
import { decodeText } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';
import { useI18n } from '../messages';

/** Highlighting very large files blocks the main thread; phase 2 moves this to a virtualized editor. */
const HIGHLIGHT_LIMIT = 300 * 1024;

export default function CodeRenderer({ data, detection }: RendererProps) {
  const text = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const lang = detection.kind === 'xml' ? 'xml' : detection.kind === 'code' ? detection.language : undefined;
  const [html, setHtml] = useState<string>();
  const [wrap, setWrap] = useState(detection.kind === 'text');
  const { m } = useI18n();

  useEffect(() => {
    setHtml(undefined);
    if (!lang || text.length > HIGHLIGHT_LIMIT) return;
    let cancelled = false;
    (async () => {
      const hl = await getHighlighter();
      const id = await ensureLanguage(hl, lang);
      if (!cancelled && id !== 'text') setHtml(highlightToHtml(hl, text, id));
    })().catch((err: unknown) => console.warn('[doc-preview] highlighting failed', err));
    return () => {
      cancelled = true;
    };
  }, [text, lang]);

  const lineCount = useMemo(() => text.split('\n').length, [text]);

  return (
    <div className="dp-code" data-wrap={wrap || undefined}>
      <div className="dp-subbar">
        <span>
          {m.codeInfo(lang, lineCount, detection.encoding ?? 'utf-8')}
          {text.length > HIGHLIGHT_LIMIT && ` · ${m.highlightingOff}`}
        </span>
        <label className="dp-check">
          <input type="checkbox" checked={wrap} onChange={(e) => setWrap(e.target.checked)} /> {m.wrapLines}
        </label>
      </div>
      {html ? (
        // Shiki escapes the source text; its output contains only spans with inline colour variables.
        <div className="dp-code__body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="dp-code__body">
          <pre className="shiki">
            <code>
              {text.split('\n').map((line, i) => (
                <span className="line" key={i}>
                  {line}
                  {'\n'}
                </span>
              ))}
            </code>
          </pre>
        </div>
      )}
    </div>
  );
}
