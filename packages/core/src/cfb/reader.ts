/**
 * Compound File Binary (MS-CFB) reader: the container behind .doc/.xls/.ppt, Outlook .msg and
 * password-protected OOXML. Reads the directory and stream contents (regular and mini streams).
 * Every chain walk is bounded, so malformed files fail with an error instead of looping.
 */

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;
const MAX_SECTORS_WALKED = 1 << 22;

export interface CfbEntry {
  name: string;
  /** 1 = storage, 2 = stream, 5 = root. */
  type: number;
  startSector: number;
  size: number;
}

export interface Cfb {
  entries: CfbEntry[];
  /** Contents of the first stream with this name, or undefined. */
  stream: (name: string) => Uint8Array | undefined;
}

export function readCfb(bytes: Uint8Array): Cfb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512) throw new Error('CFB header is truncated');
  const sectorShift = view.getUint16(0x1e, true);
  if (sectorShift !== 9 && sectorShift !== 12) throw new Error(`Unexpected CFB sector shift ${sectorShift}`);
  const sectorSize = 1 << sectorShift;
  const miniShift = view.getUint16(0x20, true);
  const miniSize = 1 << (miniShift || 6);
  const firstDirSector = view.getUint32(0x30, true);
  const miniCutoff = view.getUint32(0x38, true) || 4096;
  const firstMiniFatSector = view.getUint32(0x3c, true);
  let difatSector = view.getUint32(0x44, true);
  const difatCount = view.getUint32(0x48, true);

  const sectorOffset = (n: number) => (n + 1) * sectorSize;
  const readU32 = (offset: number) => (offset >= 0 && offset + 4 <= bytes.length ? view.getUint32(offset, true) : FREE_SECT);

  // DIFAT: the sectors that hold the FAT.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = readU32(0x4c + i * 4);
    if (s === FREE_SECT || s === END_OF_CHAIN) break;
    fatSectors.push(s);
  }
  const perDifat = sectorSize / 4 - 1;
  const seenDifat = new Set<number>();
  for (let d = 0; d < difatCount && difatSector !== END_OF_CHAIN && difatSector !== FREE_SECT; d++) {
    if (seenDifat.has(difatSector)) throw new Error('CFB DIFAT chain loops');
    seenDifat.add(difatSector);
    const base = sectorOffset(difatSector);
    for (let i = 0; i < perDifat; i++) {
      const s = readU32(base + i * 4);
      if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
    }
    difatSector = readU32(base + perDifat * 4);
  }

  const perFat = sectorSize / 4;
  const nextSector = (n: number): number => {
    const fatSector = fatSectors[Math.floor(n / perFat)];
    return fatSector === undefined ? END_OF_CHAIN : readU32(sectorOffset(fatSector) + (n % perFat) * 4);
  };
  /** Sector numbers of a FAT chain. */
  const chain = (start: number, next: (n: number) => number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END_OF_CHAIN && s !== FREE_SECT; s = next(s)) {
      if (seen.has(s) || out.length > MAX_SECTORS_WALKED) throw new Error('CFB sector chain loops');
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  /** Concatenate a regular-sector chain, trimmed to `size`. */
  const readChain = (start: number, size: number): Uint8Array => {
    const sectors = chain(start, nextSector);
    const out = new Uint8Array(Math.min(size, sectors.length * sectorSize));
    sectors.forEach((s, i) => {
      const from = sectorOffset(s);
      const len = Math.min(sectorSize, out.length - i * sectorSize);
      if (len > 0) out.set(bytes.subarray(from, Math.min(from + len, bytes.length)), i * sectorSize);
    });
    return out;
  };

  // Directory: 128-byte entries along the directory chain.
  const entries: CfbEntry[] = [];
  for (const s of chain(firstDirSector, nextSector)) {
    const base = sectorOffset(s);
    for (let e = 0; e < sectorSize / 128; e++) {
      const off = base + e * 128;
      if (off + 128 > bytes.length) break;
      const type = bytes[off + 66]!;
      if (type === 0) continue;
      const nameLength = Math.min(view.getUint16(off + 64, true), 64);
      let name = '';
      for (let i = 0; i + 2 < nameLength; i += 2) name += String.fromCharCode(view.getUint16(off + i, true));
      // Version 3 files only use the low 32 bits of the size.
      const size = sectorShift === 9 ? view.getUint32(off + 120, true) : view.getUint32(off + 120, true) + view.getUint32(off + 124, true) * 2 ** 32;
      entries.push({ name, type, startSector: view.getUint32(off + 116, true), size });
    }
  }

  // Small streams live in the mini stream (held by the root entry), addressed through the mini FAT.
  let mini: { stream: Uint8Array; fat: Uint8Array } | undefined;
  const miniParts = () => {
    if (!mini) {
      const root = entries.find((e) => e.type === 5);
      mini = {
        stream: root ? readChain(root.startSector, root.size) : new Uint8Array(0),
        fat: readChain(firstMiniFatSector, Number.MAX_SAFE_INTEGER),
      };
    }
    return mini;
  };

  const stream = (name: string): Uint8Array | undefined => {
    const entry = entries.find((e) => e.type === 2 && e.name === name);
    if (!entry) return undefined;
    if (entry.size >= miniCutoff) return readChain(entry.startSector, entry.size);
    const { stream: ms, fat } = miniParts();
    const fatView = new DataView(fat.buffer, fat.byteOffset, fat.byteLength);
    const next = (n: number) => (n * 4 + 4 <= fat.length ? fatView.getUint32(n * 4, true) : END_OF_CHAIN);
    const out = new Uint8Array(entry.size);
    chain(entry.startSector, next).forEach((s, i) => {
      const len = Math.min(miniSize, out.length - i * miniSize);
      if (len > 0) out.set(ms.subarray(s * miniSize, s * miniSize + len), i * miniSize);
    });
    return out;
  };

  return { entries, stream };
}
