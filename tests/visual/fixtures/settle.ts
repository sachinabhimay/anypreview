import type { Page } from '@playwright/test';

/**
 * Waits until the viewer has loaded and the page has settled: no web font is loading, no spinner
 * shows, every image is decoded, PDF pages have painted, and after that the DOM has not changed
 * for `quietMs`. Use it instead of a fixed sleep: a sleep long enough on a quiet machine is too short when
 * every core is busy (a full local run), and wastes time when it isn't.
 * After `maxMs` it gives up waiting for quiet and returns, so a page that never stops changing
 * (an animation) still gets checked.
 */
export async function waitForStable(page: Page, quietMs = 600, maxMs = 25_000): Promise<void> {
  await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: maxMs });
  await page.evaluate(
    ({ quietMs, maxMs }) =>
      new Promise<void>((resolve) => {
        const start = performance.now();
        let timer = setTimeout(done, quietMs);
        const observer = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(done, quietMs);
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        const cap = setTimeout(done, maxMs);
        function done() {
          // Still busy if anything shows a spinner, an image is undecoded or a web font is loading
          // (renderers lay out again when fonts arrive, so the quiet period must come after that).
          // PDF pages report data-state="drawing" until pdf.js has painted their canvas.
          const busy =
            document.fonts.status === 'loading' ||
            document.querySelector('.dp-spinner, .dp-pdf__page[data-state="drawing"]') ||
            [...document.images].some((i) => !i.complete);
          if (busy && performance.now() - start < maxMs) {
            timer = setTimeout(done, quietMs);
            return;
          }
          observer.disconnect();
          clearTimeout(cap);
          resolve();
        }
      }),
    { quietMs, maxMs },
  );
}
