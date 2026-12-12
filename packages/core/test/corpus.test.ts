import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decodeTiffPage,
  decryptOffice,
  detect,
  metafileToSvg,
  parseDoc,
  parseOdp,
  parseOds,
  parseOdt,
  readTiff,
  parseDocx,
  parseEmail,
  parsePpt,
  parsePptx,
  parseXls,
  parseXlsx,
  WrongPasswordError,
} from '../src';

/**
 * Parses every downloaded corpus file (run `npm run corpus:fetch` first; skipped otherwise).
 * Well-formed files must be detected correctly and parse without throwing; fuzzed / malformed
 * files may be rejected, but only with a clean Error, never a hang or a non-Error throw.
 */
const root = join(import.meta.dirname, '../../..');
const manifest = JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as {
  files: Array<{ file: string; format: string; tier: string; password?: string }>;
};
const files = manifest.files.filter((f) => existsSync(join(root, 'corpus/files', f.file)));

const PARSERS: Record<string, ((b: Uint8Array) => unknown) | undefined> = {
  docx: parseDocx,
  doc: parseDoc,
  xlsx: parseXlsx,
  pptx: parsePptx,
  ppt: parsePpt,
  xls: parseXls,
  email: parseEmail,
  emf: metafileToSvg,
  wmf: metafileToSvg,
  tiff: (b: Uint8Array) => readTiff(b).pages.map((p) => decodeTiffPage(b, p)),
  odt: parseOdt,
  ods: parseOds,
  odp: parseOdp,
};

/** Formats that detect as a broader kind. */
const KIND: Record<string, string> = { emf: 'image', wmf: 'image', tiff: 'image' };

describe.skipIf(!files.length)('real-world corpus', () => {
  it.each(files.map((f) => [f.file, f] as const))('%s', async (_name, f) => {
    let bytes: Uint8Array = new Uint8Array(readFileSync(join(root, 'corpus/files', f.file)));
    if (f.password) {
      // Password-protected: detected as encrypted, refused with a wrong password, readable with the right one.
      expect(detect({ bytes, fileName: f.file }).encrypted).toBe(true);
      await expect(decryptOffice(bytes, 'not the password')).rejects.toBeInstanceOf(WrongPasswordError);
      bytes = await decryptOffice(bytes, f.password);
    }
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

    expect(detection.kind).toBe(KIND[f.format] ?? f.format);
    // A file the viewer won't open (protected without a password here, or an older version) its parser refuses too.
    if (parse && (detection.encrypted || detection.unsupportedVersion)) expect(() => parse(bytes)).toThrow();
    else if (parse) expect(() => parse(bytes)).not.toThrow();
  });
});
