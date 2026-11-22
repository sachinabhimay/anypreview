import type { DocKind } from '../types';
import type { ContainerHit } from './zip';
import { readCfb, type CfbEntry } from '../cfb/reader';

export type { CfbEntry } from '../cfb/reader';

/**
 * Read the directory of a Compound File Binary (MS-CFB) container: the format behind
 * .doc/.xls/.ppt and password-protected OOXML.
 */
export function readCfbDirectory(bytes: Uint8Array): CfbEntry[] {
  return readCfb(bytes).entries;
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
