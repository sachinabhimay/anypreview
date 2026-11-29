/**
 * HEIF / HEIC container reader (ISO/IEC 23008-12). It finds the primary image, its tiles (grid
 * images, as iPhones write), size, rotation and mirroring, and the HEVC decoder configuration.
 * The HEVC bitstreams themselves are decoded by the browser (WebCodecs) where it supports HEVC.
 */

export interface HeifTile {
  /** HEVC access unit as stored: length-prefixed NAL units. */
  data: Uint8Array;
  x: number;
  y: number;
}

export interface HeifImage {
  width: number;
  height: number;
  /** Counter-clockwise rotation in degrees (0, 90, 180, 270), applied after mirroring... per irot/imir order. */
  rotation: number;
  /** 0: mirror left–right, 1: top–bottom, undefined: none. */
  mirror?: 0 | 1;
  /** Order of irot / imir as listed in the file (they apply in that order). */
  transforms: Array<'rot' | 'mir'>;
  tileWidth: number;
  tileHeight: number;
  tiles: HeifTile[];
  /** WebCodecs codec string, e.g. "hvc1.1.6.L93.B0". */
  codec: string;
  /** The hvcC configuration record (VideoDecoder `description`). */
  description: Uint8Array;
}

interface Box {
  type: string;
  start: number;
  /** Payload start (after the header). */
  body: number;
  end: number;
}

function boxes(v: DataView, from: number, to: number): Box[] {
  const out: Box[] = [];
  let p = from;
  while (p + 8 <= to && out.length < 10000) {
    let size = v.getUint32(p);
    const type = String.fromCharCode(v.getUint8(p + 4), v.getUint8(p + 5), v.getUint8(p + 6), v.getUint8(p + 7));
    let body = p + 8;
    if (size === 1) {
      if (p + 16 > to) break;
      size = Number(v.getBigUint64(p + 8));
      body = p + 16;
    } else if (size === 0) size = to - p;
    if (size < 8 || p + size > to) break;
    out.push({ type, start: p, body, end: p + size });
    p += size;
  }
  return out;
}

const child = (v: DataView, parent: Box, type: string, skip = 0) => boxes(v, parent.body + skip, parent.end).find((b) => b.type === type);

function readN(v: DataView, p: number, n: number): number {
  if (n === 0) return 0;
  if (n === 1) return v.getUint8(p);
  if (n === 2) return v.getUint16(p);
  if (n === 4) return v.getUint32(p);
  if (n === 8) return Number(v.getBigUint64(p));
  throw new Error('Bad HEIF field size');
}

/** WebCodecs codec string from an hvcC record (ISO/IEC 14496-15 Annex E). */
export function hevcCodecString(hvcc: Uint8Array): string {
  const space = hvcc[1]! >> 6;
  const tier = (hvcc[1]! >> 5) & 1;
  const profile = hvcc[1]! & 31;
  let compat = ((hvcc[2]! << 24) | (hvcc[3]! << 16) | (hvcc[4]! << 8) | hvcc[5]!) >>> 0;
  // The compatibility flags are written bit-reversed.
  let rev = 0;
  for (let i = 0; i < 32; i++) {
    rev = (rev << 1) | (compat & 1);
    compat >>>= 1;
  }
  const constraints = [...hvcc.subarray(6, 12)];
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  const level = hvcc[12]!;
  return `hvc1.${['', 'A', 'B', 'C'][space]}${profile}.${(rev >>> 0).toString(16).toUpperCase()}.${tier ? 'H' : 'L'}${level}${constraints.map((c) => `.${c.toString(16).toUpperCase()}`).join('')}`;
}

export function parseHeif(bytes: Uint8Array): HeifImage {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = boxes(v, 0, bytes.length);
  const meta = top.find((b) => b.type === 'meta');
  if (!meta) throw new Error('Not a HEIF image (no meta box).');
  // meta is a full box: 4 bytes of version/flags before its children.
  const kids = boxes(v, meta.body + 4, meta.end);
  const get = (t: string) => kids.find((b) => b.type === t);

  const pitm = get('pitm');
  if (!pitm) throw new Error('HEIF image has no primary item.');
  const primary = v.getUint8(pitm.body) === 0 ? v.getUint16(pitm.body + 4) : v.getUint32(pitm.body + 4);

  // Item types.
  const types = new Map<number, string>();
  const iinf = get('iinf');
  if (iinf) {
    const ver = v.getUint8(iinf.body);
    for (const infe of boxes(v, iinf.body + (ver === 0 ? 6 : 8), iinf.end).filter((b) => b.type === 'infe')) {
      const iv = v.getUint8(infe.body);
      if (iv < 2) continue;
      const idSize = iv === 2 ? 2 : 4;
      const id = readN(v, infe.body + 4, idSize);
      const t = infe.body + 4 + idSize + 2;
      types.set(id, String.fromCharCode(v.getUint8(t), v.getUint8(t + 1), v.getUint8(t + 2), v.getUint8(t + 3)));
    }
  }

  // Item locations.
  const idat = get('idat');
  const locations = new Map<number, Array<[number, number]>>();
  const iloc = get('iloc');
  if (!iloc) throw new Error('HEIF image has no item locations.');
  {
    const ver = v.getUint8(iloc.body);
    let p = iloc.body + 4;
    const sizes = v.getUint8(p);
    const sizes2 = v.getUint8(p + 1);
    const offSize = sizes >> 4;
    const lenSize = sizes & 15;
    const baseSize = sizes2 >> 4;
    const idxSize = ver === 1 || ver === 2 ? sizes2 & 15 : 0;
    p += 2;
    const count = ver < 2 ? v.getUint16(p) : v.getUint32(p);
    p += ver < 2 ? 2 : 4;
    for (let i = 0; i < count && p < iloc.end; i++) {
      const id = ver < 2 ? v.getUint16(p) : v.getUint32(p);
      p += ver < 2 ? 2 : 4;
      let method = 0;
      if (ver === 1 || ver === 2) {
        method = v.getUint16(p) & 15;
        p += 2;
      }
      p += 2; // data_reference_index
      const base = readN(v, p, baseSize);
      p += baseSize;
      const extents = v.getUint16(p);
      p += 2;
      const list: Array<[number, number]> = [];
      for (let e = 0; e < extents; e++) {
        p += idxSize;
        const off = readN(v, p, offSize);
        p += offSize;
        const len = readN(v, p, lenSize);
        p += lenSize;
        const start = method === 1 ? (idat ? idat.body : 0) + base + off : base + off;
        list.push([start, len]);
      }
      locations.set(id, list);
    }
  }
  const itemData = (id: number): Uint8Array => {
    const ext = locations.get(id);
    if (!ext?.length) throw new Error(`HEIF item ${id} has no data.`);
    if (ext.length === 1) {
      const [s, l] = ext[0]!;
      return bytes.subarray(s, l ? s + l : bytes.length);
    }
    const total = ext.reduce((n, [, l]) => n + l, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const [s, l] of ext) {
      out.set(bytes.subarray(s, s + l), o);
      o += l;
    }
    return out;
  };

  // References (grid → tiles).
  const dimg = new Map<number, number[]>();
  const iref = get('iref');
  if (iref) {
    const ver = v.getUint8(iref.body);
    const idSize = ver === 0 ? 2 : 4;
    for (const ref of boxes(v, iref.body + 4, iref.end)) {
      if (ref.type !== 'dimg') continue;
      const from = readN(v, ref.body, idSize);
      const n = v.getUint16(ref.body + idSize);
      dimg.set(from, Array.from({ length: n }, (_, i) => readN(v, ref.body + idSize + 2 + i * idSize, idSize)));
    }
  }

  // Properties and which items they belong to.
  const props: Box[] = [];
  const assoc = new Map<number, number[]>();
  const iprp = get('iprp');
  if (iprp) {
    const ipco = child(v, iprp, 'ipco');
    if (ipco) props.push(...boxes(v, ipco.body, ipco.end));
    for (const ipma of boxes(v, iprp.body, iprp.end).filter((b) => b.type === 'ipma')) {
      const ver = v.getUint8(ipma.body);
      const flags = v.getUint8(ipma.body + 3);
      let p = ipma.body + 4;
      const n = v.getUint32(p);
      p += 4;
      for (let i = 0; i < n && p < ipma.end; i++) {
        const id = ver < 1 ? v.getUint16(p) : v.getUint32(p);
        p += ver < 1 ? 2 : 4;
        const count = v.getUint8(p++);
        const list: number[] = [];
        for (let k = 0; k < count; k++) {
          if (flags & 1) {
            list.push(v.getUint16(p) & 0x7fff);
            p += 2;
          } else list.push(v.getUint8(p++) & 0x7f);
        }
        assoc.set(id, list);
      }
    }
  }
  const propsOf = (id: number) => (assoc.get(id) ?? []).map((i) => props[i - 1]).filter((b): b is Box => !!b);
  const prop = (id: number, type: string) => propsOf(id).find((b) => b.type === type);

  const primaryType = types.get(primary);
  let tileIds: number[];
  let width: number;
  let height: number;
  let cols = 1;
  if (primaryType === 'grid') {
    const g = itemData(primary);
    const large = g[1]! & 1;
    cols = g[3]! + 1;
    const gv = new DataView(g.buffer, g.byteOffset, g.byteLength);
    width = large ? gv.getUint32(4) : gv.getUint16(4);
    height = large ? gv.getUint32(8) : gv.getUint16(6);
    tileIds = dimg.get(primary) ?? [];
  } else if (primaryType === 'hvc1') {
    tileIds = [primary];
    const ispe = prop(primary, 'ispe');
    width = ispe ? v.getUint32(ispe.body + 4) : 0;
    height = ispe ? v.getUint32(ispe.body + 8) : 0;
  } else {
    throw new Error(primaryType === 'av01' ? 'This HEIF file holds an AV1 image.' : `HEIF primary image type "${primaryType ?? '?'}" is not supported.`);
  }
  if (!tileIds.length) throw new Error('HEIF image has no tiles.');
  const firstTile = tileIds[0]!;
  const hvcC = prop(firstTile, 'hvcC');
  if (!hvcC) throw new Error('HEIF image has no HEVC configuration.');
  const description = bytes.subarray(hvcC.body, hvcC.end);
  const tileSpe = prop(firstTile, 'ispe');
  const tileWidth = tileSpe ? v.getUint32(tileSpe.body + 4) : width;
  const tileHeight = tileSpe ? v.getUint32(tileSpe.body + 8) : height;
  if (!width || !height) {
    width = tileWidth;
    height = tileHeight;
  }

  // Display transforms belong to the primary item, in the order listed.
  let rotation = 0;
  let mirror: 0 | 1 | undefined;
  const transforms: Array<'rot' | 'mir'> = [];
  for (const b of propsOf(primary)) {
    if (b.type === 'irot') {
      rotation = (v.getUint8(b.body) & 3) * 90;
      transforms.push('rot');
    } else if (b.type === 'imir') {
      mirror = (v.getUint8(b.body) & 1) as 0 | 1;
      transforms.push('mir');
    }
  }

  const tiles = tileIds.map((id, i) => ({ data: itemData(id), x: (i % cols) * tileWidth, y: Math.floor(i / cols) * tileHeight }));
  return { width, height, rotation, mirror, transforms, tileWidth, tileHeight, tiles, codec: hevcCodecString(description), description };
}
