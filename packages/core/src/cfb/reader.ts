/**
 * Compound File Binary (MS-CFB) reader: the container behind .doc/.xls/.ppt, Outlook .msg and
 * password-protected OOXML. Reads the directory and stream contents (regular and mini streams).
 * Every chain walk is bounded, so malformed files fail with an error instead of looping:
 * - a chain that revisits a sector throws; a chain stops at a sector outside the file, or once it
 *   covers the stream's size, so a stream is never larger than the file;
 * - sizes are trusted only up to what the chain holds (no allocation from a claimed size alone);
 * - the mini stream cutoff is the specified 4096 whatever the header says;
 * - the directory tree is walked without recursion, so a degenerate tree can't overflow the stack.
 */

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;
const MAX_SECTORS_WALKED = 1 << 22;

export interface CfbEntry {
  name: string;
  /** Path from the root, e.g. "__attach_version1.0_#00000000/__substg1.0_3701000D". */
  path: string;
  /** 1 = storage, 2 = stream, 5 = root. */
  type: number;
  startSector: number;
  size: number;
}

export interface Cfb {
  entries: CfbEntry[];
  /** Contents of a stream by path ("storage/stream"), or of the first stream with that name. */
  stream: (nameOrPath: string) => Uint8Array | undefined;
  /** Contents of the stream at exactly this path (a bare name means a top-level stream). */
  streamAt: (path: string) => Uint8Array | undefined;
  /** Direct children of a storage ("" for the root). */
  children: (path: string) => CfbEntry[];
}

export function readCfb(bytes: Uint8Array): Cfb {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512) throw new Error('CFB header is truncated');
  const sectorShift = view.getUint16(0x1e, true);
  if (sectorShift !== 9 && sectorShift !== 12) throw new Error(`Unexpected CFB sector shift ${sectorShift}`);
  const sectorSize = 1 << sectorShift;
  // MS-CFB fixes mini sectors at 64 bytes.
  const miniSize = 64;
  const firstDirSector = view.getUint32(0x30, true);
  // MS-CFB fixes the cutoff at 4096; a header claiming more would put huge streams in the mini stream.
  const miniCutoff = 4096;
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
  /**
   * Sector numbers of a FAT chain: stops at the end of chain, at a sector `exists` rejects (outside
   * the file) and after `max` sectors; throws if the chain loops.
   */
  const chain = (start: number, next: (n: number) => number, exists: (n: number) => boolean, max = MAX_SECTORS_WALKED): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END_OF_CHAIN && s !== FREE_SECT && out.length < max && exists(s); s = next(s)) {
      if (seen.has(s) || out.length >= MAX_SECTORS_WALKED) throw new Error('CFB sector chain loops');
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const inFile = (n: number) => sectorOffset(n) < bytes.length;
  /** Concatenate a regular-sector chain, trimmed to `size` (and to what the chain holds). */
  const readChain = (start: number, size: number): Uint8Array => {
    const sectors = chain(start, nextSector, inFile, Math.ceil(Math.min(size, bytes.length) / sectorSize));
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
  // Raw directory slots by stream id, with their red-black tree links.
  const slots: Array<{ entry?: CfbEntry; left: number; right: number; child: number }> = [];
  for (const s of chain(firstDirSector, nextSector, inFile)) {
    const base = sectorOffset(s);
    for (let e = 0; e < sectorSize / 128; e++) {
      const off = base + e * 128;
      if (off + 128 > bytes.length) break;
      const type = bytes[off + 66]!;
      const slot = { left: view.getUint32(off + 68, true), right: view.getUint32(off + 72, true), child: view.getUint32(off + 76, true) } as (typeof slots)[number];
      slots.push(slot);
      if (type === 0) continue;
      const nameLength = Math.min(view.getUint16(off + 64, true), 64);
      let name = '';
      for (let i = 0; i + 2 < nameLength; i += 2) name += String.fromCharCode(view.getUint16(off + i, true));
      // Version 3 files only use the low 32 bits of the size.
      const size = sectorShift === 9 ? view.getUint32(off + 120, true) : view.getUint32(off + 120, true) + view.getUint32(off + 124, true) * 2 ** 32;
      slot.entry = { name, path: name, type, startSector: view.getUint32(off + 116, true), size };
      entries.push(slot.entry);
    }
  }

  // Paths: each storage's children form a tree through left/right sibling links.
  const childrenOf = new Map<string, CfbEntry[]>();
  const visited = new Set<number>();
  // Storages (slot ids) whose children are still to be listed: breadth first, so nesting depth costs no stack.
  const storages: number[] = [];
  /** In-order walk of one storage's sibling tree, with an explicit stack. */
  const siblings = (rootId: number, parentPath: string): CfbEntry[] => {
    const out: CfbEntry[] = [];
    const stack: number[] = [];
    let id = rootId;
    for (;;) {
      while (id !== FREE_SECT && id < slots.length && !visited.has(id)) {
        visited.add(id);
        stack.push(id);
        id = slots[id]!.left;
      }
      const top = stack.pop();
      if (top === undefined) return out;
      const slot = slots[top]!;
      if (slot.entry) {
        slot.entry.path = parentPath ? `${parentPath}/${slot.entry.name}` : slot.entry.name;
        out.push(slot.entry);
        if (slot.entry.type === 1) storages.push(top);
      }
      id = slot.right;
    }
  };
  const rootSlot = slots[0];
  if (rootSlot?.entry?.type === 5) {
    rootSlot.entry.path = '';
    visited.add(0);
    childrenOf.set('', siblings(rootSlot.child, ''));
    for (let i = 0; i < storages.length; i++) {
      const slot = slots[storages[i]!]!;
      childrenOf.set(slot.entry!.path, siblings(slot.child, slot.entry!.path));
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

  const stream = (nameOrPath: string): Uint8Array | undefined => {
    const byPath = nameOrPath.includes('/');
    return read(entries.find((e) => e.type === 2 && (byPath ? e.path === nameOrPath : e.name === nameOrPath)));
  };
  const streamAt = (path: string) => read(entries.find((e) => e.type === 2 && e.path === path));

  const read = (entry: CfbEntry | undefined): Uint8Array | undefined => {
    if (!entry) return undefined;
    if (entry.size >= miniCutoff) return readChain(entry.startSector, entry.size);
    const { stream: ms, fat } = miniParts();
    const fatView = new DataView(fat.buffer, fat.byteOffset, fat.byteLength);
    const next = (n: number) => (n * 4 + 4 <= fat.length ? fatView.getUint32(n * 4, true) : END_OF_CHAIN);
    const sectors = chain(entry.startSector, next, (n) => n * miniSize < ms.length, Math.ceil(entry.size / miniSize));
    const out = new Uint8Array(Math.min(entry.size, sectors.length * miniSize));
    sectors.forEach((s, i) => {
      const len = Math.min(miniSize, out.length - i * miniSize);
      if (len > 0) out.set(ms.subarray(s * miniSize, s * miniSize + len), i * miniSize);
    });
    return out;
  };

  return { entries, stream, streamAt, children: (path) => childrenOf.get(path) ?? [] };
}
