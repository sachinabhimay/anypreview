/**
 * The misquote corpus (C6): 350+ citations an AI model gets slightly wrong, across formats, run
 * through the resolver. Reports precision (found citations that are in the right place) and recall
 * (citations that should be found and are), and fails when either drops below the thresholds,
 * which are set from the results when they were last raised. Rebuild the corpus with
 * `node packages/react/test/fixtures/citation-corpus/build.mjs`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveCitations, type MatchText } from '../src/citations/matcher';
import type { CitationResult, CitationTarget } from '../src/citations/types';

interface Entry {
  id: string;
  doc: string;
  kind: string;
  target: CitationTarget;
  expect: { outcome: 'exact' | 'approximate' | 'partial' | 'unresolved'; start?: number; end?: number; page?: number; alt?: [number, number] };
}
interface Corpus {
  documents: Array<{ id: string; format: string; pages: string[] }>;
  entries: Entry[];
}

/**
 * Lower bounds, a little under the results when they were last raised (9 Dec 2026: precision 100%,
 * recall 97.5%, exact 100%, no false positives). The misses are swapped words and reformatted
 * numbers in short quotes, past the 10% the approximate match allows (plan item C6B).
 */
const THRESHOLDS = {
  /** Of the citations shown, the share in the right place. */
  precision: 0.99,
  /** Of the citations that are in the document, the share shown in the right place. */
  recall: 0.96,
  /** Of the misquotes normalising should absorb, the share found as exact (not approximate). */
  exact: 0.98,
  /** Quotes not in the document that are still shown somewhere (at most). */
  falsePositives: 0,
};

const corpus = JSON.parse(readFileSync(join(__dirname, 'fixtures/citation-corpus/corpus.json'), 'utf8')) as Corpus;

function textOf(pages: string[]): MatchText {
  const spans: MatchText['spans'] = [];
  let at = 0;
  pages.forEach((p, page) => {
    spans.push({ page, start: at, end: at + p.length });
    at += p.length + 1;
  });
  return { text: pages.join('\n'), spans };
}

const SHOWN = new Set(['found', 'approximate', 'ambiguous']);
/** Overlap of two spans over their union. */
const iou = (a: [number, number], b: [number, number]) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0])) / (Math.max(a[1], b[1]) - Math.min(a[0], b[0]));

function judge(e: Entry, r: CitationResult) {
  const shown = SHOWN.has(r.status) && r.start !== undefined && r.end !== undefined;
  if (!shown) return { shown, right: false };
  const got: [number, number] = [r.start!, r.end!];
  const spans: Array<[number, number]> = e.expect.start === undefined ? [] : [[e.expect.start, e.expect.end!]];
  if (e.expect.alt) spans.push(e.expect.alt);
  // Merged quotes may be shown on either passage, however much of it.
  const right = e.expect.outcome === 'partial' ? spans.some((s) => iou(got, s) > 0) : spans.some((s) => iou(got, s) >= 0.5);
  return { shown, right };
}

describe('misquote corpus (C6)', () => {
  it('has 200+ entries across every format', () => {
    expect(corpus.entries.length).toBeGreaterThanOrEqual(200);
    const formats = new Set(corpus.entries.map((e) => corpus.documents.find((d) => d.id === e.doc)!.format));
    expect([...formats].sort()).toEqual(['code', 'docx', 'email', 'html', 'json', 'notebook', 'pdf', 'xml']);
  });

  it('resolves with precision and recall above the thresholds', async () => {
    const tally = { shown: 0, right: 0, shouldFind: 0, found: 0, exactWanted: 0, exactGot: 0, falsePositives: 0 };
    const misses: string[] = [];
    const byKind = new Map<string, { n: number; ok: number }>();
    for (const doc of corpus.documents) {
      const t = textOf(doc.pages);
      const entries = corpus.entries.filter((e) => e.doc === doc.id);
      const results = await resolveCitations(
        entries.map((e) => ({ id: e.id, target: e.target })),
        t,
        { pageCount: doc.pages.length },
      );
      entries.forEach((e, i) => {
        const r = results[i]!;
        const { shown, right } = judge(e, r);
        const o = e.expect.outcome;
        if (shown) tally.shown++;
        if (shown && right) tally.right++;
        if (o === 'exact' || o === 'approximate') tally.shouldFind++;
        if ((o === 'exact' || o === 'approximate') && right) tally.found++;
        if (o === 'exact') tally.exactWanted++;
        if (o === 'exact' && right && r.status !== 'approximate') tally.exactGot++;
        if (o === 'unresolved' && shown) tally.falsePositives++;
        const ok = o === 'unresolved' ? !shown : o === 'partial' ? !shown || right : right && (o !== 'exact' || r.status !== 'approximate');
        const k = byKind.get(e.kind) ?? { n: 0, ok: 0 };
        k.n++;
        if (ok) k.ok++;
        byKind.set(e.kind, k);
        if (!ok) misses.push(`${e.id}: wanted ${o}, got ${r.status}${shown ? ` at ${r.start}–${r.end} "${t.text.slice(r.start, r.end).replace(/\s+/g, ' ').slice(0, 60)}"` : ''}`);
      });
    }
    const precision = tally.shown ? tally.right / tally.shown : 1;
    const recall = tally.found / tally.shouldFind;
    const exact = tally.exactGot / tally.exactWanted;
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    console.log(
      [
        `misquote corpus: ${corpus.entries.length} entries`,
        `precision ${pct(precision)} (${tally.right}/${tally.shown}), recall ${pct(recall)} (${tally.found}/${tally.shouldFind}), exact ${pct(exact)} (${tally.exactGot}/${tally.exactWanted}), false positives ${tally.falsePositives}`,
        ...[...byKind].map(([k, v]) => `  ${k.padEnd(20)} ${v.ok}/${v.n}`),
        ...(misses.length ? ['misses:', ...misses.map((m) => `  ${m}`)] : []),
      ].join('\n'),
    );
    expect(precision).toBeGreaterThanOrEqual(THRESHOLDS.precision);
    expect(recall).toBeGreaterThanOrEqual(THRESHOLDS.recall);
    expect(exact).toBeGreaterThanOrEqual(THRESHOLDS.exact);
    expect(tally.falsePositives).toBeLessThanOrEqual(THRESHOLDS.falsePositives);
  }, 60_000);
});
