import { expect, test } from '@playwright/test';

/** Each sample must open in the Next.js-built site, through the library's workers. */
const CASES: [file: string, text: RegExp][] = [
  ['report.pdf', /Rendered in your browser/],
  ['long.pdf', /page 1 of 500/],
  ['report.docx', /Project Phoenix/],
  ['large.xlsx', /Customer/],
  ['large.csv', /100,000 rows/],
  ['slides.pptx', /./],
  ['report.doc', /Project Phoenix/],
  ['budget.xls', /./],
  ['slides.ppt', /./],
];

for (const [file, text] of CASES) {
  test(`playground opens ${file}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/playground?sample=${file}`);
    const viewer = page.locator('.dp-root');
    await expect(viewer).toContainText(text, { timeout: 30_000 });
    await expect(viewer.locator('[role="alert"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('home page shows the live viewer and links to the docs', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.dp-root')).toContainText('Project Phoenix', { timeout: 30_000 });
  await page.getByRole('radio', { name: 'PDF' }).click();
  await expect(page.locator('.dp-root')).toContainText('Rendered in your browser', { timeout: 30_000 });
});

test('docs pages render with their live examples', async ({ page }) => {
  await page.goto('/docs/formats/excel');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Excel (XLSX)');
  await expect(page.locator('.dp-root').first()).toContainText('Quarterly budget', { timeout: 30_000 });
});

test('sitemap and robots are published', async ({ request }) => {
  expect((await request.get('/sitemap.xml')).ok()).toBe(true);
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
});

/** Every format page carries a live controller inspector and a headless example; both must load. */
const FORMAT_PAGES = ['pdf', 'word', 'powerpoint', 'excel', 'opendocument', 'rtf', 'data', 'text-and-code', 'images', 'email-and-archives', 'web-and-media'];
for (const name of FORMAT_PAGES) {
  test(`format page ${name}: inspector and headless example run`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/docs/formats/${name}`);
    const inspector = page.locator('aside').filter({ hasText: 'Commands' });
    await inspector.scrollIntoViewIfNeeded();
    await expect(inspector).toContainText("status'ready'", { timeout: 30_000 });
    const example = page.locator('figure').filter({ hasText: 'built only with the public hooks' });
    await example.scrollIntoViewIfNeeded();
    await expect(example.locator('.dp-root').first()).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  });
}

test('headless page: examples and reference render', async ({ page }) => {
  await page.goto('/docs/headless');
  await expect(page.getByRole('heading', { name: 'State reference' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Commands reference' })).toBeVisible();
  const examples = page.locator('figure').filter({ hasText: 'built only with the public hooks' });
  await expect(examples).toHaveCount(2);
  for (const ex of await examples.all()) {
    await ex.scrollIntoViewIfNeeded();
    await expect(ex.locator('.dp-root').first()).toBeVisible({ timeout: 30_000 });
  }
});

test('playground: editing a PDF form saves a file to download, and shows the code', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/playground?sample=form.pdf');
  await expect(page.locator('.dp-root')).toContainText('Registration form', { timeout: 30_000 });
  const controls = page.getByRole('complementary', { name: 'Playground controls' });
  await controls.getByRole('tab', { name: 'Editing' }).click();
  await page.getByRole('switch', { name: 'Turn editing on' }).click();
  await expect(controls.getByRole('tab', { name: 'Editing' })).toContainText('(on)');
  const viewer = page.locator('.dp-root');
  await expect(viewer.getByRole('combobox', { name: 'Mode' })).toHaveValue('edit');
  await expect(viewer.getByRole('radiogroup', { name: 'Editing tools' })).toBeVisible();
  await viewer.locator('.annotationLayer [data-element-id="9R"]').fill('Grace Hopper');
  await viewer.getByRole('button', { name: 'Save' }).click();
  await expect(viewer.locator('.dp-toolbar__status')).toHaveText('Saved');
  await expect(page.getByRole('button', { name: /Download what was saved \(form\.pdf\)/ })).toBeEnabled();
  await controls.getByRole('tab', { name: 'Code' }).click();
  await expect(controls.locator('pre')).toContainText("edit={{ initialMode: 'edit' }}");
  await expect(page.getByText('save: form.pdf')).toBeVisible();
  expect(errors).toEqual([]);
});

test('editing guide renders', async ({ page }) => {
  await page.goto('/docs/guides/editing');
  await expect(page.locator('h1')).toHaveText(/Editing/);
  await expect(page.getByRole('heading', { name: 'Drafts' })).toBeVisible();
});

test('benchmarks page shows a results table per format, generated from the results file', async ({ page }) => {
  await page.goto('/docs/benchmarks');
  await expect(page.locator('h1')).toHaveText('Benchmarks');
  const tables = page.locator('[data-benchmark] table');
  await expect(tables).toHaveCount(7);
  await expect(page.locator('[data-benchmark="pdf"] tbody tr')).toHaveCount(3);
  await expect(page.locator('[data-benchmark="pdf"]')).toContainText('1,000 pages');
  await expect(page.getByText(/Chromium \d+/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Benchmarks' }).first()).toBeVisible();
});

test('icons, social images and structured data are published', async ({ page, request }) => {
  for (const [path, type] of [
    ['/icon.svg', 'image/svg+xml'],
    ['/apple-icon.png', 'image/png'],
    ['/og/image.png', 'image/png'],
    ['/og/docs/formats/word/image.png', 'image/png'],
    ['/manifest.webmanifest', 'manifest+json'],
    ['/llms.mdx/docs/formats/word.md', 'text/'],
  ]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-type'], path).toContain(type);
  }

  await page.goto('/playground');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/icon.svg');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/apple-icon.png');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/image\.png$/);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', /\/playground$/);

  await page.goto('/docs/formats/word');
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/og\/docs\/formats\/word\/image\.png$/);
  await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', /\/og\/docs\/formats\/word\/image\.png$/);
  await expect(page.locator('link[rel="alternate"][type="text/markdown"]')).toHaveAttribute('href', /\/llms\.mdx\/docs\/formats\/word\.md$/);
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '[]');
  expect(ld.map((d: { '@type': string }) => d['@type'])).toEqual(['TechArticle', 'BreadcrumbList']);
  expect(ld[1].itemListElement.map((i: { name: string }) => i.name)).toEqual(['Docs', 'Word (DOCX)']);
});

test('the sidebar still navigates after the Email and ZIP page (its examples settle)', async ({ page }) => {
  await page.goto('/docs/formats/email-and-archives');
  await expect(page.locator('.dp-root').first()).toContainText(/./, { timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.locator('aside').getByRole('link', { name: 'Images', exact: true }).click();
  await expect(page).toHaveURL(/\/docs\/formats\/images$/, { timeout: 10_000 });
  await expect(page.locator('h1')).toHaveText('Images');
});
