import { expect, test, type Page } from "./fixtures/test";
import { waitForStable } from "./fixtures/settle";

/** Remember position: reopening a document (a reload, same storage) returns to where the reader was. */

async function open(page: Page, file: string, extra = "") {
  await page.goto(
    `/harness.html?file=${encodeURIComponent(`/samples/${file}`)}&theme=light&remember=1${extra}`,
  );
  await ready(page);
}

/** Reopen the same document: a reload, so storage is kept. */
async function reopen(page: Page) {
  await page.reload();
  await ready(page);
}

async function ready(page: Page) {
  await page.waitForFunction(() => window.__dp?.status === "loaded", null, {
    timeout: 25_000,
  });
  await page.waitForFunction(
    () =>
      !document.querySelector(".dp-spinner") &&
      !/Preparing viewer/.test(
        document.querySelector(".dp-body")?.textContent ?? "",
      ),
    null,
    { timeout: 25_000 },
  );
  // Let late content (syntax highlighting, fonts) settle before the test scrolls.
  await waitForStable(page);
}

/** Wait until the body's scroll position stops changing (a restore has run). */
async function settledScroll(page: Page) {
  await page.waitForFunction(
    () => {
      const w = window as unknown as { __lastTop?: number };
      const now = document.querySelector(".dp-body")!.scrollTop;
      const same = now > 0 && w.__lastTop === now;
      w.__lastTop = now;
      return same;
    },
    null,
    { polling: 250, timeout: 10_000 },
  );
  return page.evaluate(() => document.querySelector(".dp-body")!.scrollTop);
}

/** The one saved position in storage (each test opens one document), once it has been written. */
const saved = (page: Page) =>
  page.evaluate(
    () =>
      Object.values(
        JSON.parse(
          localStorage.getItem("anypreview:positions") ?? "{}",
        ) as Record<string, Record<string, unknown>>,
      )[0],
  );

test("PDF: page, position on the page and zoom come back", async ({ page }) => {
  await open(page, "report.pdf", "&toolbar=1");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await waitForStable(page);
  const zoomBefore = await page.locator(".dp-toolbar select").inputValue();
  // Scroll 40% of the way into page 2.
  const target = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".dp-body")!;
    const p2 = document.querySelectorAll<HTMLElement>(".dp-pdf__page")[1]!;
    const r = p2.getBoundingClientRect();
    body.scrollTop += r.top - body.getBoundingClientRect().top + r.height * 0.4;
    return body.scrollTop;
  });
  // The position is saved shortly after scrolling stops.
  await expect
    .poll(async () => {
      const s = await saved(page);
      return s?.page === 2 ? (s.offset as number) : 0; // saved once it is past the top of page 2
    })
    .toBeGreaterThan(0.1);

  await reopen(page);
  const restored = await settledScroll(page);
  expect(Math.abs(restored - target)).toBeLessThan(6);
  await expect(page.locator(".dp-toolbar select")).toHaveValue(zoomBefore);
  await expect(
    page
      .getByRole("textbox", { name: /page/i })
      .or(page.locator(".dp-toolbar input"))
      .first(),
  ).toHaveValue("2");
});

test("Markdown: scroll position comes back", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 320 });
  await open(page, "README.md");
  const target = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".dp-body")!;
    body.scrollTop = Math.round((body.scrollHeight - body.clientHeight) * 0.6);
    return body.scrollTop;
  });
  expect(target).toBeGreaterThan(50);
  await expect
    .poll(async () => (await saved(page))?.scroll)
    .toBeGreaterThan(0.5);
  await reopen(page);
  expect(Math.abs((await settledScroll(page)) - target)).toBeLessThan(3);
});

test("Spreadsheet: the sheet comes back", async ({ page }) => {
  await open(page, "budget.xlsx");
  await page.getByRole("tab", { name: "Data" }).click();
  await expect.poll(async () => (await saved(page))?.page).toBeGreaterThan(1);
  await reopen(page);
  await expect(page.getByRole("tab", { name: "Data" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("nothing is restored when remembering is off", async ({ page }) => {
  await open(page, "report.pdf");
  await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".dp-body")!;
    body.scrollTop = 600;
  });
  await expect
    .poll(
      async () => (await saved(page))?.offset ?? (await saved(page))?.scroll,
    )
    .toBeGreaterThan(0);
  // Same storage, but the viewer is not asked to remember: starts at the top.
  await page.goto(
    `/harness.html?file=${encodeURIComponent("/samples/report.pdf")}&theme=light`,
  );
  await page.waitForFunction(() => window.__dp?.status === "loaded");
  // A restore would run as the document settles.
  await waitForStable(page);
  expect(
    await page.evaluate(() => document.querySelector(".dp-body")!.scrollTop),
  ).toBe(0);
});

test("corrupt or hostile stored data is ignored", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/harness.html");
  // A fingerprint-shaped key with nonsense values, plus junk entries, under the key used before
  // the rename (it is moved to the new key on first read).
  await page.evaluate(() =>
    localStorage.setItem(
      "doc-preview:positions",
      JSON.stringify({
        x: "junk",
        y: null,
        z: { page: -4, scroll: 7, zoom: "huge", rotation: 45, t: "now" },
      }),
    ),
  );
  await open(page, "report.pdf");
  expect(errors).toEqual([]);
  expect(
    await page.evaluate(() => document.querySelector(".dp-body")!.scrollTop),
  ).toBe(0);
  // Saving afterwards still works and keeps the store a plain object.
  await page.evaluate(
    () => (document.querySelector(".dp-body")!.scrollTop = 400),
  );
  const read = () =>
    page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem("anypreview:positions") ?? "{}",
        ) as Record<string, { t?: unknown }>,
    );
  // Saved once the junk is gone and the one entry has its time.
  await expect
    .poll(
      async () =>
        Object.values(await read()).filter((v) => typeof v?.t === "number")
          .length,
    )
    .toBe(1);
  const stored = await read();
  // Junk entries are dropped on save; the malformed-but-object entry has no valid time either.
  expect(Object.keys(stored)).toHaveLength(1);
  expect(Object.values(stored)[0]).toMatchObject({
    page: 1,
    zoom: "auto",
    rotation: 0,
  });
});
