/**
 * Hand-made PowerPoint 97–2003 files for the .ppt parser's tests: MS-PPT / OfficeArt records and a
 * small CFB writer. Only what the tests need; streams are padded so they live in regular sectors.
 */

export type Body = Uint8Array | number[];

const cat = (parts: Body[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
export const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
export const utf16 = (s: string) => [...s].flatMap((c) => u16(c.charCodeAt(0)));

/** An atom (version 0) or container (version 0xF, when the body is a list of records). */
export function rec(type: number, body: Body | Body[] = [], instance = 0): Uint8Array {
  const isContainer = Array.isArray(body) && body.length > 0 && body.every((b) => b instanceof Uint8Array);
  const data = isContainer ? cat(body as Body[]) : Uint8Array.from(body as number[] | Uint8Array);
  const verInst = (instance << 4) | (isContainer ? 0xf : 0);
  return cat([[...u16(verInst), ...u16(type), ...u32(data.length)], data]);
}

/** A container even when it holds nothing. */
export const container = (type: number, children: Uint8Array[], instance = 0) => {
  const data = cat(children);
  return cat([[...u16((instance << 4) | 0xf), ...u16(type), ...u32(data.length)], data]);
};

/** OfficeArtFOPT from (id, value) pairs; complex values follow the table. */
export function fopt(props: Array<[number, number | Uint8Array]>): Uint8Array {
  const table: number[] = [];
  const complex: Uint8Array[] = [];
  for (const [id, v] of props) {
    if (v instanceof Uint8Array) {
      table.push(...u16(id | 0x8000), ...u32(v.length));
      complex.push(v);
    } else table.push(...u16(id), ...u32(v));
  }
  return rec(0xf00b, cat([table, ...complex]), props.length);
}

export const fsp = (shapeType: number, id: number, flags = 0xa00) => rec(0xf00a, [...u32(id), ...u32(flags)], shapeType);
/** Client anchor in master units (576 per inch): top, left, right, bottom. */
export const anchor = (l: number, t: number, r: number, b: number) => rec(0xf010, [...u16(t), ...u16(l), ...u16(r), ...u16(b)]);
export const childAnchor = (l: number, t: number, r: number, b: number) => rec(0xf00f, [...u32(l), ...u32(t), ...u32(r), ...u32(b)]);
export const placeholder = (placementId: number) => container(0xf011, [rec(0x0bc3, [...u32(0), placementId, 0, 0, 0])]);

export const textHeader = (textType: number) => rec(0x0f9f, u32(textType));
export const textChars = (s: string) => rec(0x0fa0, utf16(s));
export const textBytes = (s: string) =>
  rec(
    0x0fa8,
    [...s].map((c) => c.charCodeAt(0)),
  );
export const outlineRef = (index: number) => rec(0x0f9e, u32(index));

/** StyleTextPropAtom: paragraph runs [count, level, PF bytes] then character runs [count, CF bytes]. */
export function styleRuns(paras: Array<[number, number, number[]]>, chars: Array<[number, number[]]>): Uint8Array {
  return rec(0x0fa1, [...paras.flatMap(([n, lvl, pf]) => [...u32(n), ...u16(lvl), ...pf]), ...chars.flatMap(([n, cf]) => [...u32(n), ...cf])]);
}
/** TextCFException with bold and a size. */
export const cfBoldSize = (bold: boolean, size: number) => [...u32(0x1 | 0x20000), ...u16(bold ? 1 : 0), ...u16(size)];
export const cfColor = (r: number, g: number, b: number) => [...u32(0x40000), r, g, b, 0xfe];
export const cfNone = () => u32(0);
/** TextPFException with a bullet on/off and an alignment. */
export const pfBulletAlign = (bullet: boolean, align: number) => [...u32(0x1 | 0x800), ...u16(bullet ? 1 : 0), ...u16(align)];
export const pfNone = () => u32(0);

export const clientTextbox = (records: Uint8Array[]) => container(0xf00d, records);

export function shape(parts: Uint8Array[]): Uint8Array {
  return container(0xf004, parts);
}

export function group(fspgr: [number, number, number, number], head: Uint8Array[], children: Uint8Array[]): Uint8Array {
  const headSp = container(0xf004, [rec(0xf009, fspgr.flatMap(u32)), ...head]);
  return container(0xf003, [headSp, ...children]);
}

/** A PPDrawing with a background shape and a shape tree. */
export function drawing(shapes: Uint8Array[], background?: Uint8Array[]): Uint8Array {
  const patriarch = container(0xf004, [rec(0xf009, [0, 0, 0, 0].flatMap(u32)), fsp(0, 1, 0x5)]);
  const spgr = container(0xf003, [patriarch, ...shapes]);
  const bg = background ? [container(0xf004, [fsp(1, 2, 0xc00), ...background])] : [];
  return container(0x040c, [container(0xf002, [rec(0xf008, [...u32(shapes.length), ...u32(1024)]), spgr, ...bg])]);
}

export const slideAtom = (masterIdRef: number, flags = 0x7, notesIdRef = 0) => rec(0x03ef, [...u32(0), ...new Array(8).fill(0), ...u32(masterIdRef), ...u32(notesIdRef), ...u16(flags), 0, 0]);
export const scheme = (colors: string[]) =>
  rec(
    0x07f0,
    colors.flatMap((c) => {
      const n = Number.parseInt(c.slice(1), 16);
      return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff, 0];
    }),
    1,
  );
export const slideShowInfo = (hidden: boolean) => rec(0x03f9, [...u32(0), ...u32(0), 0, 0, ...u16(hidden ? 4 : 0), 0, 0, 0, 0]);
export const slidePersist = (persistId: number, slideId: number) => rec(0x03f3, [...u32(persistId), ...u32(0), ...u32(0), ...u32(slideId), ...u32(0)]);

/** A TextMasterStyleAtom for one text type: level 0 with the given PF and CF bytes. */
export const masterStyle = (textType: number, pf: number[], cf: number[]) => rec(0x0fa3, [...u16(1), ...(textType >= 5 ? u16(0) : []), ...pf, ...cf], textType);

export interface Edit {
  /** Objects written by this edit, by persist id. */
  objects: Record<number, Uint8Array>;
  docPersistId: number;
}

/**
 * The "PowerPoint Document" stream: each edit appends its objects, a persist directory and a
 * UserEditAtom that points back at the previous one. Returns the stream and the last edit's offset.
 */
export function documentStream(edits: Edit[], options: { encryptSession?: number } = {}): { stream: Uint8Array; lastEdit: number } {
  const parts: Uint8Array[] = [];
  let pos = 0;
  let lastEdit = 0;
  for (const edit of edits) {
    const offsets: Array<[number, number]> = [];
    for (const [id, obj] of Object.entries(edit.objects)) {
      offsets.push([Number(id), pos]);
      parts.push(obj);
      pos += obj.length;
    }
    const dirBody = offsets.flatMap(([id, off]) => [...u32(id | (1 << 20)), ...u32(off)]);
    const dir = rec(0x1772, dirBody);
    const dirOffset = pos;
    parts.push(dir);
    pos += dir.length;
    const body = [...u32(256), ...u16(0), 0, 3, ...u32(lastEdit), ...u32(dirOffset), ...u32(edit.docPersistId), ...u32(64), ...u16(1), ...u16(0)];
    if (options.encryptSession !== undefined) body.push(...u32(options.encryptSession));
    const ue = rec(0x0ff5, body);
    lastEdit = pos;
    parts.push(ue);
    pos += ue.length;
  }
  return { stream: cat(parts), lastEdit };
}

export const currentUser = (offset: number, token = 0xe391c05f) => rec(0x0ff6, [...u32(0x14), ...u32(token), ...u32(offset), ...u16(0), ...u16(0x3f4), 3, 0, ...u16(0)]);

/** A version 3 CFB file holding these streams, each in regular sectors. */
export function cfbFile(streams: Record<string, Uint8Array>): Uint8Array {
  const S = 512;
  const names = Object.keys(streams);
  // Pad each stream to at least 4096 bytes so none goes to the mini stream.
  const padded = names.map((n) => {
    const s = streams[n]!;
    const len = Math.max(4096, Math.ceil(s.length / S) * S);
    const p = new Uint8Array(len);
    p.set(s);
    return { name: n, data: p, size: Math.max(4096, s.length) };
  });
  const dataSectors = padded.reduce((n, p) => n + p.data.length / S, 0);
  const dirSectors = Math.ceil((names.length + 1) / 4);
  const fatSectors = Math.ceil((1 + dirSectors + dataSectors + 8) / 128);
  const total = fatSectors + dirSectors + dataSectors;
  const out = new Uint8Array(S * (1 + total));
  const v = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, fatSectors, true);
  v.setUint32(0x30, fatSectors, true);
  v.setUint32(0x38, 4096, true);
  v.setUint32(0x3c, 0xfffffffe, true);
  v.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, i < fatSectors ? i : 0xffffffff, true);
  const fat = (sector: number, next: number) => v.setUint32(S + sector * 4, next, true);
  for (let i = 0; i < fatSectors * 128; i++) fat(i, 0xffffffff);
  for (let i = 0; i < fatSectors; i++) fat(i, 0xfffffffd);
  for (let i = 0; i < dirSectors; i++) fat(fatSectors + i, i === dirSectors - 1 ? 0xfffffffe : fatSectors + i + 1);
  let next = fatSectors + dirSectors;
  const starts: number[] = [];
  for (const p of padded) {
    starts.push(next);
    const n = p.data.length / S;
    for (let i = 0; i < n; i++) fat(next + i, i === n - 1 ? 0xfffffffe : next + i + 1);
    out.set(p.data, S * (1 + next));
    next += n;
  }
  const entry = (index: number, name: string, type: number, start: number, size: number, right = 0xffffffff, childId = 0xffffffff) => {
    const off = S * (1 + fatSectors) + index * 128;
    for (let i = 0; i < name.length; i++) v.setUint16(off + i * 2, name.charCodeAt(i), true);
    v.setUint16(off + 64, (name.length + 1) * 2, true);
    out[off + 66] = type;
    v.setUint32(off + 68, 0xffffffff, true);
    v.setUint32(off + 72, right, true);
    v.setUint32(off + 76, childId, true);
    v.setUint32(off + 116, start, true);
    v.setUint32(off + 120, size, true);
  };
  entry(0, 'Root Entry', 5, 0xfffffffe, 0, 0xffffffff, names.length ? 1 : 0xffffffff);
  // Siblings as a right-leaning chain (a valid, if unbalanced, tree).
  padded.forEach((p, i) => entry(i + 1, p.name, 2, starts[i]!, p.size, i + 1 < padded.length ? i + 2 : 0xffffffff));
  return out;
}
