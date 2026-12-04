import type { DocKind } from '../types';
import { scoreDelimiters } from '../csv/parse';

export interface TextClassification {
  kind: DocKind;
  confidence: 'high' | 'low';
  language?: string;
}

/** Tags that make a document HTML per the WHATWG MIME Sniffing standard. */
const HTML_START = /^<(?:!doctype\s+html|html|head|script|iframe|h1|div|font|table|a|style|title|b|body|br|p|!--)[\s>]/i;
const XML_DECL = /^<\?xml[\s?]/;
const LEADING_XML_NOISE = /^(?:<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?>|\s+)*/i;

const SHEBANGS: Array<[RegExp, string]> = [
  [/^#!.*\bpython[\d.]*\b/, 'python'],
  [/^#!.*\b(?:bash|sh|zsh)\b/, 'shellscript'],
  [/^#!.*\bnode\b/, 'javascript'],
  [/^#!.*\bruby\b/, 'ruby'],
  [/^#!.*\bperl\b/, 'perl'],
];

/** Markdown signals; the bold and table checks are by hand (as regexes they backtrack on long lines). */
const MARKDOWN_SIGNALS: Array<RegExp | ((s: string) => boolean)> = [
  /^#{1,6}\s+\S/m, // ATX heading
  /^\s{0,3}[-*+]\s+\S/m, // bullet list
  /^\s{0,3}\d+[.)]\s+\S/m, // ordered list
  hasInlineLink,
  /^\s{0,3}(?:```|~~~)/m, // fenced code
  (s) => hasPair(s, '**') || hasPair(s, '__'), // bold
  /^\s{0,3}>\s/m, // blockquote
  hasTable,
  /^(?:-{3,}|\*{3,}|_{3,})\s*$/m, // thematic break
];

/** `mark`, some text on the same line without the mark's character, then `mark` again. */
function hasPair(s: string, mark: string): boolean {
  const c = mark[0]!;
  for (let i = s.indexOf(mark); i >= 0; i = s.indexOf(mark, i + 1)) {
    let k = i + 2;
    while (k < s.length && s[k] !== c && s[k] !== '\n') k++;
    if (k > i + 2 && s.startsWith(mark, k)) return true;
  }
  return false;
}

/**
 * An inline link, `[text](target)`: text on one line, a target without spaces. Linear: a failed
 * start skips past the text it scanned, and a target scan resumes where the last one stopped.
 */
function hasInlineLink(s: string): boolean {
  let scanned = -1;
  for (let i = s.indexOf('['); i >= 0; ) {
    let k = i + 1;
    while (k < s.length && s[k] !== ']' && s[k] !== '\n') k++;
    if (k > i + 1 && s[k] === ']' && s[k + 1] === '(') {
      const from = k + 2;
      let m = Math.max(from, scanned);
      while (m < s.length && s[m] !== ')' && !isSpace(s[m]!)) m++;
      scanned = m;
      if (m > from && s[m] === ')') return true;
    }
    i = s.indexOf('[', k > i + 1 ? k : i + 1);
  }
  return false;
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';

/** A `| a | b |` row followed by a `| --- |` delimiter row. */
function hasTable(s: string): boolean {
  const lines = s.split('\n');
  for (let i = 0; i + 1 < lines.length; i++) {
    const row = lines[i]!.trimEnd();
    if (row.length >= 2 && row.startsWith('|') && row.endsWith('|') && /^\|?\s*:?-{3}/.test(lines[i + 1]!)) return true;
  }
  return false;
}

function looksLikeJson(trimmed: string, full: string): boolean {
  const first = trimmed[0];
  if (first !== '{' && first !== '[') return false;
  if (full.length > 8 * 1024 * 1024) return true; // too big to parse just for sniffing
  try {
    JSON.parse(full);
    return true;
  } catch {
    return false;
  }
}

/** Decide what kind of text document this is from its content alone. */
export function classifyText(text: string): TextClassification {
  const head = text.slice(0, 8192);
  const trimmed = head.trimStart();

  for (const [re, language] of SHEBANGS) if (re.test(trimmed)) return { kind: 'code', confidence: 'high', language };

  if (trimmed.startsWith('<')) {
    const body = trimmed.replace(LEADING_XML_NOISE, '');
    if (/^<svg[\s>]/i.test(body)) return { kind: 'svg', confidence: 'high' };
    if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(body)) return { kind: 'html', confidence: 'high' };
    if (XML_DECL.test(trimmed)) return { kind: 'xml', confidence: 'high' };
    if (HTML_START.test(trimmed)) return { kind: 'html', confidence: 'high' };
    if (/^<[A-Za-z_][\w:.-]*[\s>/]/.test(body)) return { kind: 'xml', confidence: 'low' };
  }

  if (looksLikeJson(trimmed, text.trim())) {
    // Jupyter notebooks are JSON with a format version and a list of cells.
    if (/"nbformat"\s*:\s*\d/.test(text) && /"cells"\s*:\s*\[|"worksheets"\s*:\s*\[/.test(text)) return { kind: 'notebook', confidence: 'high' };
    return { kind: 'json', confidence: 'high' };
  }

  // An email (RFC 5322): starts with header fields, including From and a Date / Subject / MIME-Version.
  const headerBlock = /^((?:[!-9;-~]+:[^\r\n]*(?:\r?\n[ \t][^\r\n]*)*\r?\n)+)\r?\n/.exec(head)?.[1];
  if (headerBlock && /^from:/im.test(headerBlock) && /^(?:date|subject|mime-version|message-id):/im.test(headerBlock)) {
    return { kind: 'email', confidence: 'high' };
  }

  const markdownHits = MARKDOWN_SIGNALS.filter((sig) => (typeof sig === 'function' ? sig(head) : sig.test(head))).length;

  const best = scoreDelimiters(head)
    .filter((s) => s.fields >= 2 && s.lines >= 2 && s.consistency >= 0.8)
    .sort((a, b) => b.consistency - a.consistency || b.fields - a.fields)[0];
  // Prose with commas can look like CSV, so markdown signals take priority.
  if (best && markdownHits < 2) {
    return { kind: best.delimiter === '\t' ? 'tsv' : 'csv', confidence: best.consistency === 1 ? 'high' : 'low' };
  }

  if (markdownHits >= 2) return { kind: 'markdown', confidence: markdownHits >= 3 ? 'high' : 'low' };
  return { kind: 'text', confidence: 'low' };
}
