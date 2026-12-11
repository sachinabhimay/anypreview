import { useEffect, useMemo, useRef, useState } from 'react';
import { decodeText } from '@anypreview/core/internal/text/decode';
import type { HtmlOptions, RendererProps } from '../types';
import { onTabKeyDown } from '../a11y';
import { useI18n } from '../messages';
import { FRAME_HIGHLIGHT_CSS, insertAfterStartTag, showsOwnDocument } from './frame-highlights';

/**
 * Build the iframe document. Safety comes from three layers:
 * 1. `sandbox` without `allow-scripts` unless the host opts in: nothing in the page runs (inline
 *    scripts, event handlers, `javascript:` URLs), whatever its origin.
 * 2. `allow-same-origin` only when scripts are off (C6, see the citations spec §6.1): the viewer
 *    reads the page's text for search and citations and highlights it, while the page itself can
 *    do nothing with the origin. With scripts on, the page gets an opaque origin, since a script
 *    in a same-origin frame could lift its own sandbox; search and text citations are then off.
 * 3. A CSP meta tag that blocks network loads (scripts included) unless the host opts in.
 */
function buildSrcDoc(html: string, opts: HtmlOptions, zoom: number): string {
  const csp = opts.allowExternalResources
    ? "default-src * data: blob: 'unsafe-inline'"
    : "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline' data:; font-src data:; media-src data: blob:";
  const scriptSrc = opts.allowScripts ? "; script-src 'unsafe-inline' data: blob:" : '';
  const head =
    `<meta http-equiv="Content-Security-Policy" content="${csp}${scriptSrc}">` +
    '<base target="_blank">' +
    // The viewer's highlight colours, for search and citations (the frame doesn't get its stylesheet).
    `<style>${zoom !== 1 ? `html{zoom:${zoom}}` : ''}${opts.allowScripts ? '' : FRAME_HIGHLIGHT_CSS}</style>`;
  // The CSP must come before any content it governs, so insert right after <head> (or create one).
  const out = insertAfterStartTag(html, 'head', (m) => m + head) ?? insertAfterStartTag(html, 'html', (m) => `${m}<head>${head}</head>`);
  if (out !== undefined) return out;
  return `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${html}</body></html>`;
}

export default function HtmlRenderer({ data, detection, zoom: zoomRequest, options, onInfo }: RendererProps) {
  const zoom = typeof zoomRequest === 'number' ? zoomRequest : 1;
  const opts = options.html ?? {};
  const text = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const [view, setView] = useState<'rendered' | 'source'>('rendered');
  const { m } = useI18n();
  const srcDoc = useMemo(() => buildSrcDoc(text, opts, zoom), [text, opts.allowScripts, opts.allowExternalResources, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prints the page itself at 100%, never with scripts (the print frame has no allow-scripts).
  useEffect(() => {
    onInfo?.({ print: () => ({ html: buildSrcDoc(text, { ...opts, allowScripts: false }, 1) }) });
  }, [text, opts.allowExternalResources, onInfo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never both allow-scripts and allow-same-origin (a script could then remove the sandbox).
  const sameOrigin = !opts.allowScripts;
  const sandbox = [sameOrigin ? 'allow-same-origin' : 'allow-scripts', 'allow-popups', 'allow-popups-to-escape-sandbox'].join(' ');
  // Search and citations read the frame while it shows the page itself; not after it navigates away.
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [readable, setReadable] = useState(true);
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || !sameOrigin) return;
    const onLoad = () => setReadable(showsOwnDocument(frame));
    frame.addEventListener('load', onLoad);
    return () => frame.removeEventListener('load', onLoad);
  }, [sameOrigin, srcDoc, view]);

  return (
    <div className="dp-html">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist" aria-label={m.view}>
          {(['rendered', 'source'] as const).map((v) => (
            <button key={v} type="button" role="tab" onKeyDown={onTabKeyDown} aria-selected={view === v} tabIndex={view === v ? 0 : -1} className="dp-segmented__item" onClick={() => setView(v)}>
              {v === 'rendered' ? m.preview : m.source}
            </button>
          ))}
        </div>
        <span>
          {m.htmlStatus(!!opts.allowScripts, !!opts.allowExternalResources)}
        </span>
      </div>
      {view === 'rendered' ? (
        <iframe
          ref={frameRef}
          key={sandbox}
          className="dp-html__frame"
          title={m.htmlPreview}
          sandbox={sandbox}
          srcDoc={srcDoc}
          referrerPolicy="no-referrer"
          data-search-frame={sameOrigin && readable ? '' : undefined}
        />
      ) : (
        <pre className="dp-markdown-source">{text}</pre>
      )}
    </div>
  );
}
