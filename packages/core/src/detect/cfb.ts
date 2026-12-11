import type { DocKind } from '../types';
import type { ContainerHit } from './zip';
import { readCfb, type Cfb, type CfbEntry } from '../cfb/reader';
import { inspectExcel, inspectPowerPoint, inspectWord, type LegacyInfo } from '../legacy/inspect';

export type { CfbEntry } from '../cfb/reader';

/**
 * Read the directory of a Compound File Binary (MS-CFB) container: the format behind
 * .doc/.xls/.ppt and password-protected OOXML.
 */
export function readCfbDirectory(bytes: Uint8Array): CfbEntry[] {
  return readCfb(bytes).entries;
}

/** Decide what a CFB container holds from its stream names. */
export function inspectCfb(bytes: Uint8Array): ContainerHit & LegacyInfo {
  let cfb: Cfb;
  try {
    cfb = readCfb(bytes);
  } catch (err) {
    return { kind: 'unknown', mime: 'application/x-cfb', ext: 'cfb', notes: [`CFB could not be read: ${String(err)}`] };
  }
  const names = new Set(cfb.entries.map((e) => e.name));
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
  // 97–2003 binary formats; older versions and encryption are named so the viewer can say so.
  const legacy = (kind: DocKind, ext: string, mime: string, inspect: () => LegacyInfo): ContainerHit & LegacyInfo => {
    let info: LegacyInfo = {};
    try {
      info = inspect();
    } catch {
      // A damaged stream: detection still names the format; the parser reports the damage.
    }
    return { ...hit(kind, ext, mime), ...info };
  };
  if (names.has('WordDocument')) return legacy('doc', 'doc', 'application/msword', () => inspectWord(cfb.streamAt('WordDocument')));
  if (names.has('Workbook') || names.has('Book')) return legacy('xls', 'xls', 'application/vnd.ms-excel', () => inspectExcel(cfb));
  if (names.has('PowerPoint Document') || names.has('PP40')) return legacy('ppt', 'ppt', 'application/vnd.ms-powerpoint', () => inspectPowerPoint(cfb));
  if ([...names].some((n) => n.startsWith('__substg1.0_'))) {
    return { ...hit('email', 'msg', 'application/vnd.ms-outlook'), notes: ['Outlook message'] };
  }
  return { ...hit('unknown', 'cfb', 'application/x-cfb'), notes: [`Streams: ${[...names].slice(0, 12).join(', ')}`] };
}
