import { describe, expect, it } from 'vitest';
import { detect } from '../src';
import { bytes, cfb, odf, ooxml, text } from './fixtures';

const WORD_MAIN = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const SHEET_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const SHEET_MACRO = 'application/vnd.ms-excel.sheet.macroEnabled.main+xml';
const DECK_MAIN = 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';

describe('magic bytes', () => {
  it.each([
    ['pdf', text('%PDF-1.7\n%âãÏÓ\n'), 'pdf'],
    ['pdf after junk', new Uint8Array([...text('garbage\n'), ...text('%PDF-1.4')]), 'pdf'],
    ['png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13), 'png'],
    ['jpeg', bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10), 'jpg'],
    ['gif', new Uint8Array([...text('GIF89a'), 1, 0]), 'gif'],
    ['webp', new Uint8Array([...text('RIFF'), 0, 0, 0, 0, ...text('WEBPVP8 ')]), 'webp'],
    ['tiff LE', bytes(0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0), 'tiff'],
    ['tiff BE', bytes(0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8), 'tiff'],
    ['rtf', text('{\\rtf1\\ansi hello}'), 'rtf'],
  ])('%s', (_label, input, ext) => {
    const r = detect({ bytes: input });
    expect(r.ext).toBe(ext);
    expect(r.source).toBe('magic');
    expect(r.confidence).toBe('certain');
  });

  it('distinguishes HEIC and AVIF by ftyp brand', () => {
    const ftyp = (major: string, ...compat: string[]) =>
      new Uint8Array([0, 0, 0, 16 + compat.length * 4, ...text(`ftyp${major}`), 0, 0, 0, 0, ...text(compat.join(''))]);
    expect(detect({ bytes: ftyp('heic', 'mif1', 'heic') }).mime).toBe('image/heic');
    expect(detect({ bytes: ftyp('avif', 'mif1', 'avif') }).mime).toBe('image/avif');
    expect(detect({ bytes: ftyp('mif1', 'avif') }).mime).toBe('image/avif');
    expect(detect({ bytes: ftyp('isom', 'isom', 'mp41') }).kind).toBe('video');
  });

  it('ignores a wrong extension when the bytes say otherwise', () => {
    const r = detect({ bytes: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), fileName: 'photo.jpg' });
    expect(r.ext).toBe('png');
  });
});

describe('ZIP containers', () => {
  it('reads the OOXML main part content type', () => {
    expect(detect({ bytes: ooxml(WORD_MAIN, 'word') })).toMatchObject({ kind: 'docx', ext: 'docx', confidence: 'certain' });
    expect(detect({ bytes: ooxml(SHEET_MAIN, 'xl') })).toMatchObject({ kind: 'xlsx', ext: 'xlsx' });
    expect(detect({ bytes: ooxml(DECK_MAIN, 'ppt') })).toMatchObject({ kind: 'pptx', ext: 'pptx' });
  });

  it('flags macro-enabled variants', () => {
    expect(detect({ bytes: ooxml(SHEET_MACRO, 'xl') })).toMatchObject({ kind: 'xlsx', ext: 'xlsm', macroEnabled: true });
  });

  it('falls back to folder layout when the content type is unknown', () => {
    const r = detect({ bytes: ooxml('application/x-custom', 'ppt') });
    expect(r).toMatchObject({ kind: 'pptx', confidence: 'high' });
  });

  it('reads the ODF / EPUB mimetype entry', () => {
    expect(detect({ bytes: odf('application/vnd.oasis.opendocument.text') }).kind).toBe('odt');
    expect(detect({ bytes: odf('application/vnd.oasis.opendocument.spreadsheet') }).kind).toBe('ods');
    expect(detect({ bytes: odf('application/epub+zip') }).kind).toBe('epub');
  });

  it('reports a plain ZIP as zip', () => {
    expect(detect({ bytes: odf('application/x-something') }).kind).toBe('zip');
  });
});

describe('CFB containers', () => {
  it('identifies legacy Office by stream name', () => {
    expect(detect({ bytes: cfb(['WordDocument', '1Table']) }).kind).toBe('doc');
    expect(detect({ bytes: cfb(['Workbook']) }).kind).toBe('xls');
    expect(detect({ bytes: cfb(['Book']) }).kind).toBe('xls');
    expect(detect({ bytes: cfb(['PowerPoint Document', 'Current User']) }).kind).toBe('ppt');
  });

  it('detects password-protected OOXML and takes the inner type from the extension', () => {
    const file = cfb(['EncryptionInfo', 'EncryptedPackage', '\u0006DataSpaces']);
    expect(detect({ bytes: file, fileName: 'budget.xlsx' })).toMatchObject({ kind: 'xlsx', encrypted: true });
    expect(detect({ bytes: file })).toMatchObject({ kind: 'unknown', encrypted: true });
  });
});

describe('text content', () => {
  const t = (s: string, fileName?: string, mimeType?: string) => detect({ bytes: text(s), fileName, mimeType });

  it('classifies by content when there is no name', () => {
    expect(t('<!DOCTYPE html><html><body>Hi</body></html>').kind).toBe('html');
    expect(t('<div>fragment</div>').kind).toBe('html');
    expect(t('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>').kind).toBe('svg');
    expect(t('<?xml version="1.0"?><note><to>A</to></note>').kind).toBe('xml');
    expect(t('{"a": [1, 2, {"b": null}]}').kind).toBe('json');
    expect(t('name,age,city\nAda,36,London\nAlan,41,Wilmslow\n').kind).toBe('csv');
    expect(t('name\tage\nAda\t36\nAlan\t41\n').kind).toBe('tsv');
    expect(t('# Title\n\nSome **bold** text and a [link](https://example.com).\n\n- item\n').kind).toBe('markdown');
    expect(t('just some words, nothing special.').kind).toBe('text');
  });

  it('uses shebangs for scripts', () => {
    expect(t('#!/usr/bin/env python3\nprint(1)\n')).toMatchObject({ kind: 'code', language: 'python' });
  });

  it('lets a specific extension win over content', () => {
    expect(t('const a = 1;', 'app.ts')).toMatchObject({ kind: 'code', language: 'typescript', source: 'extension' });
    expect(t('a,b\n1,2\n', 'notes.txt').kind).toBe('text');
  });

  it('lets a specific MIME win, but not generic text/plain', () => {
    expect(t('a,b\n1,2\n', 'data', 'text/csv; charset=utf-8')).toMatchObject({ kind: 'csv', source: 'mime' });
    expect(t('# Hi\n\n- a\n- b\n', 'readme.md', 'text/plain')).toMatchObject({ kind: 'markdown', source: 'extension' });
  });

  it('detects UTF-16 with and without BOM', () => {
    const utf16 = (s: string, bom: boolean) => {
      const out: number[] = bom ? [0xff, 0xfe] : [];
      for (const c of s) out.push(c.charCodeAt(0), 0);
      return new Uint8Array(out);
    };
    expect(detect({ bytes: utf16('a,b\n1,2\n3,4\n', true) })).toMatchObject({ kind: 'csv', encoding: 'utf-16le' });
    expect(detect({ bytes: utf16('hello world, this is text', false) })).toMatchObject({ kind: 'text', encoding: 'utf-16le' });
  });

  it('treats unknown binary as unknown', () => {
    expect(detect({ bytes: bytes(0x00, 0x01, 0x02, 0x03, 0x04, 0x05) }).kind).toBe('unknown');
  });
});

describe('override', () => {
  it('always wins', () => {
    expect(detect({ bytes: text('%PDF-1.7'), override: 'text' })).toMatchObject({ kind: 'text', source: 'override' });
  });
});
