import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EmailAttachment, EmailMessage } from '@anypreview/core';
import { parseEmail } from '@anypreview/core/internal/email/parse';
import { escapeHtml } from '@anypreview/core/internal/util/html';
import type { RendererProps } from '../types';
import { DocViewer, type DocViewerHandle } from '../DocViewer';
import { partsText } from '../citations/parts';
import type { CitationAttachments } from '../citations/hosts';
import { attachmentIndex } from '../citations/attachments';
import type { Citation, CitationResult } from '../citations/types';
import { purifier } from './markdown';
import { FRAME_HIGHLIGHT_CSS, insertAfterStartTag } from './frame-highlights';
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
    `${FRAME_HIGHLIGHT_CSS}</style>`;
  return insertAfterStartTag(clean, 'head', (m) => m + head) ?? `<!doctype html><html><head>${head}</head><body>${clean}</body></html>`;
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

function HtmlBody({ html, allowRemote, onLoaded }: { html: string; allowRemote: boolean; onLoaded: () => void }) {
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
      onLoaded();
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
  }, [fit, onLoaded]);
  // data-search-frame: search and citations read and highlight the body's text (C0B).
  return (
    <iframe
      ref={ref}
      className="dp-email__frame"
      title={m.messageBody}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height }}
      referrerPolicy="no-referrer"
      data-search-frame=""
    />
  );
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

  // Citations (C6): the subject, then the body, as extractText reads them (not the header fields
  // and attachments between them), read again once the HTML body's frame has loaded.
  const subjectRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [loads, setLoads] = useState(0);
  const onLoaded = useCallback(() => setLoads((n) => n + 1), []);
  const hasSubject = 'msg' in parsed && !!parsed.msg.subject;
  useEffect(() => {
    const parts: HTMLElement[] = [];
    if (hasSubject && subjectRef.current) parts.push(subjectRef.current);
    if (bodyRef.current) parts.push(bodyRef.current);
    if (!parts.length) return;
    onInfo?.({ citationText: partsText(parts) });
  }, [hasSubject, html, allowRemote, loads, onInfo]);
  useEffect(() => () => onInfo?.({ citationText: undefined }), [onInfo]);

  // Citations inside attachments: resolved from each attachment's text, shown in the nested viewer.
  const nestedRef = useRef<DocViewerHandle>(null);
  // Read when an attachment's text is first needed, so the registration below doesn't depend on them:
  // apps often pass `pdf={{ assetsUrl }}` inline, a new object on every render, which would re-register
  // (and re-render the viewer) on every render.
  const extractOptions = useRef({ pdf: options.pdf, workers: options.workers });
  extractOptions.current = { pdf: options.pdf, workers: options.workers };
  const [nested, setNested] = useState<{ index: number; citations: Citation[]; go?: string }>();
  const listed = useMemo(() => {
    if (!('msg' in parsed)) return [];
    const lower = parsed.msg.html?.toLowerCase() ?? '';
    return parsed.msg.attachments.filter((a) => !(a.inline && a.contentId && lower.includes(`cid:${a.contentId.toLowerCase()}`)));
  }, [parsed]);
  useEffect(() => {
    if (!listed.length) return;
    const texts = new Map<number, Promise<{ text: string; spans: Array<{ page: number; start: number; end: number }>; pageCount: number } | null>>();
    const textOf = (i: number) => {
      let t = texts.get(i);
      if (!t) {
        const a = listed[i]!;
        t = import('../extract')
          .then(({ extractText }) => extractText(a.data, { fileName: a.name, mimeType: a.mime, ...extractOptions.current }))
          .then(
            (x) => {
              const paged = x.units.some((u) => u.kind !== 'document');
              return { text: x.text, spans: x.units.map((u) => ({ page: paged ? u.index : 0, start: u.start, end: u.end })), pageCount: paged ? x.units.length : 0 };
            },
            () => null,
          );
        texts.set(i, t);
      }
      return t;
    };
    const names = listed.map((a) => a.name);
    const host: CitationAttachments = {
      names,
      resolve: async (i, c): Promise<CitationResult> => {
        const kind = c.target.type;
        // Boxes, cells and slides need the attachment drawn: not yet (plan item C6C).
        if (kind !== 'quote' && kind !== 'chars' && kind !== 'pages') return { id: c.id, status: 'unsupported', reason: 'target' };
        const t = await textOf(i);
        if (!t) return { id: c.id, status: 'unsupported', reason: 'no-text' };
        const { resolveCitations } = await import('../citations/matcher');
        const r = (await resolveCitations([c], t, { pageCount: t.pageCount }))[0]!;
        // A text attachment has no pages to name.
        if (t.pageCount) return r;
        const { page: _page, pageEnd: _pageEnd, ...rest } = r;
        return rest;
      },
      show: (which, c) => {
        const i = attachmentIndex(names, which);
        const a = listed[i];
        if (!a) return;
        setPreview(a);
        setNested({ index: i, citations: [c], go: c.id });
      },
    };
    onInfo?.({ citationAttachments: host });
    return () => onInfo?.({ citationAttachments: undefined });
  }, [listed, onInfo]);
  const onNestedResolved = useCallback(() => {
    setNested((n) => {
      if (n?.go) nestedRef.current?.citations.goTo(n.go);
      return n?.go ? { ...n, go: undefined } : n;
    });
  }, []);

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
        <h1 ref={subjectRef} className="dp-email__subject" data-citation-part="subject">
          {msg.subject || m.noSubject}
        </h1>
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
                    <path
                      d="M10.5 4.5 5.2 9.8a1.5 1.5 0 0 0 2.1 2.1l5.6-5.6a3 3 0 0 0-4.2-4.2L3 7.8a4.5 4.5 0 0 0 6.4 6.4l4.1-4.1"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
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
          <DocViewer
            key={preview.name}
            ref={nestedRef}
            citations={nested && listed[nested.index] === preview ? nested.citations : undefined}
            onCitationsResolved={onNestedResolved}
            source={preview.data}
            fileName={preview.name}
            mimeType={preview.mime}
            theme={theme}
            pdf={options.pdf}
            html={options.html}
            className="dp-email__viewer"
          />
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
      <div ref={bodyRef} className="dp-email__body" data-citation-part="body">
        {html ? <HtmlBody html={html} allowRemote={allowRemote} onLoaded={onLoaded} /> : <pre className="dp-email__text">{msg.text ?? ''}</pre>}
      </div>
    </article>
  );
}
