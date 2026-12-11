/**
 * Text extraction for formats drawn from HTML (Markdown, notebooks, email, HTML pages). The same
 * HTML the renderer draws is built in an inert document (nothing loads, nothing runs, nothing is
 * laid out) and read with search's own `collectText`, so the text matches search exactly.
 */
import type { MimeBundle, NotebookCell } from '@anypreview/core';
import { parseEmail } from '@anypreview/core/internal/email/parse';
import { parseAnsi, parseNotebook } from '@anypreview/core/internal/notebook/parse';
import { decodeText } from '@anypreview/core/internal/text/decode';
import { collectText } from './search';
import { md, purifier, sanitizeFragment } from './renderers/markdown';

/** A document that never loads images or runs scripts. */
function inert(): Document {
  return document.implementation.createHTMLDocument('');
}

function textOf(root: Element): string {
  return collectText(root).text;
}

/** Markdown as the rendered view shows it. */
export function markdownText(bytes: Uint8Array, encoding?: string): string {
  const doc = inert();
  const article = doc.createElement('article');
  article.innerHTML = purifier.sanitize(md.render(decodeText(bytes, encoding).text));
  return textOf(article);
}

/** Richest representation first, as the notebook renderer picks it. */
const MIME_ORDER = ['text/html', 'image/svg+xml', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/markdown', 'text/latex', 'application/json', 'text/plain'];

function ansiPre(doc: Document, text: string): HTMLElement {
  const pre = doc.createElement('pre');
  for (const s of parseAnsi(text)) {
    if (s.color || s.bold) {
      const span = doc.createElement('span');
      span.textContent = s.text;
      pre.append(span);
    } else pre.append(s.text);
  }
  return pre;
}

function dataOutput(doc: Document, data: MimeBundle): HTMLElement | undefined {
  const mime = MIME_ORDER.find((m) => data[m] !== undefined) ?? Object.keys(data)[0];
  if (!mime) return undefined;
  const value = data[mime]!;
  if (mime.startsWith('image/')) return undefined;
  const div = doc.createElement('div');
  if (mime === 'text/html') div.innerHTML = sanitizeFragment(value);
  else if (mime === 'text/markdown') div.innerHTML = purifier.sanitize(md.render(value));
  else return ansiPre(doc, value);
  return div;
}

function cellElement(doc: Document, cell: NotebookCell): HTMLElement {
  const div = doc.createElement('div');
  if (cell.type === 'markdown') {
    // Attachments only change image sources, which hold no text.
    div.innerHTML = purifier.sanitize(md.render(cell.source));
    return div;
  }
  if (cell.type === 'raw') {
    const pre = doc.createElement('pre');
    pre.textContent = cell.source;
    return pre;
  }
  // Code cell: the source, then each output (prompts are skipped by search).
  const row = doc.createElement('div');
  const input = doc.createElement('pre');
  input.textContent = cell.source;
  row.append(input);
  div.append(row);
  for (const o of cell.outputs) {
    const out = doc.createElement('div');
    const el =
      o.type === 'stream'
        ? ansiPre(doc, o.text)
        : o.type === 'error'
          ? ansiPre(doc, o.traceback.length ? o.traceback.join('\n') : `${o.ename}: ${o.evalue}`)
          : dataOutput(doc, o.data);
    if (el) out.append(el);
    div.append(out);
  }
  return div;
}

/** A notebook's cells and saved outputs as the notebook view shows them. */
export function notebookText(bytes: Uint8Array, encoding?: string): string {
  const nb = parseNotebook(decodeText(bytes, encoding).text);
  const doc = inert();
  const root = doc.createElement('div');
  for (const cell of nb.cells) root.append(cellElement(doc, cell));
  return textOf(root);
}

/**
 * The visible text of an HTML document's body (scripts, styles and templates left out). `noscript`
 * is kept: HTML pages and email bodies are shown with scripts off, so its content is drawn (C0E).
 */
function bodyText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, template').forEach((el) => el.remove());
  return doc.body ? textOf(doc.body) : '';
}

/**
 * An email's subject, then its body: the plain text, or the HTML body's text (sanitised as it is
 * for display). Header fields (From, To, Date…) are left out: their labels and date format follow
 * the viewer's language.
 */
export function emailText(bytes: Uint8Array): string {
  const msg = parseEmail(bytes);
  const body = msg.html ? bodyText(purifier.sanitize(msg.html, { WHOLE_DOCUMENT: true })) : (msg.text ?? '');
  return [msg.subject, body].filter(Boolean).join('\n');
}

/** An HTML page's visible text. */
export function htmlText(bytes: Uint8Array, encoding?: string): string {
  return bodyText(decodeText(bytes, encoding).text);
}
