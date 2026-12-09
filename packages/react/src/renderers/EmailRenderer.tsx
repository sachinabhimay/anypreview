import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { escapeHtml, parseEmail, type EmailAttachment, type EmailMessage } from '@anypreview/core';
import type { RendererProps } from '../types';
import { DocViewer } from '../DocViewer';
import { purifier } from './markdown';
import { useI18n } from '../messages';
import { downloadBytes, toError } from '../util';

const toBase64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
};

/** Inline images referenced as cid:… become data: URLs (the body frame can't reach our blob: URLs). */
function resolveCids(html: string, attachments: EmailAttachment[]): string {
  const byCid = new Map(attachments.filter((a) => a.contentId).map((a) => [a.contentId!.toLowerCase(), a]));
  return html.replace(/cid:([^"'\s)>]+)/gi, (m, id: string) => {
    const a = byCid.get(decodeURIComponent(id).toLowerCase());
    return a ? `data:${a.mime};base64,${toBase64(a.data)}` : m;
  });
}

/** References that would load something from the network when the body is shown. */
// One character class between the parts, so long runs of spaces cannot make it backtrack.
const REMOTE = /(?:src|background)\s*=["'\s]*https?:|url\(["'\s]*https?:/i;

function buildSrcDoc(html: string, allowRemote: boolean): string {
  const clean = purifier.sanitize(html, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'base', 'meta', 'link'],
  });
  // Remote images stay blocked until the reader asks for them (they can track when mail is opened).
  const img = allowRemote ? 'data: https: http:' : 'data:';
  const head =
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data:">` +
    '<base target="_blank"><style>html,body{margin:0;background:#fff;color:#1f1f1f}body{padding:16px;font:14px/1.5 -apple-system,Segoe UI,Arial,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}' +
    // The viewer's search and citation highlights (C0B): the frame doesn't have the viewer's stylesheet.
    '::highlight(dp-search){background-color:rgba(255,200,0,.45);color:inherit}::highlight(dp-search-current){background-color:rgba(255,128,0,.75);color:inherit}' +
    '::highlight(dp-citation){background-color:rgba(56,132,255,.24);color:inherit}::highlight(dp-citation-active){background-color:rgba(56,132,255,.5);color:inherit}' +
    '@media (forced-colors:active){::highlight(dp-citation){background-color:Mark;color:MarkText}::highlight(dp-citation-active){background-color:Highlight;color:HighlightText}}</style>';
  return /<head[\s>]/i.test(clean) ? clean.replace(/<head(\s[^>]*)?>/i, (m) => m + head) : `<!doctype html><html><head>${head}</head><body>${clean}</body></html>`;
}


/**
 * The message as one printable page: subject and header fields, then the body (sanitised, with the
 * same image policy as on screen) or the plain text.
 */
function emailPrintHtml(subject: string, fields: Array<[string, string]>, attachments: string[], attachmentsLabel: string, html: string | undefined, text: string, allowRemote: boolean): string {
  const page = buildSrcDoc(html ?? `<pre style="white-space:pre-wrap;font:13px/1.5 ui-monospace,Menlo,monospace">${escapeHtml(text)}</pre>`, allowRemote);
  const doc = new DOMParser().parseFromString(page, 'text/html');
  const head = doc.createElement('header');
  head.setAttribute('style', 'margin:0 0 16px;padding-bottom:12px;border-bottom:1px solid #ccc;font:13px/1.5 -apple-system,Segoe UI,Arial,sans-serif;color:#1f1f1f');
  head.innerHTML =
    `<h1 style="font-size:18px;margin:0 0 8px">${escapeHtml(subject)}</h1>` +
    fields.map(([k, v]) => `<div><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</div>`).join('') +
    (attachments.length ? `<div><strong>${escapeHtml(attachmentsLabel)}:</strong> ${attachments.map(escapeHtml).join(', ')}</div>` : '');
  doc.body.prepend(head);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

function HtmlBody({ html, allowRemote }: { html: string; allowRemote: boolean }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);
  const { m } = useI18n();
  const srcDoc = useMemo(() => buildSrcDoc(html, allowRemote), [html, allowRemote]);
  // Scripts never run in the frame; same-origin access is only used to size it to its content.
  const fit = useCallback(() => {
    const doc = ref.current?.contentDocument;
    if (doc?.documentElement) setHeight(Math.max(120, doc.documentElement.scrollHeight));
  }, []);
  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let ro: ResizeObserver | undefined;
    const onLoad = () => {
      fit();
      const body = frame.contentDocument?.body;
      if (body) {
        ro?.disconnect();
        ro = new ResizeObserver(fit);
        ro.observe(body);
      }
    };
    frame.addEventListener('load', onLoad);
    // A srcdoc frame can finish loading before this effect runs (WebKit does on Linux); its load
    // event is then gone, so size it now.
    if (frame.contentDocument?.readyState === 'complete' && frame.contentDocument.body) onLoad();
    return () => {
      frame.removeEventListener('load', onLoad);
      ro?.disconnect();
    };
  }, [fit]);
  // data-search-frame: search and citations read and highlight the body's text (C0B).
  return <iframe ref={ref} className="dp-email__frame" title={m.messageBody} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcDoc={srcDoc} style={{ height }} referrerPolicy="no-referrer" data-search-frame="" />;
}

function when(iso: string | undefined, locale: string | undefined) {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' });
}

export default function EmailRenderer({ data, theme, options, onInfo }: RendererProps) {
  const parsed = useMemo((): { msg: EmailMessage } | { error: Error } => {
    try {
      return { msg: parseEmail(data) };
    } catch (err) {
      return { error: toError(err) };
    }
  }, [data]);
  const [allowRemote, setAllowRemote] = useState(false);
  const [preview, setPreview] = useState<EmailAttachment>();
  const { m, bytes, locale } = useI18n();
  const html = useMemo(() => ('msg' in parsed && parsed.msg.html ? resolveCids(parsed.msg.html, parsed.msg.attachments) : undefined), [parsed]);
  // Prints as one page: header fields, then the body under the same image policy as on screen.
  useEffect(() => {
    if (!('msg' in parsed)) return;
    const msg = parsed.msg;
    onInfo?.({
      print: () => {
        const lower = msg.html?.toLowerCase() ?? '';
        const files = msg.attachments.filter((a) => !(a.inline && a.contentId && lower.includes(`cid:${a.contentId.toLowerCase()}`))).map((a) => a.name);
        const fields = (
          [
            [m.from, msg.from],
            [m.to, msg.to],
            [m.cc, msg.cc],
            [m.date, when(msg.date, locale)],
          ] as Array<[string, string | undefined]>
        ).filter((f): f is [string, string] => !!f[1]);
        return { html: emailPrintHtml(msg.subject || m.noSubject, fields, files, m.attachments, html, msg.text ?? '', allowRemote) };
      },
    });
  }, [parsed, html, allowRemote, m, locale, onInfo]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('message')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  const { msg } = parsed;
  // Inline images the body actually shows aren't listed again as attachments.
  const body = msg.html?.toLowerCase() ?? '';
  const files = msg.attachments.filter((a) => !(a.inline && a.contentId && body.includes(`cid:${a.contentId.toLowerCase()}`)));
  const hasRemote = !!html && REMOTE.test(html);
  const download = (a: EmailAttachment) => downloadBytes(a.data, a.name, a.mime);
  const rows: Array<[string, string | undefined]> = [
    [m.from, msg.from],
    [m.to, msg.to],
    [m.cc, msg.cc],
    [m.bcc, msg.bcc],
    [m.replyTo, msg.replyTo],
    [m.date, when(msg.date, locale)],
  ];

  return (
    <article className="dp-email">
      <header className="dp-email__head">
        <h1 className="dp-email__subject" data-citation-part="subject">{msg.subject || m.noSubject}</h1>
        <dl className="dp-email__fields">
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="dp-email__field">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        {files.length > 0 && (
          <ul className="dp-email__attachments" aria-label={m.attachments}>
            {files.map((a, i) => (
              <li key={i}>
                <button type="button" className="dp-email__chip" aria-pressed={preview === a} onClick={() => setPreview(preview === a ? undefined : a)} title={m.previewAttachment(a.name)}>
                  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
                    <path d="M10.5 4.5 5.2 9.8a1.5 1.5 0 0 0 2.1 2.1l5.6-5.6a3 3 0 0 0-4.2-4.2L3 7.8a4.5 4.5 0 0 0 6.4 6.4l4.1-4.1" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                  </svg>
                  <span className="dp-email__chip-name">{a.name}</span>
                  <span className="dp-muted">{bytes(a.data.length)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </header>

      {preview && (
        <section className="dp-email__preview" aria-label={m.attachment(preview.name)}>
          <div className="dp-zip__head">
            <span className="dp-zip__path">{preview.name}</span>
            <button type="button" className="dp-btn dp-btn--text" onClick={() => download(preview)}>
              {m.download}
            </button>
            <button type="button" className="dp-btn dp-btn--text" onClick={() => setPreview(undefined)}>
              {m.close}
            </button>
          </div>
          <DocViewer key={preview.name} source={preview.data} fileName={preview.name} mimeType={preview.mime} theme={theme} pdf={options.pdf} html={options.html} className="dp-email__viewer" />
        </section>
      )}

      {hasRemote && !allowRemote && (
        <div className="dp-email__notice" role="note">
          <span>{m.remoteImagesBlocked}</span>
          <button type="button" className="dp-btn dp-btn--text" onClick={() => setAllowRemote(true)}>
            {m.loadImages}
          </button>
        </div>
      )}
      <div className="dp-email__body" data-citation-part="body">
        {html ? <HtmlBody html={html} allowRemote={allowRemote} /> : <pre className="dp-email__text">{msg.text ?? ''}</pre>}
      </div>
    </article>
  );
}
