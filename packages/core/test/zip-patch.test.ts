import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readZip, readZipEntry, type ZipEntry } from '../src/zip/archive';
import { patchZip } from '../src/zip/patch';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

/** The raw local record bytes of an entry (header, compressed data, descriptor), as stored. */
function rawRecord(bytes: Uint8Array, entry: ZipEntry, all: ZipEntry[], cdOffset: number) {
  const next = all.map((e) => e.offset).filter((o) => o > entry.offset).sort((a, b) => a - b)[0] ?? cdOffset;
  return bytes.subarray(entry.offset, next);
}

/** Checks the patched archive: untouched entries byte-identical, changes applied, valid for fflate. */
function checkPatch(original: Uint8Array, changes: Map<string, Uint8Array | null>) {
  const before = readZip(original);
  const out = patchZip(original, changes);
  const after = readZip(out);
  const unzipped = unzipSync(out);
  for (const e of before.entries) {
    const change = changes.get(e.path);
    const moved = after.entries.find((a) => a.path === e.path);
    if (change === null) {
      expect(moved, e.path).toBeUndefined();
      continue;
    }
    expect(moved, e.path).toBeDefined();
    if (change) {
      expect(readZipEntry(out, moved!)).toEqual(change);
      expect(unzipped[e.path]).toEqual(change);
      expect(moved!.modified).toBe(e.modified);
    } else {
      expect(rawRecord(out, moved!, after.entries, after.centralDirectoryOffset), e.path).toEqual(rawRecord(original, e, before.entries, before.centralDirectoryOffset));
      if (!e.isDirectory) expect(unzipped[e.path]).toEqual(readZipEntry(original, e));
    }
  }
  for (const [path, data] of changes) if (data && !before.entries.some((e) => e.path === path)) expect(unzipped[path]).toEqual(data);
  // Order is kept; added entries come last.
  const kept = before.entries.filter((e) => changes.get(e.path) !== null).map((e) => e.path);
  expect(after.entries.map((e) => e.path).slice(0, kept.length)).toEqual(kept);
  return out;
}

describe('patchZip', () => {
  const sample = zipSync({ 'a.txt': strToU8('alpha'), 'dir/b.xml': strToU8('<b>' + 'x'.repeat(5000) + '</b>'), 'c.bin': new Uint8Array([1, 2, 3]) }, { level: 9 });

  it('returns the original bytes when nothing changes', () => {
    expect(patchZip(sample, new Map())).toBe(sample);
    expect(patchZip(sample, new Map([['missing.txt', null]]))).toBe(sample);
  });

  it('replaces, removes and adds entries and copies the rest byte for byte', () => {
    checkPatch(sample, new Map([['dir/b.xml', strToU8('<b>new</b>')]]));
    checkPatch(sample, new Map([['a.txt', null]]));
    checkPatch(sample, new Map([['new/ü.txt', strToU8('added')], ['c.bin', new Uint8Array(0)]]));
  });

  it('stores new entries uncompressed on request', () => {
    const out = patchZip(sample, new Map([['a.txt', strToU8('stored')]]), { store: true });
    const entry = readZip(out).entries.find((e) => e.path === 'a.txt')!;
    expect(entry.method).toBe(0);
    expect(strFromU8(readZipEntry(out, entry))).toBe('stored');
  });

  it('keeps the archive comment', () => {
    const withComment = new Uint8Array(sample.length + 5);
    withComment.set(sample);
    const v = new DataView(withComment.buffer);
    const eocd = readZip(sample).endOffset;
    v.setUint16(eocd + 20, 5, true);
    withComment.set(strToU8('hello'), sample.length);
    const out = patchZip(withComment, new Map([['a.txt', strToU8('z')]]));
    expect(readZip(out).comment).toBe('hello');
  });

  it('patches generated Office files so they still parse', async () => {
    const xlsx: Uint8Array = await buildSampleXlsx();
    const docx: Uint8Array = await buildSampleDocx();
    for (const file of [xlsx, docx]) {
      const first = readZip(file).entries.find((e) => e.path.endsWith('.rels'))!;
      checkPatch(file, new Map([[first.path, readZipEntry(file, first)]]));
    }
  });
});

const root = join(import.meta.dirname, '../../..');
const manifestPath = join(root, 'corpus/manifest.json');
const corpus = existsSync(manifestPath)
  ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Array<{ file: string; format: string; tier: string; password?: string }> }).files.filter(
      (f) => ['docx', 'xlsx', 'pptx'].includes(f.format) && f.tier !== 'robustness' && !f.password && existsSync(join(root, 'corpus/files', f.file)),
    )
  : [];

describe.skipIf(!corpus.length)('patchZip on the corpus', () => {
  it.each(corpus.map((f) => [f.file] as const))('%s: rewriting one part keeps every other part byte-identical', (file) => {
    const bytes = new Uint8Array(readFileSync(join(root, 'corpus/files', file)));
    let archive;
    try {
      archive = readZip(bytes);
    } catch {
      return; // not a ZIP (e.g. an encrypted OLE file); nothing to patch
    }
    if (archive.entries.some((e) => e.zip64 || e.encrypted)) return;
    const target = archive.entries.find((e) => e.path === '[Content_Types].xml');
    if (!target) return;
    checkPatch(bytes, new Map([[target.path, readZipEntry(bytes, target)], ['customXml/anypreview-test.xml', strToU8('<x/>')]]));
  });
});
