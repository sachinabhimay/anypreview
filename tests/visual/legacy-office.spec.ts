import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/test';

/**
 * 97–2003 Office files (LEG0): older versions and password-protected files are named instead of
 * being shown as broken documents (spec docs/specs/legacy-office.spec.md §5). Corpus files: run
 * `npm run corpus:fetch` first.
 */

const root = join(import.meta.dirname, '../..');

const CASES: Array<[file: string, message: string]> = [
  ['Word95.doc', 'This is a Word 6/95 document; only Word 97 and later are supported.'],
  ['PasswordProtected.doc', "This file is password-protected; opening protected .doc files isn't supported yet."],
  ['testEXCEL_95.xls', 'This is an Excel 5/95 workbook; only Excel 97 and later are supported.'],
  ['password.xls', "This file is password-protected; opening protected .xls files isn't supported yet."],
  ['pp40only.ppt', 'This is a PowerPoint 95 presentation; only PowerPoint 97 and later are supported.'],
  ['Password_Protected-hello.ppt', "This file is password-protected; opening protected .ppt files isn't supported yet."],
];

for (const [file, message] of CASES) {
  test(`${file}: the viewer says why it can't show the file`, async ({ page }) => {
    test.skip(!existsSync(join(root, 'corpus/files/poi', file)), 'corpus not downloaded');
    await page.goto(`/harness.html?file=${encodeURIComponent(`/corpus/poi/${file}`)}&theme=light`);
    await page.waitForFunction(() => window.__dp?.status !== 'loading', null, { timeout: 30_000 });
    await expect(page.locator('.dp-message strong')).toHaveText(message);
  });
}
