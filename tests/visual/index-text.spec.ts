import { expect, test } from '@playwright/test';

/**
 * Documents drawn in windows (large CSV, long code and logs) report a search index whose text is
 * read one block at a time. Without citations the viewer must not join the whole document's text:
 * for a 1,000,000-row CSV that made about 1 GB of garbage and a 400 ms main-thread task on every
 * load (RA2). The page records the longest string any `Array.prototype.join` made; the blocks the
 * renderers join are far shorter than the file.
 */

const ROWS = 150_000;
const csv = () => {
  const lines = ['id,name,city,units,price,note'];
  for (let i = 1; i <= ROWS; i++) lines.push(`${i},Customer ${i},City ${i % 50},${i % 97},${(i % 1000) / 10},note ${i}`);
  return Buffer.from(lines.join('\n') + '\n');
};
const log = () => {
  const lines: string[] = [];
  for (let i = 1; i <= ROWS; i++) lines.push(`2026-12-10T10:00:${String(i % 60).padStart(2, '0')}Z INFO request ${i} served in ${i % 300} ms`);
  return Buffer.from(lines.join('\n') + '\n');
};

for (const [name, make, type, drawn] of [
  ['big.csv', csv, 'text/csv', '.dp-table td'],
  ['big.log', log, 'text/plain', '.dp-code__body'],
] as const) {
  test(`${name}: opening it without citations never joins the whole text`, async ({ page }) => {
    const bytes = make();
    await page.route(`**/index-text/${name}`, (route) => route.fulfill({ body: bytes, contentType: type }));
    await page.addInitScript(() => {
      const join = Array.prototype.join;
      (window as unknown as { __longestJoin: number }).__longestJoin = 0;
      Array.prototype.join = function (this: unknown[], sep?: string) {
        const out = join.call(this, sep);
        const w = window as unknown as { __longestJoin: number };
        if (out.length > w.__longestJoin) w.__longestJoin = out.length;
        return out;
      };
    });
    await page.goto(`/harness.html?file=${encodeURIComponent(`/index-text/${name}`)}&theme=light`);
    await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 60_000 });
    expect(await page.evaluate(() => window.__dp.status)).toBe('loaded');
    await expect(page.locator(drawn).first()).toBeVisible();
    // Let the viewer settle: effects that would read the text run after the first draw.
    await page.evaluate(() => new Promise((r) => setTimeout(r, 500)));
    const longest = await page.evaluate(() => (window as unknown as { __longestJoin: number }).__longestJoin);
    expect(longest, `longest joined string ${longest} of a ${bytes.length}-byte file`).toBeLessThan(bytes.length / 4);
  });
}
