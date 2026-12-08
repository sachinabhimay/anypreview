import { expect, test, type Page } from '@playwright/test';
import { fromClaude, fromGemini } from '../../packages/react/src/citations/adapters/index';

/**
 * Provider adapters (C4) end to end: a provider's citation output goes through an adapter, the
 * result goes straight into the viewer, and the highlight lands on the cited text. The responses
 * are hand-written in the documented shapes; no live calls.
 */

async function open(page: Page, file: string) {
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
  expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
  await expect(page.locator('.dp-pdf__page .textLayer span').first()).toBeAttached({ timeout: 20_000 });
}

/** Adapter output is the library's `Citation`; the page takes it as is. */
async function cite(page: Page, list: ReadonlyArray<{ id: string }>): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l as Citation[]), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, { timeout: 30_000 });
  return page.evaluate(() => window.__cite.resolved[window.__cite.resolved.length - 1]!);
}

/** The active highlight's text and the page it is on, once painted. */
async function active(page: Page) {
  const read = () =>
    page.evaluate(() => {
      const h = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get('dp-citation-active');
      const ranges = h ? [...h] : [];
      return {
        text: ranges.map((r) => r.toString()).join(' ').replace(/\s+/g, ' ').trim(),
        page: (ranges[0]?.startContainer.parentElement?.closest('.dp-pdf__page') as HTMLElement | null)?.getAttribute('aria-label') ?? null,
      };
    });
  await expect.poll(async () => (await read()).text, { timeout: 10_000 }).not.toBe('');
  return read();
}

test('a Claude page_location citation goes through fromClaude and is highlighted on its page (acceptance 1)', async ({ page }) => {
  await open(page, 'report.pdf');
  const message = {
    role: 'assistant',
    content: [
      { type: 'text', text: 'The report lists ' },
      {
        type: 'text',
        text: 'its own spreadsheet renderer',
        citations: [{ type: 'page_location', cited_text: 'XLSX Own renderer Next', document_index: 0, document_title: 'report.pdf', start_page_number: 2, end_page_number: 3 }],
      },
      { type: 'text', text: '.', citations: [{ type: 'page_location', cited_text: 'XLSX', document_index: 1, start_page_number: 1, end_page_number: 2 }] },
    ],
  };
  const { citations, skipped } = fromClaude(message, { documentIndex: 0 });
  expect(skipped.map((s) => s.reason)).toEqual(['other-document']);
  const [r] = await cite(page, citations);
  expect(r).toMatchObject({ id: 'claude-1', status: 'found', page: 2 });
  await page.evaluate(() => window.__cite.handle()!.citations.goTo('claude-1'));
  const a = await active(page);
  expect(a.text).toBe('XLSX Own renderer Next');
  expect(a.page).toMatch(/2/);
});

test('a Gemini chunk with a page span goes through fromGemini and is highlighted', async ({ page }) => {
  await open(page, 'report.pdf');
  const grounding = {
    groundingChunks: [{ retrievedContext: { uri: 'gs://bucket/report.pdf', title: 'report.pdf', ragChunk: { text: 'a transparent text layer sits on top of the canvas', pageSpan: { firstPage: 1, lastPage: 1 } } } }],
    groundingSupports: [{ segment: { endIndex: 12, text: 'Text is real' }, groundingChunkIndices: [0], confidenceScores: [0.9] }],
  };
  const { citations } = fromGemini(grounding);
  const [r] = await cite(page, citations);
  expect(r!.status).toBe('found');
  await page.evaluate(() => window.__cite.handle()!.citations.goTo('gemini-1'));
  expect((await active(page)).text).toBe('a transparent text layer sits on top of the canvas');
});
