/**
 * Version and encryption checks for 97–2003 Office files, from the compound file's streams, so the
 * viewer can name an older version or a password-protected file instead of showing a broken one
 * (spec docs/specs/legacy-office.spec.md §5).
 */
import type { Cfb } from '../cfb/reader';
import { ByteReader, StepLimit } from './reader';
import { biffRecords } from './records';

export interface LegacyInfo {
  /** Set when the file is an older version than the viewer reads, e.g. "Word 6/95". */
  unsupportedVersion?: string;
  /** Password-protected (or XOR-obfuscated). */
  encrypted?: boolean;
}

/**
 * MS-DOC FIB: wIdent 0xA5EC, nFib 0x00C1 for Word 97 and later. Word 6 and Word 95 write the same
 * format (wIdent 0xA5DC, nFib 101–105, often 101 from both), so they are named together.
 */
export function inspectWord(wordDocument: Uint8Array | undefined): LegacyInfo {
  if (!wordDocument || wordDocument.length < 0x0c) return {};
  const r = new ByteReader(wordDocument);
  const wIdent = r.u16At(0);
  const nFib = r.u16At(2);
  const flags = r.u16At(0x0a);
  // fEncrypted (bit 8; fObfuscated then says XOR) sits in the same place in every version's FIB.
  const encrypted = (flags & 0x0100) !== 0 || undefined;
  // Files between 106 and 0xC0 come from Word 97 pre-releases and read like Word 97.
  if (wIdent === 0xa5dc || (nFib > 0 && nFib < 106)) {
    return { unsupportedVersion: 'Word 6/95', encrypted };
  }
  return { encrypted };
}

const BIFF_BOF = 0x0809;
const BIFF_EOF = 0x000a;
const BIFF_FILEPASS = 0x002f;

/**
 * Excel: a `Book` stream (and no `Workbook`) is Excel 5/95; so is a `Workbook` whose first BOF says
 * BIFF5. FILEPASS in the globals means the workbook is encrypted.
 */
export function inspectExcel(cfb: Cfb): LegacyInfo {
  const workbook = cfb.streamAt('Workbook');
  if (!workbook) return cfb.streamAt('Book') ? { unsupportedVersion: 'Excel 5/95' } : {};
  try {
    let first = true;
    for (const rec of biffRecords(new ByteReader(workbook), { limit: new StepLimit(2000) })) {
      if (first) {
        first = false;
        if (rec.type !== BIFF_BOF || rec.data.length < 2) return {};
        const vers = rec.data[0]! | (rec.data[1]! << 8);
        if (vers !== 0x0600) return { unsupportedVersion: 'Excel 5/95' };
        continue;
      }
      if (rec.type === BIFF_FILEPASS) return { encrypted: true };
      if (rec.type === BIFF_EOF) break;
    }
  } catch {
    // A damaged globals substream: the parser will report it.
  }
  return {};
}

/** PowerPoint: a `PP40` stream without `PowerPoint Document` is PowerPoint 95; `EncryptedSummary` marks an encrypted file. */
export function inspectPowerPoint(cfb: Cfb): LegacyInfo {
  const names = new Set(cfb.entries.filter((e) => e.type === 2 && !e.path.includes('/')).map((e) => e.name));
  if (!names.has('PowerPoint Document') && names.has('PP40')) return { unsupportedVersion: 'PowerPoint 95' };
  return names.has('EncryptedSummary') ? { encrypted: true } : {};
}
