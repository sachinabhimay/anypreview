import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { decodeText } from '@anypreview/core/internal/text/decode';
import type { RendererProps } from '../types';
import { ensureLanguage, getHighlighter, highlightToHtml } from './highlighter';
import { highlightBlocks } from './highlight';
import { useI18n } from '../messages';
import { useBlockHeights, useNearBlocks } from '../virtual';
import { warn } from '../util';
import { lineLocation, xmlPath } from '../citations/locate';

/** Files up to this size are highlighted in one go on the main thread; larger ones block by block in a worker. */
const WHOLE_LIMIT = 64 * 1024;
/** Above this many lines the view is windowed: blocks of lines mount only near the view. */
const VIRTUAL_MIN_LINES = 3000;
const BLOCK_LINES = 500;
/** 13px × line-height 1.6 (see .dp-code pre.shiki). */
const LINE_PX = 20.8;

export default function CodeRenderer({ data, detection, options, onInfo }: RendererProps) {
  const text = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const lang = detection.kind === 'xml' ? 'xml' : detection.kind === 'code' ? detection.language : undefined;
  const [wrap, setWrap] = useState(detection.kind === 'text');
  const { m } = useI18n();
  const inBlocks = !!lang && text.length > WHOLE_LIMIT;

  // Small files: highlighted whole, on the main thread.
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    setHtml(undefined);
    if (!lang || inBlocks) return;
    let cancelled = false;
    (async () => {
      const hl = await getHighlighter();
      const id = await ensureLanguage(hl, lang);
      if (!cancelled && id !== 'text') setHtml(highlightToHtml(hl, text, id));
    })().catch((err: unknown) => warn('highlighting failed', err));
    return () => {
      cancelled = true;
    };
  }, [text, lang, inBlocks]);

  // Large files: highlighted block by block (in a worker); blocks are drawn plain until theirs arrives.
  const [blockHtml, setBlockHtml] = useState<{ text: string; html: Array<string | undefined> }>();
  useEffect(() => {
    setBlockHtml(undefined);
    if (!lang || !inBlocks) return;
    // Blocks arrive quickly; they are shown together once per frame.
    const pending: Array<[number, string]> = [];
    let frame = 0;
    const flush = () => {
      frame = 0;
      const batch = pending.splice(0);
      setBlockHtml((cur) => {
        const next = cur?.text === text ? [...cur.html] : [];
        for (const [b, h] of batch) next[b] = h;
        return { text, html: next };
      });
    };
    const stop = highlightBlocks(text, lang, BLOCK_LINES, options, (b, h) => {
      pending.push([b, h]);
      frame ||= requestAnimationFrame(flush);
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, lang, inBlocks]);
  const highlighted = blockHtml?.text === text ? blockHtml.html : undefined;

  const lines = useMemo(() => text.split('\n'), [text]);
  const lineCount = lines.length;
  const virtual = !html && lineCount > VIRTUAL_MIN_LINES;
  const blockCount = virtual || inBlocks ? Math.ceil(lineCount / BLOCK_LINES) : 0;
  const bodyRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(bodyRef, virtual ? blockCount : 0);
  const linesIn = useCallback((b: number) => Math.min(BLOCK_LINES, lineCount - b * BLOCK_LINES), [lineCount]);
  const { height, measure } = useBlockHeights(useCallback((b: number) => linesIn(b) * LINE_PX, [linesIn]));

  // Citations say which lines they are on, and in XML which element (C6).
  const xml = detection.kind === 'xml';
  useEffect(() => {
    onInfo?.({
      citationLocate: (start, end, t) => {
        const lines = lineLocation(t, start, end);
        const path = xml ? xmlPath(t, start) : undefined;
        return path ? { ...lines, path } : lines;
      },
    });
    return () => onInfo?.({ citationLocate: undefined });
  }, [xml, onInfo]);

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

  // Each line is an inline-block; the newline goes between lines (as in Shiki's markup), so
  // unwrapped lines stack instead of running side by side.
  const plainLines = (from: number, to: number) =>
    lines.slice(from, to).map((line, i) => (
      <Fragment key={i}>
        <span className="line">{line}</span>
        {'\n'}
      </Fragment>
    ));

  return (
    <div className="dp-code" data-wrap={wrap || undefined}>
      <div className="dp-subbar">
        <span>{m.codeInfo(lang, lineCount, detection.encoding ?? 'utf-8')}</span>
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
              {blockCount
                ? Array.from({ length: blockCount }, (_, b) => {
                    if (virtual && !near.has(b)) return <span key={b} data-block={b} className="dp-code__block" style={{ height: height(b) }} aria-hidden />;
                    // Line numbers continue from the block's first line.
                    const props = { 'data-block': b, ref: virtual ? measure(b) : undefined, className: 'dp-code__block', style: { counterReset: `dp-line ${b * BLOCK_LINES}` } };
                    const h = highlighted?.[b];
                    // The block element stays the same when its highlighting arrives (replacing it
                    // makes WebKit jump the scroll position); only its content changes.
                    return (
                      <span key={b} {...props}>
                        {h ? (
                          // The block's HTML comes from highlightLines, which escapes the source text.
                          <span key="h" dangerouslySetInnerHTML={{ __html: h }} />
                        ) : (
                          <Fragment key="p">{plainLines(b * BLOCK_LINES, b * BLOCK_LINES + linesIn(b))}</Fragment>
                        )}
                      </span>
                    );
                  })
                : plainLines(0, lineCount)}
            </code>
          </pre>
        </div>
      )}
    </div>
  );
}
