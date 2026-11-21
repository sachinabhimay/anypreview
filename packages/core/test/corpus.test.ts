import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect, parseDocx, parsePptx, parseXlsx } from '../src';

/**
 * Parses every downloaded corpus file (run `npm run corpus:fetch` first; skipped otherwise).
 * Well-formed files must be detected correctly and parse without throwing; fuzzed / malformed
 * files may be rejected, but only with a clean Error, never a hang or a non-Error throw.
 */
const root = join(import.meta.dirname, '../../..');
const manifest = JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as {
  files: Array<{ file: string; format: string; tier: string }>;
};
const files = manifest.files.filter((f) => existsSync(join(root, 'corpus/files', f.file)));

const PARSERS: Record<string, ((b: Uint8Array) => unknown) | undefined> = {
  docx: parseDocx,
  xlsx: parseXlsx,
  pptx: parsePptx,
};

describe.skipIf(!files.length)('real-world corpus', () => {
  it.each(files.map((f) => [f.file, f] as const))('%s', (_name, f) => {
    const bytes = new Uint8Array(readFileSync(join(root, 'corpus/files', f.file)));
    const detection = detect({ bytes, fileName: f.file });
    const parse = PARSERS[f.format];

    if (f.tier === 'robustness') {
      try {
        parse?.(bytes);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
      return;
    }

    expect(detection.kind).toBe(f.format);
    if (parse) expect(() => parse(bytes)).not.toThrow();
  });
});
