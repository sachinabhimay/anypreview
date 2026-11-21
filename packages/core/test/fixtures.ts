import { strToU8, zipSync } from 'fflate';

export const bytes = (...values: number[]) => new Uint8Array(values);
export const text = (s: string) => new TextEncoder().encode(s);

export function ooxml(mainContentType: string, folder: string): Uint8Array {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/${folder}/main.xml" ContentType="${mainContentType}"/>
</Types>`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8('<Relationships/>'),
    [`${folder}/main.xml`]: strToU8('<root/>'),
  });
}

export function odf(mimetype: string): Uint8Array {
  // ODF requires `mimetype` first and stored uncompressed.
  return zipSync({ mimetype: [strToU8(mimetype), { level: 0 }], 'content.xml': strToU8('<office:document-content/>') });
}

/** Build a minimal valid CFB (MS-CFB v3) file containing empty streams with the given names. */
export function cfb(streamNames: string[]): Uint8Array {
  const size = 512;
  const out = new Uint8Array(size * 3); // header + FAT sector (0) + directory sector (1)
  const view = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true); // FAT sectors
  view.setUint32(0x30, 1, true); // first directory sector
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, 0xfffffffe, true);
  view.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i === 0 ? 0 : 0xffffffff, true);

  const fat = size;
  for (let i = 0; i < 128; i++) view.setUint32(fat + i * 4, 0xffffffff, true);
  view.setUint32(fat, 0xfffffffd, true); // sector 0 is a FAT sector
  view.setUint32(fat + 4, 0xfffffffe, true); // sector 1 (directory) ends the chain

  const writeEntry = (index: number, name: string, type: number) => {
    const off = size * 2 + index * 128;
    for (let i = 0; i < name.length; i++) view.setUint16(off + i * 2, name.charCodeAt(i), true);
    view.setUint16(off + 64, (name.length + 1) * 2, true);
    out[off + 66] = type;
    view.setUint32(off + 68, 0xffffffff, true);
    view.setUint32(off + 72, 0xffffffff, true);
    view.setUint32(off + 76, 0xffffffff, true);
  };
  writeEntry(0, 'Root Entry', 5);
  streamNames.slice(0, 3).forEach((n, i) => writeEntry(i + 1, n, 2));
  return out;
}
