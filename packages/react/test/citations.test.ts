import { describe, expect, it } from 'vitest';
import { normalize } from '../src/citations/normalize';
import { AbortError, quoteParts, resolveCitations, type MatchText } from '../src/citations/matcher';
import type { Citation, CitationTarget } from '../src/citations/types';
import { expectWithin } from '../../core/test/timing';

/** Pages joined by "\n", as extractText gives them. */
function pagesText(pages: string[]): MatchText {
  const spans: MatchText['spans'] = [];
  let at = 0;
  pages.forEach((p, page) => {
    spans.push({ page, start: at, end: at + p.length });
    at += p.length + 1;
  });
  return { text: pages.join('\n'), spans };
}
const one = async (target: CitationTarget, t: MatchText, pageCount = t.spans.length) => (await resolveCitations([{ id: 'c', target }], t, { pageCount }))[0]!;
const cited = (t: MatchText, r: { start?: number; end?: number }) => t.text.slice(r.start, r.end);

describe('normalize (CIT-8)', () => {
  it('folds whitespace, quotes, dashes, case and NFKC forms', () => {
    expect(normalize('  “Hello” \n\t  World — it’s ﬁne…  ').text).toBe('"hello" world - it\'s fine...');
  });
  it('drops soft hyphens, zero-width characters and end-of-line hyphenation', () => {
    expect(normalize('co­oper​ation hyphen-\nated well-known').text).toBe('cooperation hyphenated well-known');
  });
  it('maps every normalised character back to its source', () => {
    const src = 'A  “b”\nc';
    const n = normalize(src);
    expect(n.text).toBe('a "b" c');
    for (let i = 0; i < n.text.length; i++) expect(n.from[i]).toBeLessThan(n.to[i]!);
    expect(src.slice(n.from[2], n.to[4])).toBe('“b”');
  });
});

describe('quotes as models write them (C6)', () => {
  const t = pagesText(['Intro.', 'The board approved a further $250 million for electric vans over the next three years, subject to charging capacity.']);

  it('splits a quote at ellipses and drops quote marks around it', () => {
    expect(quoteParts('"the board approved"')).toEqual(['the board approved']);
    expect(quoteParts('the board ... next three years')).toEqual(['the board', 'next three years']);
    expect(quoteParts('...for electric vans [...] subject to...')).toEqual(['for electric vans', 'subject to']);
    expect(quoteParts('...')).toEqual(['...']);
  });

  it('finds a quote cut short with a leading or trailing ellipsis as found, not approximate', async () => {
    const r = await one({ type: 'quote', quote: 'The board approved a further $250 million…' }, t);
    expect(r.status).toBe('found');
    expect(cited(t, r)).toBe('The board approved a further $250 million');
    expect(cited(t, await one({ type: 'quote', quote: '... subject to charging capacity.' }, t))).toBe('subject to charging capacity.');
  });

  it('spans a quote with a gap from its first part to its last', async () => {
    const r = await one({ type: 'quote', quote: '“The board approved […] over the next three years”', page: 2 }, t);
    expect(r).toMatchObject({ status: 'found', page: 2 });
    expect(cited(t, r)).toBe('The board approved a further $250 million for electric vans over the next three years');
  });

  it('keeps an ellipsis that is part of the text (code), and does not join parts far apart', async () => {
    const code = pagesText(['function f(...args) { return g(...args); }']);
    expect(cited(code, await one({ type: 'quote', quote: 'g(...args)' }, code))).toBe('g(...args)');
    const far = pagesText([`alpha beta gamma. ${'filler text '.repeat(200)}delta epsilon zeta.`]);
    expect((await one({ type: 'quote', quote: 'alpha beta gamma ... delta epsilon zeta' }, far)).status).not.toBe('found');
  });
});

describe('resolveCitations: quotes', () => {
  const t = pagesText([
    'Quarterly report. Revenue grew by 12 percent in the third quarter, driven by strong subscription sales.',
    'Costs were flat. The board approved a new hiring plan for the engineering team next year.',
    'Revenue grew by 12 percent. Outlook: the company expects continued growth across all regions.',
  ]);

  it('finds an exact quote and says which page it is on', async () => {
    const r = await one({ type: 'quote', quote: 'The board approved a new hiring plan' }, t);
    expect(r).toMatchObject({ status: 'found', page: 2, pageEnd: 2 });
    expect(cited(t, r)).toBe('The board approved a new hiring plan');
  });

  it('matches across line breaks, hyphenation, curly quotes and case (CIT-8)', async () => {
    const u = pagesText(['The engi-\nneering team’s   plan was\nAPPROVED today.']);
    const r = await one({ type: 'quote', quote: "the engineering team's plan was approved" }, u);
    expect(r.status).toBe('found');
    expect(cited(u, r)).toBe('The engi-\nneering team’s   plan was\nAPPROVED');
  });

  it('uses the page hint first, then prefix and suffix (CIT-7, CIT-10)', async () => {
    expect(await one({ type: 'quote', quote: 'Revenue grew by 12 percent', page: 3 }, t)).toMatchObject({ status: 'found', page: 3 });
    expect(await one({ type: 'quote', quote: 'Revenue grew by 12 percent', suffix: '. Outlook' }, t)).toMatchObject({ status: 'found', page: 3 });
    expect(await one({ type: 'quote', quote: 'Revenue grew by 12 percent', prefix: 'Quarterly report.' }, t)).toMatchObject({ status: 'found', page: 1 });
  });

  it('reports several equal matches as ambiguous, showing the first (CIT-10)', async () => {
    expect(await one({ type: 'quote', quote: 'Revenue grew by 12 percent' }, t)).toMatchObject({ status: 'ambiguous', page: 1, alsoOn: [3] });
  });

  it('ignores a page hint out of range', async () => {
    expect(await one({ type: 'quote', quote: 'Costs were flat', page: 40 }, t)).toMatchObject({ status: 'found', page: 2 });
  });

  it('finds a quote with typos approximately (CIT-9)', async () => {
    const quote = 'The bord approved a new hirng plan for the engineering team next year'; // two typos
    const r = await one({ type: 'quote', quote }, t);
    expect(r).toMatchObject({ status: 'approximate', page: 2, distance: 2 });
    expect(cited(t, r)).toBe('The board approved a new hiring plan for the engineering team next year');
  });

  it('finds long quotes approximately (pattern over several 32-character blocks)', async () => {
    const page = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} talks about topic ${i * 7} in some detail.`).join(' ');
    const u = pagesText([page]);
    const exact = page.slice(300, 700);
    const typos = exact.replace('Sentence number 9', 'Sentense numbr 9').replace('topic 70', 'topik 70');
    const r = await one({ type: 'quote', quote: typos }, u);
    expect(r.status).toBe('approximate');
    expect(r.distance).toBeLessThanOrEqual(4);
    expect(Math.abs(r.start! - 300)).toBeLessThanOrEqual(1);
    expect(Math.abs(r.end! - 700)).toBeLessThanOrEqual(1);
  });

  it('does not accept more than 10% of the quote changed', async () => {
    expect(await one({ type: 'quote', quote: 'The hoard approved a mew firing clan' }, t)).toMatchObject({ status: 'not-found', reason: 'no-match' });
    expect(await one({ type: 'quote', quote: 'Nothing like this appears anywhere' }, t)).toMatchObject({ status: 'not-found' });
  });

  it('reports quotes and lists over the limits as not-found (limit)', async () => {
    expect(await one({ type: 'quote', quote: 'x'.repeat(4001) }, t)).toMatchObject({ status: 'not-found', reason: 'limit' });
    const many: Citation[] = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), target: { type: 'chars', start: 0, end: 5 } }));
    const res = await resolveCitations(many, t, { pageCount: 3 });
    expect(res[999]!.status).toBe('found');
    expect(res[1000]).toMatchObject({ status: 'not-found', reason: 'limit' });
  });
});

describe('resolveCitations: other targets', () => {
  const t = pagesText(['First page text.', 'Second page text.']);

  it('maps character offsets to pages (CIT-11)', async () => {
    const start = t.text.indexOf('Second');
    expect(await one({ type: 'chars', start, end: start + 6 }, t)).toMatchObject({ status: 'found', page: 2, start, end: start + 6 });
    expect(await one({ type: 'chars', start: 5, end: 500 }, t)).toMatchObject({ status: 'not-found', reason: 'out-of-range' });
    expect(await one({ type: 'chars', start: 5, end: 5 }, t)).toMatchObject({ status: 'not-found' });
  });

  it('resolves page ranges, and leaves regions, cells and slides for later', async () => {
    expect(await one({ type: 'pages', from: 2 }, t)).toMatchObject({ status: 'found', page: 2, pageEnd: 2 });
    expect(await one({ type: 'pages', from: 3 }, t)).toMatchObject({ status: 'not-found' });
    expect(await one({ type: 'pages', from: 1 }, t, 0)).toMatchObject({ status: 'unsupported' });
    expect(await one({ type: 'cells', sheet: 1, range: 'A1' }, t)).toMatchObject({ status: 'unsupported' });
    expect(await one({ type: 'region', page: 1, units: 'fraction', box: [0, 0, 1, 1] }, t)).toMatchObject({ status: 'unsupported' });
  });

  it('text targets are unsupported in documents without text', async () => {
    expect((await resolveCitations([{ id: 'a', target: { type: 'quote', quote: 'hi' } }], undefined, { pageCount: 1 }))[0]!.status).toBe('unsupported');
  });
});

describe('resolveCitations: where on the page (C5B)', () => {
  it('estimates how far down its page text starts from its place in the page text', async () => {
    const t: MatchText = { text: 'aaaa bbbb cccc dddd\nfoot', spans: [{ page: 0, start: 0, end: 19 }, { page: 1, start: 20, end: 24 }, { page: 0, start: 20, end: 24 }] };
    expect((await one({ type: 'quote', quote: 'aaaa' }, t, 2)).top).toBe(0);
    expect((await one({ type: 'quote', quote: 'cccc' }, t, 2)).top).toBeCloseTo(10 / 23, 3);
    // Several spans on a page (Word footnotes): counted together.
    expect((await one({ type: 'chars', start: 22, end: 24 }, t, 2))).toMatchObject({ page: 1, top: expect.closeTo(21 / 23, 3) });
  });
});

describe('resolveCitations: chars with a quote (C4B)', () => {
  const t = pagesText(['Intro. The plan was approved by the board.', 'Costs were flat. The plan was approved by the board again.']);
  const at = t.text.indexOf('The plan was approved');

  it('uses the offsets when the text there matches the quote (normalised)', async () => {
    const r = await one({ type: 'chars', start: at, end: at + 21, quote: 'the  plan WAS approved' }, t);
    expect(r).toMatchObject({ status: 'found', via: 'chars', start: at, end: at + 21, page: 1 });
  });

  it('falls back to the quote when the offsets point elsewhere, nearest the offsets', async () => {
    // Offsets shifted (into text the app sent, with a header): the quote decides.
    const r = await one({ type: 'chars', start: at + 3, end: at + 24, quote: 'The plan was approved' }, t);
    expect(r).toMatchObject({ status: 'ambiguous', via: 'quote', page: 1, alsoOn: [2] });
    expect(cited(t, r)).toBe('The plan was approved');
    const late = t.text.lastIndexOf('The plan was approved');
    const r2 = await one({ type: 'chars', start: late - 5, end: late + 16, quote: 'The plan was approved' }, t);
    expect(r2).toMatchObject({ status: 'ambiguous', via: 'quote', page: 2, start: late, alsoOn: [1] });
  });

  it('falls back to the quote when the offsets are out of range', async () => {
    const r = await one({ type: 'chars', start: 900, end: 950, quote: 'Costs were flat' }, t);
    expect(r).toMatchObject({ status: 'found', via: 'quote', page: 2 });
  });

  it('is not found when neither matches, and approximate with typos', async () => {
    expect(await one({ type: 'chars', start: 0, end: 6, quote: 'Nothing like this' }, t)).toMatchObject({ status: 'not-found', via: 'quote' });
    expect(await one({ type: 'chars', start: 0, end: 6, quote: 'Costs were flatt. The' }, t)).toMatchObject({ status: 'approximate', via: 'quote', page: 2 });
  });

  it('without a quote, keeps trusting the offsets', async () => {
    expect(await one({ type: 'chars', start: 0, end: 6 }, t)).toMatchObject({ status: 'found', start: 0, end: 6 });
    expect((await one({ type: 'chars', start: 0, end: 6 }, t)).via).toBeUndefined();
  });
});

describe('resolving stays responsive', () => {
  it('yields to the event loop while working through a long text, and can be cancelled', async () => {
    const big = pagesText(Array.from({ length: 200 }, (_, i) => `Page ${i}. ` + 'lorem ipsum dolor sit amet consectetur '.repeat(150)));
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    const started = performance.now();
    const r = await one({ type: 'quote', quote: 'Page 150. lorem ipsum dolr sit amet consectetur lorem' }, big);
    clearInterval(timer);
    expect(r).toMatchObject({ status: 'approximate', page: 151 });
    expect(ticks).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(5000);

  });

  it('finds a 4,000-character quote with typos without holding the thread over 50 ms (C1B)', async () => {
    const words = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon'.split(' ');
    const page = (p: number) => Array.from({ length: 400 }, (_, i) => `${words[(p * 7 + i * 3) % words.length]} ${p}-${i}`).join(' ');
    const big = pagesText(Array.from({ length: 40 }, (_, p) => page(p)));
    const at = big.text.indexOf('-100 ', big.spans[25]!.start) - 2;
    const exact = big.text.slice(at, at + 4000).trimEnd();
    // One changed character in every 100: 40 edits, within the 10% allowed.
    const quote = [...exact].map((c, i) => (i % 100 === 50 ? (c === 'x' ? 'y' : 'x') : c)).join('');
    // The longest gap between timer ticks while matching is the longest the thread was held. A busy
    // machine can stall one tick for reasons of its own (C1F), so a run that misses is repeated.
    await expectWithin(50, async () => {
      let last = performance.now();
      let longest = 0;
      let running = true;
      const watch = () => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
        if (running) setTimeout(watch, 0);
      };
      setTimeout(watch, 0);
      const r = await one({ type: 'quote', quote }, big);
      running = false;
      expect(r).toMatchObject({ status: 'approximate', page: 26, start: at, end: at + exact.length });
      expect(r.distance).toBeLessThanOrEqual(40);
      return longest;
    });
  });

  it('can be cancelled', async () => {
    const ac = new AbortController();
    const p = resolveCitations([{ id: 'a', target: { type: 'quote', quote: 'zzz not there at all zzz' } }], pagesText(['other ' + 'text '.repeat(200000)]), { pageCount: 1, signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AbortError);
  });
});
