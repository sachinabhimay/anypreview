import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveCitations as resolveHere, type MatchText } from '../src/citations/matcher';
import type { Citation } from '../src/citations/types';
import type { MatchRequest, MatchResponse } from '../src/citations/resolve';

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

/** Over 1 MB of text over 300 pages, with one distinct sentence a page. */
const big = pagesText(Array.from({ length: 300 }, (_, p) => `Page ${p} says the figure is ${p * 37}. ` + 'filler words fill the page '.repeat(140)));

/** A stand-in Worker that runs the matcher in this thread, the way matcher.worker.ts does. */
class FakeWorker {
  static made = 0;
  static texts: Array<string | undefined> = [];
  onmessage?: (e: MessageEvent<MatchResponse>) => void;
  onerror?: (e: ErrorEvent) => void;
  private text = '';
  private jobs = new Map<number, AbortController>();
  constructor() {
    FakeWorker.made++;
  }
  postMessage(msg: MatchRequest) {
    if (msg.type === 'cancel') return void this.jobs.get(msg.id)?.abort();
    FakeWorker.texts.push(msg.text === undefined ? undefined : 'text');
    if (msg.text !== undefined) this.text = msg.text;
    const ac = new AbortController();
    this.jobs.set(msg.id, ac);
    void resolveHere(msg.list, { text: this.text, spans: msg.spans }, { pageCount: msg.pageCount, signal: ac.signal }).then(
      (results) => this.onmessage?.({ data: { id: msg.id, results } } as MessageEvent<MatchResponse>),
      (e: Error) => this.onmessage?.({ data: { id: msg.id, error: { name: e.name, message: e.message } } } as MessageEvent<MatchResponse>),
    );
  }
  terminate() {}
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const LIST: Citation[] = [
  { id: 'p', target: { type: 'pages', from: 3 } },
  { id: 'q', target: { type: 'quote', quote: 'Page 250 says the figure is 9250.' } },
  { id: 'cells', target: { type: 'cells', sheet: 1, range: 'A1' } },
  { id: 'c', target: { type: 'chars', start: 5, end: 10, quote: 'Page 120 says the' } },
];

describe('matching in a worker (C1B)', () => {
  it('sends quote and character targets of a text over 1 MB to the worker, keeping the list order', async () => {
    expect(big.text.length).toBeGreaterThan(1 << 20);
    FakeWorker.made = 0;
    FakeWorker.texts = [];
    vi.stubGlobal('Worker', FakeWorker);
    const { resolveCitations } = await import('../src/citations/resolve');
    const results = await resolveCitations(LIST, big, { pageCount: 300 });
    expect(results.map((r) => [r.id, r.status, r.page])).toEqual([
      ['p', 'found', 3],
      ['q', 'found', 251],
      ['cells', 'unsupported', undefined],
      ['c', 'found', 121],
    ]);
    expect(results).toEqual(await resolveHere(LIST, big, { pageCount: 300 }));
    // The text goes over once; later jobs reuse it.
    await resolveCitations(LIST.slice(1, 2), big, { pageCount: 300 });
    expect(FakeWorker.made).toBe(1);
    expect(FakeWorker.texts).toEqual(['text', undefined]);
  });

  it('resolves cell and slide targets on the main thread with their hosts, next to the worker’s (C3)', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { resolveCitations } = await import('../src/citations/resolve');
    const cells = { sheets: [{ name: 'Data' }], sheet: () => ({ rows: 10, cols: 5, merges: [] }), paint() {}, show() {}, rect: () => undefined };
    const slides = { count: 2, width: 960, height: 540, shapes: () => [{ id: '2', name: 'Title 1', x: 0, y: 0, w: 480, h: 54, rotation: 0, depth: 0 }] };
    const list: Citation[] = [
      { id: 'cells', target: { type: 'cells', sheet: 'Data', range: 'B2' } },
      { id: 'q', target: { type: 'quote', quote: 'Page 250 says the figure is 9250.' } },
      { id: 's', target: { type: 'slide', slide: 2, shape: 'Title 1' } },
    ];
    const results = await resolveCitations(list, big, { pageCount: 300, cells, slides });
    expect(results.map((r) => [r.id, r.status, r.page])).toEqual([
      ['cells', 'found', 1],
      ['q', 'found', 251],
      ['s', 'found', 2],
    ]);
    expect(results[0]!.cells).toEqual([{ r1: 1, c1: 1, r2: 1, c2: 1 }]);
    expect(results[2]!.region).toHaveLength(8);
  });

  it('stays on the main thread for small texts, with workers off, or without Worker', async () => {
    FakeWorker.made = 0;
    vi.stubGlobal('Worker', FakeWorker);
    const { resolveCitations, usesWorker } = await import('../src/citations/resolve');
    const small = pagesText(['Page 1 says the figure is 37.']);
    expect(usesWorker(small)).toBe(false);
    expect(usesWorker(big, false)).toBe(false);
    expect(usesWorker(big)).toBe(true);
    expect((await resolveCitations(LIST.slice(1, 2), big, { pageCount: 300, workers: false }))[0]).toMatchObject({ status: 'found', page: 251 });
    expect(FakeWorker.made).toBe(0);
    vi.unstubAllGlobals();
    vi.resetModules();
    const fresh = await import('../src/citations/resolve');
    expect(fresh.usesWorker(big)).toBe(typeof Worker !== 'undefined');
  });

  it('reports citations over the limit, and can be cancelled', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const { resolveCitations } = await import('../src/citations/resolve');
    const many: Citation[] = Array.from({ length: 1002 }, (_, i) => ({ id: String(i), target: { type: 'chars', start: 0, end: 4 } }));
    const results = await resolveCitations(many, big, { pageCount: 300 });
    expect(results[999]).toMatchObject({ status: 'found' });
    expect(results.slice(1000).map((r) => r.reason)).toEqual(['limit', 'limit']);
    const ac = new AbortController();
    const p = resolveCitations(LIST, big, { pageCount: 300, signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the normalised text is shared between runs', () => {
  it('a run cancelled while normalising does not fail the next run over the same text', async () => {
    const t = pagesText(['other ' + 'text '.repeat(300000), 'the needle is here']);
    const ac = new AbortController();
    const first = resolveHere([{ id: 'a', target: { type: 'quote', quote: 'the needle is here' } }], t, { pageCount: 2, signal: ac.signal });
    ac.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    const [r] = await resolveHere([{ id: 'b', target: { type: 'quote', quote: 'the needle is here' } }], t, { pageCount: 2 });
    expect(r).toMatchObject({ status: 'found', page: 2 });
  });
});
