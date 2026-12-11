import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect } from '../src';

// Real files produced by apps/demo/scripts/make-samples.mjs (some via macOS textutil/sips).
const dir = join(import.meta.dirname, '../../../apps/demo/public/samples');
const expected: Record<string, [kind: string, ext: string]> = {
  'report.pdf': ['pdf', 'pdf'],
  'landscape.png': ['image', 'png'],
  'photo.jpg': ['image', 'jpg'],
  'animation-frame.gif': ['image', 'gif'],
  'scan.tiff': ['image', 'tiff'],
  'iphone.heic': ['image', 'heic'],
  'modern.avif': ['image', 'avif'],
  'bitmap.bmp': ['image', 'bmp'],
  'diagram.svg': ['svg', 'svg'],
  'report.docx': ['docx', 'docx'],
  'legacy.doc': ['doc', 'doc'],
  'report.doc': ['doc', 'doc'],
  'slides.ppt': ['ppt', 'ppt'],
  'budget.xls': ['xls', 'xls'],
  'open.odt': ['odt', 'odt'],
  'rich.rtf': ['rtf', 'rtf'],
  'textutil.rtf': ['rtf', 'rtf'],
  'budget.xlsx': ['xlsx', 'xlsx'],
  'slides.pptx': ['pptx', 'pptx'],
  'tone.wav': ['audio', 'wav'],
  'people.csv': ['csv', 'csv'],
  'prices-semicolon.csv': ['csv', 'csv'],
  'inventory.tsv': ['tsv', 'tsv'],
  'page.html': ['html', 'html'],
  'README.md': ['markdown', 'md'],
  'data.json': ['json', 'json'],
  'feed.xml': ['xml', 'xml'],
  'notes.txt': ['text', 'txt'],
};

describe.skipIf(!existsSync(dir))('real sample files', () => {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f in expected) : [];
  it.each(files)('%s is detected from its bytes alone', (file) => {
    const [kind, ext] = expected[file]!;
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    const r = detect({ bytes });
    expect(r.kind).toBe(kind);
    // Text formats without a name can only be identified by kind, not by extension.
    if (!['markdown', 'text'].includes(kind)) expect(r.ext).toBe(ext);
  });
});
