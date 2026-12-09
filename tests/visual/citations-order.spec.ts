import { expect, test, type Page } from "@playwright/test";

/**
 * Citation order on pages that are not drawn (C5C): text is placed on its page from the layout
 * (pdf.js text positions, Word's page model), not from its place in the page's text, so regions
 * low on the page sort against it correctly before the page is drawn, and the order holds once it
 * is. Checked through the panel, next() and the results, not screenshots.
 */

async function open(page: Page, file: string) {
  await page.goto(
    `/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&toolbar=1&cite=panel`,
  );
  await page.waitForFunction(() => window.__dp?.status !== "loading", null, {
    timeout: 30_000,
  });
  expect(await page.evaluate(() => window.__dp.status)).toBe("loaded");
}

async function cite(page: Page, list: Citation[]): Promise<CitationResult[]> {
  const before = await page.evaluate(() => window.__cite.resolved.length);
  await page.evaluate((l) => window.__cite.handle()!.citations.set(l), list);
  await page.waitForFunction((n) => window.__cite.resolved.length > n, before, {
    timeout: 60_000,
  });
  return page.evaluate(
    () => window.__cite.resolved[window.__cite.resolved.length - 1]!,
  );
}

const panelLabels = (page: Page) =>
  page.getByRole("list", { name: "Citations" }).locator(".dp-cite__label");

/** The ids next() steps through, from the first. */
async function nextOrder(page: Page, n: number) {
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate(() => window.__cite.handle()!.citations.next());
    seen.push(
      (await page.evaluate(
        () => window.__cite.handle()!.getState().citations.active,
      ))!,
    );
  }
  return seen;
}

/** Record each order the panel shows from now on. */
async function watchPanel(page: Page) {
  await page.evaluate(() => {
    const list = document.querySelector('[aria-label="Citations"]')!;
    const orders: string[] = ((
      window as unknown as { __orders: string[] }
    ).__orders = []);
    const read = () =>
      [...list.querySelectorAll(".dp-cite__label")]
        .map((e) => e.textContent)
        .join("|");
    let last = read();
    new MutationObserver(() => {
      const now = read();
      if (now !== last) orders.push((last = now));
    }).observe(list, { subtree: true, childList: true, characterData: true });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __orders: string[] }).__orders);
}

const region = (id: string, page: number, top: number): Citation => ({
  id,
  label: id,
  target: {
    type: "region",
    page,
    box: [0.1, top, 0.8, 0.03],
    units: "fraction",
  },
});
const quote = (id: string, q: string, page?: number): Citation => ({
  id,
  label: id,
  target: { type: "quote", quote: q, ...(page ? { page } : {}) },
});

test.describe("order on pages not drawn (C5C)", () => {
  test("getState() shows the citation next() went to at once, before React renders (C5E)", async ({
    page,
  }) => {
    await open(page, "long.pdf");
    await cite(page, [region("b", 3, 0.5), region("a", 3, 0.1)]);
    // next() and getState() in one task: React has not rendered the move yet.
    const seen = await page.evaluate(() => {
      const h = window.__cite.handle()!;
      return [1, 2, 3].map(() => {
        h.citations.next();
        return h.getState().citations.active;
      });
    });
    expect(seen).toEqual(["a", "b", "a"]);
  });

  test("long PDF: text placed by its pdf.js position, before and after the page is drawn", async ({
    page,
  }) => {
    await open(page, "long.pdf");
    // Page 300 of 500: a heading, a gap, then lines running past the bottom, and a footer last in
    // the text. Placed by its share of the text, section 10 would sit above a box at 0.38 and the
    // footer below a box at 0.95; drawn, it is the other way round.
    const list = [
      region("box 0.95", 300, 0.95),
      quote("footer", "Page 300 of 500 (landscape)", 300),
      region("box 0.38", 300, 0.38),
      quote("section 10", "Section 300.10:", 300),
      quote("section 1", "Section 300.1:", 300),
    ];
    const order = ["section 1", "box 0.38", "section 10", "footer", "box 0.95"];
    const results = await cite(page, list);
    expect(results.every((r) => r.status === "found")).toBe(true);
    await expect(
      page.locator('.dp-pdf__page[data-page-number="300"] .textLayer span'),
    ).toHaveCount(0);
    await expect(panelLabels(page)).toHaveText(order);
    const orders = await watchPanel(page);
    expect(await nextOrder(page, 5)).toEqual(order);
    // next() went to page 300: it is drawn now, and the order holds there.
    await expect(
      page
        .locator('.dp-pdf__page[data-page-number="300"] .textLayer span')
        .first(),
    ).toBeAttached({ timeout: 20_000 });
    await page.evaluate(() =>
      window.__cite.handle()!.citations.goTo("section 10"),
    );
    await expect(
      page
        .locator('.dp-pdf__page[data-page-number="300"] .textLayer span')
        .first(),
    ).toBeAttached();
    await expect(panelLabels(page)).toHaveText(order);
    expect(await nextOrder(page, 5)).toEqual([
      ...order.slice(3),
      ...order.slice(0, 3),
    ]);
    // The panel never showed another order.
    expect(await orders()).toEqual([]);
  });

  test("long PDF turned by the viewer: the order is the same", async ({
    page,
  }) => {
    await open(page, "long.pdf");
    await page.evaluate(() => window.__cite.handle()!.rotate());
    await expect
      .poll(() =>
        page.evaluate(() => window.__cite.handle()!.getState().rotation),
      )
      .toBe(90);
    const order = ["section 1", "box 0.38", "section 10", "footer", "box 0.95"];
    await cite(page, [
      region("box 0.95", 300, 0.95),
      quote("footer", "Page 300 of 500 (landscape)", 300),
      region("box 0.38", 300, 0.38),
      quote("section 10", "Section 300.10:", 300),
      quote("section 1", "Section 300.1:", 300),
    ]);
    await expect(panelLabels(page)).toHaveText(order);
    await page.evaluate(() =>
      window.__cite.handle()!.citations.goTo("section 10"),
    );
    await expect(
      page
        .locator('.dp-pdf__page[data-page-number="300"] .textLayer span')
        .first(),
    ).toBeAttached({ timeout: 20_000 });
    // A page drawn turned is measured back in its own frame: the order holds.
    await expect(panelLabels(page)).toHaveText(order);
    // The text layer is turned with the page: the footer runs down its left edge.
    const footer = await page.evaluate(() => {
      const el = document.querySelector(
        '.dp-pdf__page[data-page-number="300"]',
      )!;
      const sp = [...el.querySelectorAll(".textLayer span")].find((x) =>
        x.textContent!.includes("Page 300 of 500"),
      )!;
      const b = el.getBoundingClientRect();
      const r = sp.getBoundingClientRect();
      return { tall: r.height > r.width, x: (r.left - b.left) / b.width };
    });
    expect(footer.tall).toBe(true);
    expect(footer.x).toBeLessThan(0.15);
    const tops = await page.evaluate(() =>
      Object.fromEntries(
        window.__cite
          .handle()!
          .getState()
          .citations.results.map((r) => [r.id, r.top]),
      ),
    );
    expect(tops["footer"]).toBeGreaterThan(0.9);
    expect(await nextOrder(page, 5)).toEqual([
      ...order.slice(3),
      ...order.slice(0, 3),
    ]);
  });

  test("long Word document: text placed by its laid-out line, before and after the page is drawn", async ({
    page,
  }) => {
    await open(page, "long.docx");
    // Chapter 62 starts halfway down its page (page 92), below the end of chapter 61. By its share
    // of the page's text its first paragraphs would sit above a box at 0.45.
    const list = [
      region("box 0.45", 92, 0.45),
      quote("paragraph 2", "Chapter 62, paragraph 2."),
      quote("paragraph 1", "Chapter 62, paragraph 1."),
      region("box 0.05", 92, 0.05),
    ];
    const order = ["box 0.05", "box 0.45", "paragraph 1", "paragraph 2"];
    const results = await cite(page, list);
    expect(
      results.filter((r) => r.region === undefined).map((r) => r.page),
    ).toEqual([92, 92]);
    expect(results.every((r) => r.status === "found")).toBe(true);
    await expect(
      page.locator('[data-block="91"] > .dp-docx__page[data-drawn]'),
    ).toHaveCount(0);
    await expect(panelLabels(page)).toHaveText(order);
    const orders = await watchPanel(page);
    expect(await nextOrder(page, 4)).toEqual(order);
    // Drawn now: the order holds, and the measured place agrees with the layout's.
    await expect(
      page.locator('[data-block="91"] > .dp-docx__page[data-drawn]'),
    ).toBeAttached({ timeout: 20_000 });
    await expect(panelLabels(page)).toHaveText(order);
    expect(await nextOrder(page, 4)).toEqual(order);
    expect(await orders()).toEqual([]);
    const drawnTop = await page.evaluate(() => {
      const el = document.querySelector('[data-block="91"] > .dp-docx__page')!;
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.textContent!.indexOf("Chapter 62, paragraph 1.");
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const b = el.getBoundingClientRect();
        return (r.getBoundingClientRect().top - b.top) / b.height;
      }
      return -1;
    });
    const layoutTop = results.find((r) => r.id === "paragraph 1")!.top!;
    expect(Math.abs(drawnTop - layoutTop)).toBeLessThan(0.02);
  });
});
