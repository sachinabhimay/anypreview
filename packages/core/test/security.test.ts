import { describe, expect, it } from 'vitest';
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate';
import { OpcPackage } from '../src/ooxml/package';
import { readZip, readZipEntry, ZipBombError } from '../src/zip/archive';
import { detect, parseDocx, parsePptx, parseXlsx, safeHref } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';
// @ts-expect-error -- plain JS module without types
import { buildSamplePptx } from '../../../apps/demo/scripts/pptx-sample.mjs';

describe('safeHref', () => {
  it('keeps web, mail and phone links, links within the document, and relative links', () => {
    for (const ok of ['https://example.com/a?b#c', 'http://x.test', 'HTTPS://X.TEST', 'mailto:a@b.test', 'tel:+15550100', '#Sheet2!A1', '#slide-3', 'other.docx', '../folder/file.pdf', '//cdn.test/x']) {
      expect(safeHref(ok)).toBe(ok);
    }
  });

  it('drops script, data, file and other schemes, however they are disguised', () => {
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', '\u0001javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'ms-msdt:/id', 'smb://host/share']) {
      expect(safeHref(bad), JSON.stringify(bad)).toBeUndefined();
    }
    expect(safeHref('')).toBeUndefined();
    expect(safeHref(undefined)).toBeUndefined();
  });
});

/** Every link-like string in a parsed model. */
function links(model: unknown): string[] {
  const out: string[] = [];
  JSON.stringify(model, (k, v) => {
    if ((k === 'href' || k === 'link') && typeof v === 'string') out.push(v);
    // Packed spreadsheet cells keep links in an array (one slot per cell).
    if (k === 'link' && Array.isArray(v)) for (const l of v) if (typeof l === 'string') out.push(l);
    return v instanceof Map ? [...v.values()] : v instanceof Uint8Array || ArrayBuffer.isView(v) ? undefined : v;
  });
  return out;
}

/** The sample with its https://example.com/ hyperlink pointed at `target`. */
function withLink(bytes: Uint8Array, target: string): Uint8Array {
  const files = unzipSync(bytes);
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('.rels')) files[name] = strToU8(strFromU8(data).replaceAll('Target="https://example.com/"', `Target="${target}"`));
  }
  return zipSync(files);
}

describe('hyperlinks in documents', () => {
  const cases: Array<[string, Uint8Array, (b: Uint8Array) => unknown]> = [
    ['Word', buildSampleDocx() as Uint8Array, (b) => parseDocx(b)],
    ['Excel', buildSampleXlsx() as Uint8Array, (b) => parseXlsx(b)],
    ['PowerPoint', buildSamplePptx({ photoPng: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }) as Uint8Array, (b) => parsePptx(b)],
  ];
  it.each(cases)('%s: a javascript: link is dropped, a web link kept', (_name, bytes, parse) => {
    expect(links(parse(bytes))).toContain('https://example.com/');
    for (const target of ['javascript:alert(document.domain)', 'java&#9;script:alert(1)', 'data:text/html,x']) {
      const found = links(parse(withLink(bytes, target)));
      expect(found.filter((l) => !l.startsWith('#'))).toEqual([]);
    }
  });
});

describe('zip bombs', () => {
  // Highly repetitive data compresses about 1,000:1.
  const bomb = (mb: number) => strToU8('a'.repeat(mb * 1024 * 1024));

  it('refuses an entry that would unpack to far more than its size suggests', () => {
    const zip = zipSync({ 'big.xml': bomb(40) }, { level: 9 });
    expect(zip.length).toBeLessThan(200_000);
    const [entry] = readZip(zip).entries;
    expect(() => readZipEntry(zip, entry!)).toThrow(ZipBombError);
  });

  it('stops an Office file whose parts add up to too much, even if each is modest', () => {
    const parts: Record<string, Uint8Array> = {};
    for (let i = 0; i < 8; i++) parts[`p${i}.xml`] = bomb(10);
    const pkg = new OpcPackage(zipSync(parts, { level: 9 }));
    expect(() => {
      for (let i = 0; i < 8; i++) pkg.bytes(`p${i}.xml`, false);
    }).toThrow(ZipBombError);
  });

  it('reports the bomb instead of treating the part as missing', () => {
    const files = unzipSync(buildSampleXlsx() as Uint8Array);
    files['xl/worksheets/sheet1.xml'] = bomb(40);
    expect(() => parseXlsx(zipSync(files, { level: 9 }))).toThrow(ZipBombError);
  });

  it('detection does not unpack a huge [Content_Types].xml', () => {
    const zip = zipSync({ '[Content_Types].xml': bomb(40), 'word/document.xml': strToU8('<w:document/>') }, { level: 9 });
    expect(() => detect({ bytes: zip })).not.toThrow();
  });
});
