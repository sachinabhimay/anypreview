import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { citationEntries, useCitations, type CitationsView } from '../src/citations/useCitations';
import { citationName, citationSpeech, documentOrder } from '../src/citations/order';
import { createI18n, pseudoMessages } from '../src/messages';
import type { DocViewerController } from '../src/controller';
import type { Citation, CitationResult } from '../src/citations/types';

const { m } = createI18n(undefined, 'en');

const list: Citation[] = [
  { id: 'a', label: '[1]', target: { type: 'quote', quote: 'Second on page 2', page: 2 } },
  { id: 'b', label: '[2]', target: { type: 'quote', quote: 'Not in the file' } },
  { id: 'c', label: '[3]', target: { type: 'quote', quote: 'First on page 1' } },
  { id: 'd', target: { type: 'region', page: 3, box: [0, 0, 0.5, 0.5], units: 'fraction' } },
  { id: 'e', label: '[5]', target: { type: 'cells', sheet: 'Summary', range: 'B2:D4' } },
  { id: 'f', label: '[6]', target: { type: 'quote', quote: 'Found twice' } },
];
const results: CitationResult[] = [
  { id: 'a', status: 'found', page: 2, pageEnd: 2, start: 40, end: 56 },
  { id: 'b', status: 'not-found', reason: 'no-match' },
  { id: 'c', status: 'approximate', page: 1, start: 5, end: 20, distance: 1 },
  { id: 'd', status: 'found', page: 3, region: [0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5] },
  { id: 'e', status: 'unsupported', reason: 'target' },
  { id: 'f', status: 'ambiguous', page: 2, start: 10, end: 21, alsoOn: [2, 4, 5] },
];

describe('documentOrder', () => {
  it('orders shown citations by page, then place in the text, and leaves out the rest', () => {
    expect(documentOrder(results)).toEqual(['c', 'f', 'a', 'd']);
  });

  it('orders regions and page citations among the text of their page from the top down (C5B)', () => {
    const page: CitationResult[] = [
      { id: 'low-text', status: 'found', page: 1, start: 400, end: 420, top: 0.7 },
      { id: 'box', status: 'found', page: 1, region: [0.1, 0.5, 0.9, 0.5, 0.9, 0.6, 0.1, 0.6] },
      { id: 'high-text', status: 'found', page: 1, start: 10, end: 30, top: 0.1 },
      { id: 'whole-page', status: 'found', page: 1, pageEnd: 1, start: 0, end: 0 },
      { id: 'top-box', status: 'approximate', page: 1, region: [0.2, 0.05, 0.4, 0.05, 0.4, 0.08] },
      { id: 'next-page', status: 'found', page: 2, region: [0, 0, 1, 1] },
      // Text without `top` (resolved elsewhere) keeps its place in the text after the top of the page.
      { id: 'no-top', status: 'found', page: 1, start: 5, end: 9 },
    ];
    expect(documentOrder(page)).toEqual(['whole-page', 'no-top', 'top-box', 'high-text', 'box', 'low-text', 'next-page']);
  });
});

describe('citationEntries', () => {
  const entries = citationEntries(list, results, 'f', 'page', m);

  it('lists shown citations in document order, then the others in list order (CIT-18)', () => {
    expect(entries.map((e) => e.citation.id)).toEqual(['c', 'f', 'a', 'd', 'b', 'e']);
    expect(entries.map((e) => e.place?.n)).toEqual([1, 2, 3, 4, undefined, undefined]);
    expect(entries.every((e) => !e.place || e.place.count === 4)).toBe(true);
  });

  it('names the sheets of a name over several sheets (C3D)', () => {
    const cite: Citation = { id: 'n', target: { type: 'cells', sheet: 'Intro', range: 'Totals' } };
    const one: CitationResult = { id: 'n', status: 'found', page: 1, cells: [{ r1: 0, c1: 0, r2: 0, c2: 0 }] };
    const many: CitationResult = { ...one, pageEnd: 2, sheets: [{ page: 1, name: 'Sheet1', cells: one.cells! }, { page: 2, name: 'Q1 data', cells: one.cells! }] };
    expect(citationEntries([cite], [many], undefined, 'sheet', m)[0]!.text).toBe('Totals (Sheet1, Q1 data)');
    expect(citationEntries([cite], [one], undefined, 'sheet', m)[0]!.text).toBe('Intro!Totals');
  });

  it('describes each target and status in words', () => {
    const by = Object.fromEntries(entries.map((e) => [e.citation.id, e]));
    expect(by.c!.text).toBe('First on page 1');
    expect(by.c!.statusText).toBe('Approximate match');
    expect(by.d!.text).toBe('Area on page 3');
    expect(by.e!.text).toBe('Summary!B2:D4');
    expect(by.e!.statusText).toBe('Not supported in this format');
    expect(by.b!.statusText).toBe('Not found');
    // The page shown is not repeated in "also on".
    expect(by.f!.alsoOn).toBe('Also on pages 4, 5');
    expect(by.a!.alsoOn).toBeUndefined();
  });

  it('marks the active one and names each for screen readers (CIT-21)', () => {
    expect(entries.filter((e) => e.active).map((e) => e.citation.id)).toEqual(['f']);
    expect(entries[1]!.name).toBe('Citation 2 of 4: [6]');
    // No label: the start of what it points at.
    expect(entries[3]!.name).toBe('Citation 4 of 4: Area on page 3');
    expect(entries[4]!.name).toBe('[2]');
  });

  it('is pending until a result arrives', () => {
    const [e] = citationEntries([list[0]!], [], undefined, 'page', m);
    expect(e!.result.status).toBe('pending');
    expect(e!.statusText).toBe('Looking…');
    expect(e!.shown).toBe(false);
  });

  it('uses the viewer’s messages', () => {
    const pseudo = pseudoMessages();
    const [e] = citationEntries([list[2]!], [results[2]!], undefined, 'slide', pseudo);
    expect(e!.statusText).toMatch(/^⟦/);
    expect(e!.name).toMatch(/^⟦/);
  });
});

describe('citationSpeech', () => {
  it('says where the citation is, its label and the quote', () => {
    expect(citationSpeech(list[0]!, results[0]!, { n: 3, count: 4 }, 'page', m)).toBe('Citation 3 of 4: [1]. “Second on page 2”');
  });
  it('says why a citation is not shown', () => {
    expect(citationSpeech(list[1]!, results[1]!, undefined, 'page', m)).toBe('[2]. Not in the file: Not found');
  });
  it('shortens long quotes', () => {
    const long: Citation = { id: 'l', target: { type: 'quote', quote: 'word '.repeat(100) } };
    const said = citationSpeech(long, { id: 'l', status: 'found', page: 1, start: 0, end: 500 }, { n: 1, count: 1 }, 'page', m);
    expect(said.length).toBeLessThan(230);
    expect(said).toMatch(/…”$/);
  });
  it('names a citation without a label by the start of its quote', () => {
    expect(citationName({ id: 'x', target: { type: 'quote', quote: '  spaced\n  out  ' } }, undefined, 'page', m)).toBe('spaced out');
  });
});

describe('useCitations', () => {
  /** A controller with just what the hook reads. */
  function controller(active?: string) {
    const actions = { goTo: vi.fn(), next: vi.fn(), prev: vi.fn(), set: vi.fn() };
    const viewer = { citations: { list, results, active, ...actions }, i18n: createI18n(undefined, 'en'), pageKind: 'page' } as unknown as DocViewerController;
    return { viewer, actions };
  }
  function run(viewer: DocViewerController): CitationsView {
    let out: CitationsView | undefined;
    const Probe = () => {
      out = useCitations(viewer);
      return null;
    };
    renderToString(createElement(Probe));
    return out!;
  }

  it('gives the entries, the active one, the count and whether any are pending', () => {
    const view = run(controller('a').viewer);
    expect(view.entries.map((e) => e.citation.id)).toEqual(['c', 'f', 'a', 'd', 'b', 'e']);
    expect(view.active?.citation.id).toBe('a');
    expect(view.active?.place).toEqual({ n: 3, count: 4 });
    expect(view.count).toBe(4);
    expect(view.pending).toBe(false);
  });

  it('has no active entry when none is active', () => {
    expect(run(controller().viewer).active).toBeUndefined();
  });

  it('passes the controller’s actions through', () => {
    const { viewer, actions } = controller();
    const view = run(viewer);
    view.goTo('c');
    view.next();
    view.prev();
    view.set([]);
    expect(actions.goTo).toHaveBeenCalledWith('c');
    expect(actions.next).toHaveBeenCalledOnce();
    expect(actions.prev).toHaveBeenCalledOnce();
    expect(actions.set).toHaveBeenCalledWith([]);
  });
});
