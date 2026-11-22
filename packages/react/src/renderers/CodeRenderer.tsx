import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { decodeText } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';
import { useI18n } from '../messages';
import { useBlockHeights, useNearBlocks } from '../virtual';

/** Highlighting very large files blocks the main thread; phase 2 moves this to a virtualized editor. */
const HIGHLIGHT_LIMIT = 300 * 1024;

/** Above this many lines the plain view is windowed: blocks of lines mount only near the view. */
const VIRTUAL_MIN_LINES = 3000;
const BLOCK_LINES = 500;
/** 13px × line-height 1.6 (see .dp-code pre.shiki). */
const LINE_PX = 20.8;

export default function CodeRenderer({ data, detection, onInfo }: RendererProps) {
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

  const lines = useMemo(() => text.split('\n'), [text]);
  const lineCount = lines.length;
  const virtual = !html && lineCount > VIRTUAL_MIN_LINES;
  const blockCount = virtual ? Math.ceil(lineCount / BLOCK_LINES) : 0;
  const bodyRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(bodyRef, blockCount);
  const linesIn = useCallback((b: number) => Math.min(BLOCK_LINES, lineCount - b * BLOCK_LINES), [lineCount]);
  const { height, measure } = useBlockHeights(useCallback((b: number) => linesIn(b) * LINE_PX, [linesIn]));

  // Windowed: search reads the text of every block; printing prints all of it.
  useEffect(() => {
    if (!virtual) {
      onInfo?.({ searchIndex: undefined, print: undefined });
      return;
    }
    const element = (b: number) => bodyRef.current?.querySelector(`[data-block="${b}"]`) ?? null;
    onInfo?.({
      searchIndex: {
        units: blockCount,
        text: (b) => lines.slice(b * BLOCK_LINES, b * BLOCK_LINES + BLOCK_LINES).map((l) => `${l}\n`).join(''),
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
      print: () => {
        const pre = document.createElement('pre');
        pre.style.cssText = 'margin:0;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere';
        pre.textContent = text;
        return { flow: pre };
      },
    });
  }, [virtual, blockCount, lines, text, onInfo]);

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
        <div ref={bodyRef} className="dp-code__body">
          <pre className="shiki">
            <code>
              {virtual
                ? Array.from({ length: blockCount }, (_, b) =>
                    near.has(b) ? (
                      // Line numbers continue from the block's first line.
                      <span key={b} data-block={b} ref={measure(b)} className="dp-code__block" style={{ counterReset: `dp-line ${b * BLOCK_LINES}` }}>
                        {lines.slice(b * BLOCK_LINES, b * BLOCK_LINES + linesIn(b)).map((line, i) => (
                          <span className="line" key={i}>
                            {line}
                            {'\n'}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span key={b} data-block={b} className="dp-code__block" style={{ height: height(b) }} aria-hidden />
                    ),
                  )
                : lines.map((line, i) => (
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
