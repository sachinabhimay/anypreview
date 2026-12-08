/** PDF text extraction with pdf.js: each page's text as its text layer draws it. No page is drawn. */
import { getDocument } from 'pdfjs-dist';
import type { PdfOptions } from './types';
import { assetUrls, getWorker, pageSearchText } from './renderers/pdf/worker';

export async function pdfPageTexts(bytes: Uint8Array, pdf: PdfOptions | undefined, password: string | undefined): Promise<string[]> {
  // pdf.js transfers the buffer to its worker: copy so the caller's bytes stay usable.
  const task = getDocument({ worker: getWorker(pdf), password, ...assetUrls(pdf?.assetsUrl), data: bytes.slice() });
  try {
    // Destroyed in `finally` also when opening fails (wrong password, damaged file).
    const doc = await task.promise;
    const texts: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      texts.push(pageSearchText(await page.getTextContent()));
      page.cleanup();
    }
    return texts;
  } finally {
    await task.destroy();
  }
}
