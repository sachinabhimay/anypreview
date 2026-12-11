import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect } from '../src';
import { readCfb } from '../src/cfb/reader';
import { inspectWord } from '../src/legacy/inspect';
import { ByteReader, LegacyReadError, Problems, StepLimit, checkLength } from '../src/legacy/reader';
import { biffRecords, children, ContinuedReader, findChild, isContainer, readRecordHeader, records, walkRecords } from '../src/legacy/records';
import { codePageForLcid, decodeCodePage, decodeCp1252, decodeUtf16le, readChars, readXLUnicodeString } from '../src/legacy/strings';

const u8 = (...b: number[]) => new Uint8Array(b);
const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
/** An MS-PPT/OfficeArt record. */
const rec = (ver: number, inst: number, type: number, data: number[]) => [...le16(ver | (inst << 4)), ...le16(type), ...le32(data.length), ...data];
/** A BIFF record. */
const biff = (type: number, data: number[]) => [...le16(type), ...le16(data.length), ...data];

/**
 * A CFB (v3, 512-byte sectors) with regular-sector streams. Streams are padded to 4096 bytes so they
 * stay out of the mini stream. `tweak` edits the finished bytes, for hostile variants.
 */
function cfbFile(streams: Record<string, Uint8Array>, tweak?: (b: Uint8Array, view: DataView, layout: { start: Record<string, number> }) => void): Uint8Array {
  const S = 512;
  const names = Object.keys(streams);
  const padded = names.map((n) => {
    const b = streams[n]!;
    const out = new Uint8Array(Math.max(4096, Math.ceil(b.length / S) * S));
    out.set(b);
    return { name: n, bytes: out, size: Math.max(4096, b.length) };
  });
  // Sector 0: FAT; sector 1: directory; then the streams.
  const start: Record<string, number> = {};
  let next = 2;
  for (const p of padded) {
    start[p.name] = next;
    next += p.bytes.length / S;
  }
  const out = new Uint8Array((next + 1) * S);
  const view = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(0x18, 0x3e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, 1, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, 0xfffffffe, true);
  view.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i === 0 ? 0 : 0xffffffff, true);
  const fat = (n: number, v: number) => view.setUint32(S + n * 4, v, true);
  for (let i = 0; i < 128; i++) fat(i, 0xffffffff);
  fat(0, 0xfffffffd);
  fat(1, 0xfffffffe);
  for (const p of padded) {
    const first = start[p.name]!;
    const count = p.bytes.length / S;
    for (let i = 0; i < count; i++) fat(first + i, i === count - 1 ? 0xfffffffe : first + i + 1);
    out.set(p.bytes, (first + 1) * S);
  }
  const entry = (index: number, name: string, type: number, right: number, child: number, sector: number, size: number) => {
    const off = 2 * S + index * 128;
    for (let i = 0; i < name.length; i++) view.setUint16(off + i * 2, name.charCodeAt(i), true);
    view.setUint16(off + 64, (name.length + 1) * 2, true);
    out[off + 66] = type;
    view.setUint32(off + 68, 0xffffffff, true);
    view.setUint32(off + 72, right, true);
    view.setUint32(off + 76, child, true);
    view.setUint32(off + 116, sector, true);
    view.setUint32(off + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 0xffffffff, names.length ? 1 : 0xffffffff, 0xfffffffe, 0);
  padded.forEach((p, i) => entry(i + 1, p.name, 2, i + 1 < padded.length ? i + 2 : 0xffffffff, 0xffffffff, start[p.name]!, p.size));
  tweak?.(out, view, { start });
  return out;
}

describe('ByteReader', () => {
  it('reads little-endian values and moves forward', () => {
    const r = new ByteReader(u8(1, 0x34, 0x12, 0x78, 0x56, 0x34, 0x12, 0xff, 0xff));
    expect(r.u8()).toBe(1);
    expect(r.u16()).toBe(0x1234);
    expect(r.u32()).toBe(0x12345678);
    expect(r.i16()).toBe(-1);
    expect(r.remaining).toBe(0);
  });

  it('throws LegacyReadError for reads outside its window, never a RangeError', () => {
    const r = new ByteReader(u8(1, 2, 3, 4), 1, 3);
    expect(r.u16()).toBe(0x0302);
    expect(() => r.u8()).toThrow(LegacyReadError);
    expect(() => r.u8At(0)).toThrow(LegacyReadError);
    expect(() => r.u32At(1)).toThrow(LegacyReadError);
    expect(() => r.bytesAt(2, -1)).toThrow(LegacyReadError);
    expect(() => r.skip(Number.NaN)).toThrow(LegacyReadError);
    expect(() => r.sub(2, 5)).toThrow(LegacyReadError);
    expect(() => new ByteReader(u8(1), 0, 9)).toThrow(LegacyReadError);
    expect(r.seek(3).remaining).toBe(0);
  });

  it('gives sub-readers their own window over the same bytes', () => {
    const r = new ByteReader(u8(0, 1, 2, 3, 4, 5));
    const s = r.sub(2, 2);
    expect([s.u8(), s.u8()]).toEqual([2, 3]);
    expect(() => s.u8()).toThrow(LegacyReadError);
  });

  it('limits steps and checks lengths before allocating', () => {
    const limit = new StepLimit(2, 'pieces');
    limit.step();
    limit.step();
    expect(() => limit.step()).toThrow('More than 2 pieces');
    expect(checkLength(10, 10)).toBe(10);
    expect(() => checkLength(11, 10)).toThrow(LegacyReadError);
    expect(() => checkLength(-1, 10)).toThrow(LegacyReadError);
  });

  it('records a failing part as a problem and carries on', () => {
    const problems = new Problems();
    expect(problems.guard<number | string>('piece table', () => new ByteReader(u8()).u32(), 'fallback')).toBe('fallback');
    expect(problems.guard('text', () => 'ok', 'fallback')).toBe('ok');
    expect(problems.list).toEqual([{ part: 'piece table', message: expect.stringContaining('outside') }]);
  });
});

describe('MS-PPT / OfficeArt records', () => {
  const file = u8(...rec(0xf, 0, 0x03e8, [...rec(0, 0, 0x03e9, [1, 2]), ...rec(0xf, 3, 0x0ff0, rec(0, 5, 0x0fa0, [0x41, 0]))]), ...rec(0, 0, 0x0fa8, [0x42]));

  it('reads headers: version, instance, type and length', () => {
    const h = readRecordHeader(new ByteReader(file));
    expect(h).toMatchObject({ recVer: 0xf, recInstance: 0, recType: 0x03e8, dataStart: 8 });
    expect(isContainer(h)).toBe(true);
  });

  it('lists top-level records, children and a child by type', () => {
    const r = new ByteReader(file);
    const top = [...records(r)];
    expect(top.map((h) => h.recType)).toEqual([0x03e8, 0x0fa8]);
    expect([...children(r, top[0]!)].map((h) => h.recType)).toEqual([0x03e9, 0x0ff0]);
    expect(findChild(r, top[0]!, 0x0ff0, 3)?.recInstance).toBe(3);
    expect(findChild(r, top[0]!, 0x0ff0, 4)).toBeUndefined();
  });

  it('walks nested containers depth first', () => {
    const walked = [...walkRecords(new ByteReader(file))].map(({ header, depth }) => [header.recType, depth]);
    expect(walked).toEqual([
      [0x03e8, 0],
      [0x03e9, 1],
      [0x0ff0, 1],
      [0x0fa0, 2],
      [0x0fa8, 0],
    ]);
  });

  it('refuses a record longer than its container', () => {
    const bad = u8(...rec(0, 0, 0x0fa0, [1, 2, 3]));
    bad[4] = 0xff; // recLen 255
    expect(() => [...records(new ByteReader(bad))]).toThrow(LegacyReadError);
  });

  it('stops hostile nesting and record counts', () => {
    let deep: number[] = rec(0, 0, 1, []);
    for (let i = 0; i < 100; i++) deep = rec(0xf, 0, 2, deep);
    expect(() => [...walkRecords(new ByteReader(u8(...deep)))]).toThrow(/nest deeper/);
    const many = u8(...Array.from({ length: 50 }, () => rec(0, 0, 1, [])).flat());
    expect(() => [...records(new ByteReader(many), new StepLimit(10))]).toThrow(/More than 10/);
  });
});

describe('BIFF records', () => {
  it('reads type and size, and attaches CONTINUE records when asked', () => {
    const bytes = u8(...biff(0x0809, [0, 6]), ...biff(0x00fc, [1, 2]), ...biff(0x003c, [3]), ...biff(0x000a, []));
    expect([...biffRecords(new ByteReader(bytes))].map((r) => r.type)).toEqual([0x0809, 0x00fc, 0x003c, 0x000a]);
    const joined = [...biffRecords(new ByteReader(bytes), { continues: true })];
    expect(joined.map((r) => r.type)).toEqual([0x0809, 0x00fc, 0x000a]);
    expect([...joined[1]!.continues[0]!]).toEqual([3]);
  });

  it('refuses a record that runs past the stream', () => {
    expect(() => [...biffRecords(new ByteReader(u8(0x09, 0x08, 0x10, 0x00, 1, 2)))]).toThrow(LegacyReadError);
  });

  it('reads a string across CONTINUE records, restarting its flags byte at each boundary', () => {
    // "ab" compressed, then a CONTINUE whose flags byte switches to UTF-16 for "€d".
    const record = { data: u8(0x61, 0x62), continues: [u8(0x01, 0xac, 0x20, 0x64, 0x00)] };
    expect(new ContinuedReader(record).string(4, false)).toBe('ab€d');
    // A u16 split over the boundary still reads.
    const split = new ContinuedReader({ data: u8(0x34), continues: [u8(0x12)] });
    expect(split.u16()).toBe(0x1234);
    expect(split.atEnd).toBe(true);
    expect(() => new ContinuedReader({ data: u8(0x61), continues: [] }).string(3, false)).toThrow(LegacyReadError);
  });
});

describe('strings', () => {
  it('decodes Windows-1252, including 0x80–0x9F', () => {
    expect(decodeCp1252(u8(0x80, 0x93, 0x41, 0x94, 0xe9))).toBe('€“A”é');
    expect(decodeCodePage(u8(0x80))).toBe('€');
  });

  it('decodes other code pages, falling back to Windows-1252 for unknown ones', () => {
    expect(decodeCodePage(u8(0xcf, 0xf0, 0xe8), 1251)).toBe('При');
    expect(decodeCodePage(u8(0x80), 99999)).toBe('€');
  });

  it('decodes UTF-16LE, dropping an odd trailing byte', () => {
    expect(decodeUtf16le(u8(0x48, 0, 0x69, 0, 0x3d, 0xd8, 0x00, 0xde, 0x21))).toBe('Hi😀');
    expect(decodeUtf16le(new Uint8Array(40000).fill(0x41).map((v, i) => (i % 2 ? 0 : v)))).toHaveLength(20000);
  });

  it('maps Windows language ids to code pages', () => {
    expect(codePageForLcid(0x0409)).toBe(1252);
    expect(codePageForLcid(0x0419)).toBe(1251);
    expect(codePageForLcid(0x0411)).toBe(932);
    expect(codePageForLcid(0x0804)).toBe(936);
    expect(codePageForLcid(0x0404)).toBe(950);
    expect(codePageForLcid(0x0c1a)).toBe(1251);
    expect(codePageForLcid(0x041a)).toBe(1250);
  });

  it('reads counted strings with bounds checks', () => {
    expect(readChars(new ByteReader(u8(0x41, 0x80)), 2, false)).toBe('A€');
    expect(readChars(new ByteReader(u8(0x41, 0, 0x42, 0)), 2, true)).toBe('AB');
    expect(() => readChars(new ByteReader(u8(0x41)), 2, true)).toThrow(LegacyReadError);
    expect(readXLUnicodeString(new ByteReader(u8(2, 0, 0x41, 0xe9)), 1)).toBe('Aé');
    expect(readXLUnicodeString(new ByteReader(u8(1, 0, 1, 0x3a9 & 0xff, 0x03)), 2)).toBe('Ω');
    expect(() => readXLUnicodeString(new ByteReader(u8(200, 0, 0x41)), 1)).toThrow(LegacyReadError);
  });
});

describe('legacy version and encryption detection', () => {
  const fib = (wIdent: number, nFib: number, flags = 0) => u8(...le16(wIdent), ...le16(nFib), 0, 0, 0, 0, 0, 0, ...le16(flags), ...new Array(20).fill(0));

  it('reads the Word FIB', () => {
    expect(inspectWord(fib(0xa5ec, 0xc1))).toEqual({});
    expect(inspectWord(fib(0xa5ec, 0xc1, 0x0100))).toEqual({ encrypted: true });
    expect(inspectWord(fib(0xa5dc, 104))).toMatchObject({ unsupportedVersion: 'Word 6/95' });
    expect(inspectWord(fib(0xa5dc, 101))).toMatchObject({ unsupportedVersion: 'Word 6/95' });
    expect(inspectWord(u8(1, 2))).toEqual({});
  });

  it('names old versions and encryption in detect()', () => {
    expect(detect({ bytes: cfbFile({ WordDocument: fib(0xa5ec, 0xc1), '1Table': u8() }) })).toMatchObject({ kind: 'doc', confidence: 'certain' });
    expect(detect({ bytes: cfbFile({ WordDocument: fib(0xa5ec, 0xc1, 0x0100) }) })).toMatchObject({ kind: 'doc', encrypted: true });
    expect(detect({ bytes: cfbFile({ WordDocument: fib(0xa5dc, 104) }) })).toMatchObject({ kind: 'doc', unsupportedVersion: 'Word 6/95' });

    const bof = (vers: number) => biff(0x0809, [...le16(vers), ...le16(5), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(detect({ bytes: cfbFile({ Workbook: u8(...bof(0x0600), ...biff(0x000a, [])) }) }).unsupportedVersion).toBeUndefined();
    expect(detect({ bytes: cfbFile({ Workbook: u8(...bof(0x0600), ...biff(0x002f, [1, 0]), ...biff(0x000a, [])) }) })).toMatchObject({ kind: 'xls', encrypted: true });
    expect(detect({ bytes: cfbFile({ Workbook: u8(...bof(0x0500)) }) })).toMatchObject({ kind: 'xls', unsupportedVersion: 'Excel 5/95' });
    expect(detect({ bytes: cfbFile({ Book: u8(...bof(0x0500)) }) })).toMatchObject({ kind: 'xls', unsupportedVersion: 'Excel 5/95' });

    expect(detect({ bytes: cfbFile({ PP40: u8(1) }) })).toMatchObject({ kind: 'ppt', unsupportedVersion: 'PowerPoint 95' });
    expect(detect({ bytes: cfbFile({ 'PowerPoint Document': u8(1), EncryptedSummary: u8(1) }) })).toMatchObject({ kind: 'ppt', encrypted: true });
  });
});

describe('CFB reader against hostile files', () => {
  const text = new TextEncoder().encode('hello '.repeat(1000));

  it('reads streams from the test writer', () => {
    const c = readCfb(cfbFile({ A: text, B: u8(1, 2, 3) }));
    expect(c.entries.map((e) => e.path)).toEqual(['', 'A', 'B']);
    expect(new TextDecoder().decode(c.streamAt('A'))).toBe('hello '.repeat(1000));
  });

  it('throws on a sector chain that loops', () => {
    const file = cfbFile({ A: text }, (_b, view, { start }) => view.setUint32(512 + (start.A! + 3) * 4, start.A!, true));
    expect(() => readCfb(file).streamAt('A')).toThrow(/loops/);
  });

  it('never returns more than the chain holds, whatever size is claimed', () => {
    const file = cfbFile({ A: text }, (_b, view) => view.setUint32(2 * 512 + 128 + 120, 0x7fffffff, true));
    const a = readCfb(file).streamAt('A')!;
    expect(a.length).toBeLessThanOrEqual(file.length);
  });

  it('stops a chain at a sector outside the file', () => {
    const file = cfbFile({ A: text }, (_b, view, { start }) => view.setUint32(512 + (start.A! + 1) * 4, 0x00ffffff, true));
    expect(readCfb(file).streamAt('A')!.length).toBe(1024);
  });

  it('ignores a header that claims a huge mini stream cutoff', () => {
    const file = cfbFile({ A: text }, (_b, view) => view.setUint32(0x38, 0xffffffff, true));
    expect(readCfb(file).streamAt('A')!.length).toBe(text.length);
  });

  it('reads small streams from the mini stream and bounds a bad mini chain', () => {
    // Root's mini stream (one regular sector) holds a 100-byte stream in mini sectors 0 and 1.
    const file = cfbFile({ M: u8() }, (b, view, { start }) => {
      const S = 512;
      const sector = start.M!; // reuse M's first data sector as the mini stream
      for (let i = 0; i < 100; i++) b[(sector + 1) * S + i] = i;
      // Mini FAT in the next sector: 0 -> 1 -> end.
      const miniFat = sector + 1;
      view.setUint32(0x3c, miniFat, true);
      view.setUint32(S + miniFat * 4, 0xfffffffe, true);
      view.setUint32((miniFat + 1) * S, 1, true);
      view.setUint32((miniFat + 1) * S + 4, 0xfffffffe, true);
      // Root entry: the mini stream starts at `sector`, 512 bytes.
      view.setUint32(2 * S + 116, sector, true);
      view.setUint32(2 * S + 120, 512, true);
      view.setUint32(S + sector * 4, 0xfffffffe, true);
      // M: 100 bytes from mini sector 0.
      view.setUint32(2 * S + 128 + 116, 0, true);
      view.setUint32(2 * S + 128 + 120, 100, true);
    });
    const m = readCfb(file).streamAt('M')!;
    expect([...m.subarray(0, 5)]).toEqual([0, 1, 2, 3, 4]);
    expect(m.length).toBe(100);
  });

  it('walks a degenerate directory tree without recursion', () => {
    // 3000 directory entries, each the left sibling of the one before: a 3000-deep tree.
    const S = 512;
    const n = 3000;
    const dirSectors = Math.ceil((n + 1) / 4);
    const fatSectors = Math.ceil((dirSectors + 2) / 128) + 1;
    const total = 1 + fatSectors + dirSectors;
    const file = new Uint8Array(total * S);
    const view = new DataView(file.buffer);
    file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    view.setUint16(0x1e, 9, true);
    view.setUint32(0x30, fatSectors, true);
    view.setUint32(0x3c, 0xfffffffe, true);
    view.setUint32(0x44, 0xfffffffe, true);
    for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i < fatSectors ? i : 0xffffffff, true);
    for (let i = 0; i < fatSectors * 128; i++) view.setUint32(S + i * 4, 0xffffffff, true);
    for (let i = 0; i < dirSectors; i++) view.setUint32(S + (fatSectors + i) * 4, i === dirSectors - 1 ? 0xfffffffe : fatSectors + i + 1, true);
    for (let id = 0; id <= n; id++) {
      const off = (fatSectors + 1) * S + id * 128;
      const name = id === 0 ? 'R' : `s${id}`;
      for (let i = 0; i < name.length; i++) view.setUint16(off + i * 2, name.charCodeAt(i), true);
      view.setUint16(off + 64, (name.length + 1) * 2, true);
      file[off + 66] = id === 0 ? 5 : 2;
      view.setUint32(off + 68, id > 0 && id < n ? id + 1 : 0xffffffff, true);
      view.setUint32(off + 72, 0xffffffff, true);
      view.setUint32(off + 76, id === 0 ? 1 : 0xffffffff, true);
    }
    const c = readCfb(file);
    expect(c.children('')).toHaveLength(n);
    expect(c.children('')[0]!.name).toBe(`s${n}`);
  });

  it('is never fooled into an uncaught non-Error by bit flips', () => {
    const base = cfbFile({ WordDocument: text, '1Table': text });
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    for (let i = 0; i < 300; i++) {
      const b = base.slice(0, 512 + Math.floor(rand() * (base.length - 512)));
      for (let k = 0; k < 8; k++) {
        const at = Math.floor(rand() * b.length);
        b[at] = b[at]! ^ (1 << Math.floor(rand() * 8));
      }
      try {
        const c = readCfb(b);
        for (const e of c.entries) if (e.type === 2) c.streamAt(e.path);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
      expect(() => detect({ bytes: b })).not.toThrow();
    }
  });
});

// Corpus files (run `npm run corpus:fetch`): old versions and encrypted files are named.
const root = join(import.meta.dirname, '../../..');
const corpus = (f: string) => join(root, 'corpus/files/poi', f);
const CORPUS_EXPECT: Array<[string, Record<string, unknown>]> = [
  ['Word6.doc', { kind: 'doc', unsupportedVersion: 'Word 6/95' }],
  ['Word95.doc', { kind: 'doc', unsupportedVersion: 'Word 6/95' }],
  ['PasswordProtected.doc', { kind: 'doc', encrypted: true }],
  ['password_tika_binaryrc4.doc', { kind: 'doc', encrypted: true }],
  ['SampleDoc.doc', { kind: 'doc', encrypted: undefined, unsupportedVersion: undefined }],
  ['pp40only.ppt', { kind: 'ppt', unsupportedVersion: 'PowerPoint 95' }],
  ['Password_Protected-hello.ppt', { kind: 'ppt', encrypted: true }],
  ['SampleShow.ppt', { kind: 'ppt', encrypted: undefined }],
  ['testEXCEL_95.xls', { kind: 'xls', unsupportedVersion: 'Excel 5/95' }],
  ['password.xls', { kind: 'xls', encrypted: true }],
  ['xor-encryption-abc.xls', { kind: 'xls', encrypted: true }],
  ['SampleSS.xls', { kind: 'xls', encrypted: undefined, unsupportedVersion: undefined }],
];
describe.skipIf(!existsSync(corpus('SampleDoc.doc')))('legacy corpus detection', () => {
  it.each(CORPUS_EXPECT)('%s', (file, expected) => {
    const d = detect({ bytes: new Uint8Array(readFileSync(corpus(file))), fileName: file });
    expect({ kind: d.kind, encrypted: d.encrypted, unsupportedVersion: d.unsupportedVersion }).toMatchObject(expected);
  });
});
