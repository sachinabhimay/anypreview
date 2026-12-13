import { ByteReader, checkLength } from '../legacy/reader';
import { decodeLatin1, decodeUtf16le } from '../legacy/strings';
import { safeHref } from '../links';
import type { MergeRange } from '../xlsx/types';
import { MAX_COL } from './biff';

const URL_MONIKER = 'e0c9ea79f9bace118c8200aa004ba90b';
const FILE_MONIKER = '0303000000000000c000000000000046';
const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');

/** HLINK (MS-XLS 2.4.140 with MS-OSHARED 2.3.7 Hyperlink Object): the cells and where they link to. */
export function readHyperlink(d: Uint8Array): { range: MergeRange; href: string } | undefined {
  const r = new ByteReader(d);
  const range = { r1: r.u16(), r2: r.u16(), c1: r.u16(), c2: Math.min(r.u16(), MAX_COL) };
  r.skip(16); // hlinkClsid
  r.skip(4); // streamVersion
  const flags = r.u32();
  /** HyperlinkString: a character count (including the NUL) and UTF-16 characters. */
  const hstr = () => {
    const n = r.u32();
    checkLength(n * 2, r.remaining, 'Hyperlink string');
    return decodeUtf16le(r.read(n * 2)).replace(/\0.*$/s, '');
  };
  if (flags & 0x10) hstr(); // display name
  if (flags & 0x80) hstr(); // target frame
  let target: string | undefined;
  if (flags & 0x01) {
    if (flags & 0x100) target = hstr();
    else {
      const clsid = hex(r.read(16));
      if (clsid === URL_MONIKER) {
        const n = r.u32();
        checkLength(n, r.remaining, 'URL moniker');
        target = decodeUtf16le(r.read(n)).replace(/\0.*$/s, '');
      } else if (clsid === FILE_MONIKER) {
        const up = r.u16();
        const ansiLength = r.u32();
        checkLength(ansiLength, r.remaining, 'File moniker');
        let path = decodeLatin1(r.read(ansiLength)).replace(/\0.*$/s, '');
        r.skip(24);
        const unicodeSize = r.u32();
        if (unicodeSize > 0) {
          const bytes = checkLength(r.u32(), r.remaining, 'File moniker path');
          r.skip(2);
          path = decodeUtf16le(r.read(bytes));
        }
        target = '../'.repeat(up) + path.replace(/\\/g, '/');
      } else return undefined;
    }
  }
  const location = flags & 0x08 ? hstr() : undefined;
  const href = safeHref(target ? target + (location ? `#${location}` : '') : location ? `#${location}` : undefined);
  return href && range.r2 >= range.r1 && range.c2 >= range.c1 ? { range, href } : undefined;
}
