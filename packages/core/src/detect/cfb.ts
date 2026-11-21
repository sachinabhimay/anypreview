import type { DocKind } from '../types';
import type { ContainerHit } from './zip';

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;
const MAX_SECTORS_WALKED = 1 << 20;

export interface CfbEntry {
  name: string;
  /** 1 = storage, 2 = stream, 5 = root. */
  type: number;
}

/**
 * Read the directory of a Compound File Binary (MS-CFB) container: the format behind
 * .doc/.xls/.ppt and password-protected OOXML. Only names and types are read, no stream data.
 */
export function readCfbDirectory(bytes: Uint8Array): CfbEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512) throw new Error('CFB header is truncated');
  const sectorShift = view.getUint16(0x1e, true);
  if (sectorShift !== 9 && sectorShift !== 12) throw new Error(`Unexpected CFB sector shift ${sectorShift}`);
  const sectorSize = 1 << sectorShift;
  const firstDirSector = view.getUint32(0x30, true);
  let difatSector = view.getUint32(0x44, true);
  const difatCount = view.getUint32(0x48, true);

  const sectorOffset = (n: number) => (n + 1) * sectorSize;
  const readU32 = (offset: number) => (offset + 4 <= bytes.length ? view.getUint32(offset, true) : FREE_SECT);

  // DIFAT: the list of sectors that hold the FAT itself.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = readU32(0x4c + i * 4);
    if (s === FREE_SECT || s === END_OF_CHAIN) break;
    fatSectors.push(s);
  }
  const perDifat = sectorSize / 4 - 1;
  for (let d = 0; d < difatCount && difatSector !== END_OF_CHAIN && difatSector !== FREE_SECT; d++) {
    const base = sectorOffset(difatSector);
    for (let i = 0; i < perDifat; i++) {
      const s = readU32(base + i * 4);
      if (s !== FREE_SECT && s !== END_OF_CHAIN) fatSectors.push(s);
    }
    difatSector = readU32(base + perDifat * 4);
  }

  const entriesPerFatSector = sectorSize / 4;
  const nextSector = (n: number): number => {
    const fatIndex = Math.floor(n / entriesPerFatSector);
    const fatSector = fatSectors[fatIndex];
    if (fatSector === undefined) return END_OF_CHAIN;
    return readU32(sectorOffset(fatSector) + (n % entriesPerFatSector) * 4);
  };

  const entries: CfbEntry[] = [];
  const seen = new Set<number>();
  for (let s = firstDirSector, walked = 0; s !== END_OF_CHAIN && s !== FREE_SECT; s = nextSector(s), walked++) {
    if (seen.has(s) || walked > MAX_SECTORS_WALKED) throw new Error('CFB directory chain loops');
    seen.add(s);
    const base = sectorOffset(s);
    for (let e = 0; e < sectorSize / 128; e++) {
      const off = base + e * 128;
      if (off + 128 > bytes.length) break;
      const type = bytes[off + 66]!;
      if (type === 0) continue;
      const nameLength = Math.min(view.getUint16(off + 64, true), 64);
      let name = '';
      for (let i = 0; i + 2 < nameLength; i += 2) name += String.fromCharCode(view.getUint16(off + i, true));
      entries.push({ name, type });
    }
  }
  return entries;
}

/** Decide what a CFB container holds from its stream names. */
export function inspectCfb(bytes: Uint8Array): ContainerHit & { encrypted?: boolean } {
  let entries: CfbEntry[];
  try {
    entries = readCfbDirectory(bytes);
  } catch (err) {
    return { kind: 'unknown', mime: 'application/x-cfb', ext: 'cfb', notes: [`CFB could not be read: ${String(err)}`] };
  }
  const names = new Set(entries.map((e) => e.name));
  const hit = (kind: DocKind, ext: string, mime: string): ContainerHit => ({ kind, ext, mime });

  if (names.has('EncryptionInfo') && names.has('EncryptedPackage')) {
    // The inner type (docx/xlsx/pptx) is unknowable without the password; the caller refines it by extension.
    return {
      kind: 'unknown',
      ext: 'ooxml',
      mime: 'application/x-ooxml-encrypted',
      encrypted: true,
      notes: ['Password-protected Office file (MS-OFFCRYPTO)'],
    };
  }
  if (names.has('WordDocument')) return hit('doc', 'doc', 'application/msword');
  if (names.has('Workbook') || names.has('Book')) return hit('xls', 'xls', 'application/vnd.ms-excel');
  if (names.has('PowerPoint Document')) return hit('ppt', 'ppt', 'application/vnd.ms-powerpoint');
  if ([...names].some((n) => n.startsWith('__substg1.0_'))) {
    return { ...hit('unknown', 'msg', 'application/vnd.ms-outlook'), notes: ['Outlook message'] };
  }
  return { ...hit('unknown', 'cfb', 'application/x-cfb'), notes: [`Streams: ${[...names].slice(0, 12).join(', ')}`] };
}
