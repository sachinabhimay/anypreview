// Builds the misquote corpus (C6): citations an AI model gets slightly wrong, each with the outcome
// a good resolver should reach. Deterministic: the same documents give the same corpus.
//
//   node packages/react/test/fixtures/citation-corpus/build.mjs
//
// Writes corpus.json next to this file. Every entry has:
// - `doc`, `kind` (what went wrong) and the `target` to resolve;
// - `expect.outcome`:
//   - `exact`: found (or ambiguous) at `start`–`end`; normalising should absorb the difference;
//   - `approximate`: found at `start`–`end`, possibly as an approximate match;
//   - `partial`: two passages merged into one quote, or a looser paraphrase; either not found, or found on (one of) them
//     (`start`–`end` or `alt`), never anywhere else;
//   - `unresolved`: not in the document; must not be found.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { documents, documentText } from './documents.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** Passages a model would quote: sentences of prose, lines of code and data. */
function passages(doc) {
  const { text, spans } = documentText(doc);
  const out = [];
  const lineFormats = new Set(['code', 'json', 'xml']);
  for (const span of spans) {
    const page = text.slice(span.start, span.end);
    if (lineFormats.has(doc.format)) {
      let at = 0;
      for (const line of page.split('\n')) {
        const lead = line.length - line.trimStart().length;
        const t = line.trim();
        if (t.length >= 14) out.push({ start: span.start + at + lead, end: span.start + at + lead + t.length, page: span.page });
        at += line.length + 1;
      }
      continue;
    }
    // Sentences: end at ". ", "! ", "? " or a line that ends a paragraph-like line (no hyphen).
    const re = /[^.!?]+[.!?]+(?=\s|$)/g;
    for (const m of page.matchAll(re)) {
      const raw = m[0];
      const lead = raw.length - raw.trimStart().length;
      const s = span.start + m.index + lead;
      const t = raw.trim();
      // A heading line glued in front ("Financial review\nCost of sales…"): start after it.
      const nl = t.indexOf('\n');
      const head = nl > 0 && !/[-,]$/.test(t.slice(0, nl)) && nl < 45 && !/[.!?]$/.test(t.slice(0, nl)) ? nl + 1 : 0;
      const body = t.slice(head);
      if (body.length >= 30) out.push({ start: s + head, end: s + head + body.length, page: span.page });
    }
  }
  return out;
}

/** What a model writes when it quotes a passage: line breaks as spaces, hyphenation and ligatures undone. */
const clean = (s) =>
  s
    .replace(/(\p{L})-\n(\p{L})/gu, '$1$2')
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/\s+/g, ' ')
    .trim();

/** Index of the n-th letter at or after `frac` of the string (so edits land inside words). */
function letterAt(s, frac) {
  for (let i = Math.floor(s.length * frac); i < s.length; i++) if (/\p{L}/u.test(s[i]) && /\p{L}/u.test(s[i + 1] ?? '')) return i;
  return -1;
}
const sub = (s, i, by) => s.slice(0, i) + by + s.slice(i + 1);
const SYNONYMS = [
  ['grew', 'increased'], ['strong', 'robust'], ['improved', 'rose'], ['approved', 'authorised'], ['expects', 'anticipates'],
  ['must', 'should'], ['provides', 'supplies'], ['reliable', 'stable'], ['cheaper', 'less expensive'], ['about', 'roughly'],
  ['highest', 'greatest'], ['wait', 'hold on'], ['short', 'brief'], ['first', 'initially'], ['request', 'ask for'],
  ['started', 'begun'], ['Oldest', 'Earliest'], ['temporarily', 'for a while'], ['looks at', 'examines'], ['sent', 'forwarded'],
];

/**
 * Each way a quote goes wrong: returns the quote (or target) and the expected outcome, or undefined
 * when it does not apply to the passage.
 */
const MUTATIONS = {
  exact: (q) => ({ quote: q, outcome: 'exact' }),
  whitespace: (q) => {
    const i = q.indexOf(' ', Math.floor(q.length / 2));
    return i < 0 ? undefined : { quote: `  ${q.slice(0, i)}\n\t ${q.slice(i + 1).replace(' ', '   ')} `, outcome: 'exact' };
  },
  'line-breaks': (q, p) => (p.raw.includes('\n') ? { quote: p.raw, outcome: 'exact' } : undefined),
  'missing-space': (q) => {
    const i = q.indexOf(' ', Math.floor(q.length / 3));
    return i < 0 || q.length < 20 ? undefined : { quote: q.slice(0, i) + q.slice(i + 1), outcome: 'approximate' };
  },
  typo: (q) => {
    const i = letterAt(q, 0.4);
    return i < 0 || q.length < 20 ? undefined : { quote: sub(q, i, q[i] === 'e' ? 'a' : 'e'), outcome: 'approximate' };
  },
  'two-typos': (q) => {
    const i = letterAt(q, 0.25);
    const j = letterAt(q, 0.7);
    if (i < 0 || j < 0 || j <= i + 1 || q.length < 30) return undefined;
    // A swapped pair and a dropped letter.
    const swapped = q.slice(0, i) + q[i + 1] + q[i] + q.slice(i + 2);
    return { quote: swapped.slice(0, j) + swapped.slice(j + 1), outcome: 'approximate' };
  },
  punctuation: (q) => {
    if (q.includes(',')) return { quote: q.replace(',', ';'), outcome: q.length >= 10 ? 'approximate' : undefined };
    if (/[.!?]$/.test(q)) return { quote: `${q.slice(0, -1)}!`, outcome: 'approximate' };
    return undefined;
  },
  'typographic-quotes': (q) => {
    if (/[“”‘’]/.test(q)) return { quote: q.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"), outcome: 'exact' };
    if (/["']/.test(q)) return { quote: q.replace(/"([^"]*)"/g, '“$1”').replace(/'/g, '’'), outcome: 'exact' };
    if (/[—–]/.test(q)) return { quote: q.replace(/[—–]/g, '-'), outcome: 'exact' };
    return undefined;
  },
  dashes: (q) => (/ [—–-] /.test(q) || /\d[–-]\d/.test(q) ? { quote: q.replace(/ [—–-] /g, ' -- ').replace(/(\d)[–-](\d)/g, '$1 to $2'), outcome: 'approximate' } : undefined),
  ligature: (q) => (/f[il]/.test(q) ? { quote: q.replace(/fi/g, 'ﬁ').replace(/fl/g, 'ﬂ'), outcome: 'exact' } : undefined),
  'lower-case': (q) => ({ quote: q.toLowerCase(), outcome: 'exact' }),
  'trailing-ellipsis': (q, p) => {
    const cut = q.lastIndexOf(' ', Math.floor(q.length * 0.6));
    return cut < 15 ? undefined : { quote: `${q.slice(0, cut)}…`, outcome: 'exact', end: endOf(p, q.slice(0, cut)) };
  },
  'leading-ellipsis': (q, p) => {
    const cut = q.indexOf(' ', Math.floor(q.length * 0.4));
    return cut < 0 || q.length - cut < 15 ? undefined : { quote: `...${q.slice(cut + 1)}`, outcome: 'exact', start: startOf(p, q.slice(cut + 1)) };
  },
  'middle-ellipsis': (q) => {
    if (q.length < 50) return undefined;
    const a = q.lastIndexOf(' ', Math.floor(q.length * 0.35));
    const b = q.indexOf(' ', Math.floor(q.length * 0.65));
    return a < 10 || b < 0 ? undefined : { quote: `${q.slice(0, a)} … ${q.slice(b + 1)}`, outcome: 'exact' };
  },
  'wrapped-in-quotes': (q) => ({ quote: `"${q}"`, outcome: 'exact' }),
  'truncated-mid-word': (q, p) => {
    if (q.length < 40) return undefined;
    const cut = Math.floor(q.length * 0.8);
    return { quote: q.slice(0, cut), outcome: 'exact', end: endOf(p, q.slice(0, cut)) };
  },
  'changed-number': (q) => {
    const m = /\d/.exec(q);
    return !m || q.length < 20 ? undefined : { quote: sub(q, m.index, q[m.index] === '9' ? '8' : String(Number(q[m.index]) + 1)), outcome: 'approximate' };
  },
  'light-paraphrase': (q) => {
    const pair = SYNONYMS.find(([a]) => new RegExp(`\\b${a}\\b`).test(q));
    if (!pair) return undefined;
    const changed = q.replace(new RegExp(`\\b${pair[0]}\\b`), pair[1]);
    // Within the 10% the approximate match allows; past it, it may or may not be found (never elsewhere).
    const diff = Math.max(pair[0].length, pair[1].length);
    return { quote: changed, outcome: diff <= Math.floor(q.length / 10) ? 'approximate' : 'partial' };
  },
  'dropped-word': (q) => {
    const words = q.split(' ');
    if (words.length < 8) return undefined;
    const i = words.findIndex((w, n) => n > words.length / 3 && /^\p{L}{2,6}$/u.test(w));
    return i < 0 ? undefined : { quote: [...words.slice(0, i), ...words.slice(i + 1)].join(' '), outcome: 'approximate' };
  },
  'swapped-words': (q) => {
    const words = q.split(' ');
    if (words.length < 6) return undefined;
    const i = words.findIndex((w, n) => n > words.length / 2 && /^\p{L}{2,8}$/u.test(w) && /^\p{L}{2,8}$/u.test(words[n + 1] ?? ''));
    if (i < 0) return undefined;
    [words[i], words[i + 1]] = [words[i + 1], words[i]];
    return { quote: words.join(' '), outcome: 'approximate' };
  },
  'number-format': (q) => {
    if (/\d+ percent/.test(q)) return { quote: q.replace(/(\d+) percent/, '$1%'), outcome: 'approximate' };
    if (/\$\d/.test(q)) return { quote: q.replace(/\$([\d.]+) (million|billion)/, '$1 $2 dollars'), outcome: 'approximate' };
    if (/\b\d+:\d\d\b/.test(q)) return { quote: q.replace(/\b(\d+):00\b/, '$1 o’clock'), outcome: 'approximate' };
    return undefined;
  },
  'three-typos': (q) => {
    if (q.length < 25) return undefined;
    let s = q;
    for (const f of [0.2, 0.5, 0.8]) {
      const i = letterAt(s, f);
      if (i < 0) return undefined;
      s = sub(s, i, s[i] === 'x' ? 'z' : 'x');
    }
    return { quote: s, outcome: 'approximate' };
  },
  'wrong-page': (q, p, doc) => (doc.pages.length > 1 ? { quote: q, outcome: 'exact', page: ((p.page + 1) % doc.pages.length) + 1 } : undefined),
  'page-hint': (q, p) => ({ quote: q, outcome: 'exact', page: p.page + 1 }),
  'chars-shifted': (q, p) => ({ chars: [p.start + 3, p.end + 3], quote: q, outcome: 'exact' }),
  'chars-exact': (q, p) => ({ chars: [p.start, p.end], quote: q, outcome: 'exact' }),
  'chars-typo': (q, p) => {
    const i = letterAt(q, 0.5);
    return i < 0 || q.length < 20 ? undefined : { chars: [p.start, p.end], quote: sub(q, i, q[i] === 'o' ? 'a' : 'o'), outcome: 'approximate' };
  },
};

/** Source offset where a quoted prefix of the passage ends (approximately: same normalised length). */
function endOf(p, part) {
  const want = part.replace(/\s+/g, '').length;
  let n = 0;
  for (let i = p.start; i < p.end; i++) {
    if (!/\s|-/.test(p.text[i]) || (p.text[i] === '-' && p.text[i + 1] !== '\n')) n += p.text[i] === 'ﬁ' || p.text[i] === 'ﬂ' ? 2 : 1;
    if (n >= want) return i + 1;
  }
  return p.end;
}
function startOf(p, part) {
  const want = part.replace(/\s+/g, '').length;
  let n = 0;
  for (let i = p.end - 1; i >= p.start; i--) {
    if (!/\s|-/.test(p.text[i]) || (p.text[i] === '-' && p.text[i + 1] !== '\n')) n += p.text[i] === 'ﬁ' || p.text[i] === 'ﬂ' ? 2 : 1;
    if (n >= want) return i;
  }
  return p.start;
}

/** Hand-written cases: quotes that are not in the document, and paraphrases too loose to match. */
const HANDWRITTEN = {
  'report-pdf': {
    unresolved: [
      'Revenue fell by 3 percent as demand for same-day delivery weakened in every market.',
      'The company plans to sell its European operations by the end of 2026.',
      'The board approved a share buyback of $500 million over two years.',
      'Operating margin was the lowest since the company was founded.',
      'Sales grew by twelve per cent thanks to booming next-day orders in key regions.',
    ],
  },
  'policy-docx': {
    unresolved: [
      'Employees may work remotely five days a week without approval.',
      'The company reimburses home internet costs up to 50 euros a month.',
      'Staff who have finished probation can ask to work from home on up to three days weekly.',
      'Personal devices may be used for confidential work if they run antivirus software.',
    ],
  },
  'billing-py': {
    unresolved: ['LATE_FEE_RATE = Decimal("0.05")  # 5% per week', 'def refund(invoice: Invoice) -> Decimal:', 'raise ValueError("invoice already paid")'],
  },
  'orders-json': {
    unresolved: ['"status": "cancelled",', '"customer": "Anna Schmidt",', '"returns_policy": "No returns on sale items."'],
  },
  'message-eml': {
    unresolved: [
      'I booked the Old Mill because it was the cheapest option we found.',
      'The offsite has been postponed until the autumn.',
      'Daniel suggests the lodge since it fits forty people and guests can sleep there.',
    ],
  },
  'analysis-ipynb': {
    unresolved: ['The Harbour station had the highest average concentration of all stations.', 'Readings were lowest during the evening rush hour.', 'df.groupby("day")["no2"].max()'],
  },
  'guide-html': {
    unresolved: [
      'Restart the tablet whenever the receiver loses its fix.',
      'A full charge lasts about two days of continuous mapping.',
      'Call the help desk at extension 5520 to report a broken tablet.',
    ],
  },
  'feed-xml': {
    unresolved: ['<title>New bus lanes on Station Road</title>', 'The central library will close on Sundays from April.', '<pubDate>Fri, 21 Feb 2025 10:00:00 GMT</pubDate>'],
  },
};

/** Passages far apart merged into one quote (a model stitching two sentences together). */
function merged(doc, list) {
  if (list.length < 4) return [];
  const pick = [
    [0, list.length - 1],
    [1, list.length - 2],
  ];
  return pick.map(([a, b]) => ({ a: list[a], b: list[b] }));
}

const entries = [];
for (const doc of documents) {
  const { text } = documentText(doc);
  const list = passages(doc).map((p) => ({ ...p, text, raw: text.slice(p.start, p.end) }));
  const kinds = Object.keys(MUTATIONS);
  kinds.forEach((kind, k) => {
    // Two passages per kind (one for the short documents), spread over the document.
    const per = list.length >= 8 ? 2 : 1;
    let made = 0;
    for (let j = 0; j < list.length && made < per; j++) {
      const p = list[(k * 3 + j * 5) % list.length];
      const q = clean(p.raw);
      const m = MUTATIONS[kind](q, p, doc);
      if (!m || !m.outcome) continue;
      made++;
      const target = m.chars ? { type: 'chars', start: m.chars[0], end: m.chars[1], quote: m.quote } : { type: 'quote', quote: m.quote, ...(m.page ? { page: m.page } : {}) };
      entries.push({ id: `${doc.id}/${kind}/${made}`, doc: doc.id, kind, target, expect: { outcome: m.outcome, start: m.start ?? p.start, end: m.end ?? p.end, page: p.page + 1 } });
    }
  });
  merged(doc, list).forEach(({ a, b }, i) => {
    entries.push({
      id: `${doc.id}/merged/${i + 1}`,
      doc: doc.id,
      kind: 'merged',
      target: { type: 'quote', quote: `${clean(a.raw)} ${clean(b.raw)}` },
      expect: { outcome: 'partial', start: a.start, end: a.end, alt: [b.start, b.end] },
    });
  });
  const hand = HANDWRITTEN[doc.id];
  hand?.unresolved.forEach((quote, i) => entries.push({ id: `${doc.id}/absent/${i + 1}`, doc: doc.id, kind: 'absent', target: { type: 'quote', quote }, expect: { outcome: 'unresolved' } }));
}

writeFileSync(join(here, 'corpus.json'), `${JSON.stringify({ documents, entries }, null, 1)}\n`);
const by = {};
for (const e of entries) by[e.expect.outcome] = (by[e.expect.outcome] ?? 0) + 1;
console.log(`${entries.length} entries`, by);
