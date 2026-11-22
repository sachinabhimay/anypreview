import { useEffect, useMemo, useState } from 'react';
import { decodeText } from '@openpreview/core';
import type { HtmlOptions, RendererProps } from '../types';
import { onTabListKeyDown } from '../a11y';
import { useI18n } from '../messages';

/**
 * Build the iframe document. Safety comes from three layers:
 * 1. `sandbox` without `allow-same-origin`, so the page gets an opaque origin and can't touch ours.
 * 2. No `allow-scripts` unless the host opts in.
 * 3. A CSP meta tag that blocks network loads unless the host opts in.
 */
function buildSrcDoc(html: string, opts: HtmlOptions, zoom: number): string {
  const csp = opts.allowExternalResources
    ? "default-src * data: blob: 'unsafe-inline'"
    : "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline' data:; font-src data:; media-src data: blob:";
  const scriptSrc = opts.allowScripts ? "; script-src 'unsafe-inline' data: blob:" : '';
  const head =
    `<meta http-equiv="Content-Security-Policy" content="${csp}${scriptSrc}">` +
    '<base target="_blank">' +
    (zoom !== 1 ? `<style>html{zoom:${zoom}}</style>` : '');
  // The CSP must come before any content it governs, so insert right after <head> (or create one).
  if (/<head[\s>]/i.test(html)) return html.replace(/<head(\s[^>]*)?>/i, (m) => m + head);
  if (/<html[\s>]/i.test(html)) return html.replace(/<html(\s[^>]*)?>/i, (m) => `${m}<head>${head}</head>`);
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

  const sandbox = ['allow-popups', 'allow-popups-to-escape-sandbox', opts.allowScripts && 'allow-scripts']
    .filter(Boolean)
    .join(' ');

  return (
    <div className="dp-html">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist" onKeyDown={onTabListKeyDown} aria-label={m.view}>
          {(['rendered', 'source'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} tabIndex={view === v ? 0 : -1} className="dp-segmented__item" onClick={() => setView(v)}>
              {v === 'rendered' ? m.preview : m.source}
            </button>
          ))}
        </div>
        <span>
          {m.htmlStatus(!!opts.allowScripts, !!opts.allowExternalResources)}
        </span>
      </div>
      {view === 'rendered' ? (
        <iframe className="dp-html__frame" title={m.htmlPreview} sandbox={sandbox} srcDoc={srcDoc} referrerPolicy="no-referrer" />
      ) : (
        <pre className="dp-markdown-source">{text}</pre>
      )}
    </div>
  );
}
