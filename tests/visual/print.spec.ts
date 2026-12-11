import { expect, test, type Page } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/**
 * Printing. The print frame's print() is replaced so the test can inspect exactly what would be
 * sent to the printer: page count and sizes, and that only the document (no viewer UI) is in it.
 */

interface Printed {
  html: string;
  pages: Array<{ w: number; h: number; text: string; imgs: number }>;
  pageRules: string[];
  text: string;
  sandbox: string | null;
}

declare global {
  interface Window {
    __printed?: Printed;
  }
}

async function open(page: Page, file: string) {
  await page.addInitScript(() => {
    new MutationObserver((records) => {
      for (const r of records)
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLIFrameElement) || !n.classList.contains('dp-print-frame')) continue;
          n.addEventListener('load', () => {
            const win = n.contentWindow!;
            win.print = () => {
              const doc = n.contentDocument!;
              const rules = [...doc.styleSheets].flatMap((s) => {
                try {
                  // CSSRule.PAGE_RULE; instanceof fails across the frame's realm.
                  return [...s.cssRules].filter((x) => x.type === 6).map((x) => x.cssText);
                } catch {
                  return [];
                }
              });
              window.__printed = {
                html: doc.documentElement.outerHTML,
                pages: [...doc.querySelectorAll<HTMLElement>('.dp-print-page')].map((p) => ({
                  w: parseFloat(p.style.width),
                  h: parseFloat(p.style.height),
                  text: p.textContent ?? '',
                  imgs: p.querySelectorAll('img').length,
                })),
                pageRules: rules,
                text: doc.body.innerText,
                sandbox: n.getAttribute('sandbox'),
              };
              win.dispatchEvent(new Event('afterprint'));
            };
          });
        }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(`/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, { timeout: 25_000 });
  await page.waitForFunction(() => !document.querySelector('.dp-spinner'), null, { timeout: 25_000 });
  await waitForStable(page);
}

async function print(page: Page): Promise<Printed> {
  await page.getByRole('button', { name: 'Print' }).click();
  await page.waitForFunction(() => !!window.__printed, null, { timeout: 30_000 });
  return (await page.evaluate(() => window.__printed))!;
}

/** Viewer UI that must never reach paper. */
const CHROME = ['dp-toolbar', 'dp-subbar', 'dp-sidebar', 'dp-search', 'dp-xl__formula', 'dp-xl__tabs', 'dp-xl__status', 'dp-xl__sel', 'dp-xl__range'];
const noChrome = (p: Printed) => {
  for (const c of CHROME) expect(p.html, c).not.toMatch(new RegExp(`class="[^"]*\\b${c}\\b`));
};

test('PDF: every page at its own size, rendered for print', async ({ page }) => {
  await open(page, 'report.pdf');
  const p = await print(page);
  expect(p.pages).toHaveLength(2);
  // US Letter: 8.5 × 11 in at 96 px/in.
  expect(Math.round(p.pages[0]!.w)).toBe(816);
  expect(Math.round(p.pages[0]!.h)).toBe(1056);
  expect(p.pages.every((x) => x.imgs === 1)).toBe(true);
  expect(p.pageRules.join(' ')).toMatch(/size: 816px 1056px/);
  noChrome(p);
});

test('Word: one sheet per laid-out page, landscape sections keep their size, no review marks', async ({ page }) => {
  await open(page, 'report.docx');
  const onScreen = await page.locator('.dp-docx__page').count();
  const p = await print(page);
  expect(p.pages).toHaveLength(onScreen);
  // The sample ends with a landscape section: a second page size gets its own @page rule.
  const sizes = new Set(p.pages.map((x) => `${Math.round(x.w)}x${Math.round(x.h)}`));
  expect(sizes.size).toBeGreaterThan(1);
  expect(p.pageRules.length).toBeGreaterThan(2);
  expect(p.pages[0]!.text).toContain('Project Phoenix');
  noChrome(p);
});

test('Word comments are not highlighted on paper', async ({ page }) => {
  await open(page, 'review.docx');
  const p = await print(page);
  expect(p.html).not.toMatch(/class="[^"]*dp-docx__commented/);
  expect(p.html).not.toMatch(/class="[^"]*dp-docx__comments/);
});

test('PowerPoint: one sheet per visible slide at slide size', async ({ page }) => {
  await open(page, 'slides.pptx');
  const visible = await page.locator('[data-slide]:not([data-hidden])').count();
  const p = await print(page);
  expect(p.pages).toHaveLength(visible);
  expect(p.pages[0]!.w).toBeGreaterThan(p.pages[0]!.h);
  expect(p.pages[0]!.text).toContain('Project Phoenix');
  noChrome(p);
});

test('PowerPoint, long deck: every slide prints, including those not drawn on screen', async ({ page }) => {
  await open(page, 'long.pptx');
  expect(await page.locator('.dp-slide').count()).toBeLessThan(30);
  const p = await print(page);
  expect(p.pages).toHaveLength(200);
  expect(p.pages[149]!.text).toContain('needle-capybara');
  expect(p.pages[199]!.text).toContain('slide 200');
  noChrome(p);
});

test('Word, long document: every page prints, including those not drawn on screen', async ({ page }) => {
  await open(page, 'long.docx');
  const frames = await page.locator('.dp-docx__pages > .dp-docx__pagerow > .dp-docx__page').count();
  expect(await page.locator('.dp-docx__page[data-drawn]').count()).toBeLessThan(12);
  const p = await print(page);
  expect(p.pages).toHaveLength(frames);
  expect(p.pages[0]!.text).toContain('A long document');
  expect(p.pages.some((pg) => pg.text.includes('needle-wombat'))).toBe(true);
  expect(p.pages[frames - 1]!.text).toContain(`Page ${frames} of ${frames}`);
  expect(p.pages.every((pg) => pg.w === 816 && pg.h === 1056)).toBe(true);
  noChrome(p);
});

test('Spreadsheet: the sheet on screen, without headings, gridlines or selection', async ({ page }) => {
  await open(page, 'budget.xlsx');
  await page.locator('td[data-cell="3,0"]').click();
  const p = await print(page);
  expect(p.text).toContain('Quarterly budget');
  // A cell that fits its column everywhere; wide totals may show #### where fonts run wider.
  expect(p.text).toContain('$16,449.50');
  expect(p.pages).toHaveLength(0);
  expect(p.html).not.toContain('rgb(225, 225, 225)');
  expect(p.pageRules.join(' ')).toMatch(/landscape/);
  noChrome(p);
});

test('Code and Markdown print their content only', async ({ page }) => {
  await open(page, 'README.md');
  const p = await print(page);
  expect(p.text).toContain('A React library that previews documents');
  expect(p.text).not.toMatch(/\bPreview\b\s*\bSource\b/);
  noChrome(p);
});

test('HTML pages print in a sandbox without scripts', async ({ page }) => {
  await open(page, 'page.html');
  const p = await print(page);
  expect(p.sandbox).toContain('allow-same-origin');
  expect(p.sandbox).not.toContain('allow-scripts');
  expect(p.html).toContain('Content-Security-Policy');
});

test('Email prints its header fields and body, with remote images still blocked', async ({ page }) => {
  await open(page, 'message.eml');
  const p = await print(page);
  expect(p.text).toContain('Q2 results');
  expect(p.text).toMatch(/From:.*Renée Analyst/);
  expect(p.html).toMatch(/img-src data:;/);
  expect(p.sandbox).not.toContain('allow-scripts');
});

test('TIFF pages print at their scanned size', async ({ page }) => {
  await open(page, 'scan.tiff');
  const p = await print(page);
  expect(p.pages.length).toBeGreaterThan(0);
  expect(p.pages.every((x) => x.imgs === 1 && x.w > 100 && x.h > 100)).toBe(true);
});

test('Ctrl/Cmd+P inside the viewer prints the document', async ({ page }) => {
  await open(page, 'report.pdf');
  await page.locator('.dp-body').focus();
  await page.keyboard.press('ControlOrMeta+p');
  await page.waitForFunction(() => !!window.__printed, null, { timeout: 30_000 });
  expect((await page.evaluate(() => window.__printed))!.pages).toHaveLength(2);
});
