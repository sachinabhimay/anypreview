import { expect, test } from './fixtures/test';
import { waitForStable } from './fixtures/settle';

/**
 * Word paragraphs are valid HTML (W-PDIV): a paragraph holding a drawing or a text box (which hold
 * blocks of their own) is a <div role="paragraph">, since a <p> cannot hold blocks. The console
 * guard fails the test on React's nesting warning.
 */
test('a paragraph holding a drawing or a text box is a div with the paragraph role', async ({ page }) => {
  await page.goto(`/harness.html?file=${encodeURIComponent('/samples/review.docx')}&theme=light`);
  await page.waitForFunction(() => window.__dp?.status === 'loaded', null, {
    timeout: 25_000,
  });
  await waitForStable(page);
  const markup = await page.evaluate(() => ({
    // Blocks inside a <p> paragraph: none.
    nested: document.querySelectorAll('p.dp-docx__p div, p.dp-docx__p p').length,
    holders: [...document.querySelectorAll('.dp-docx__page .dp-docx__p')]
      .filter((el) => el.querySelector('.dp-docx__drawing, .dp-docx__textbox'))
      .map((el) => ({ tag: el.tagName, role: el.getAttribute('role') })),
  }));
  expect(markup.nested).toBe(0);
  expect(markup.holders.length).toBeGreaterThan(0);
  for (const h of markup.holders) {
    expect(h.tag).toBe('DIV');
    expect(['paragraph', 'heading']).toContain(h.role);
  }
});
