/**
 * Windows Metafile (WMF, MS-WMF) → SVG. 16-bit records with parameters mostly in reverse order;
 * objects live in a table where each new one takes the lowest free slot.
 */
import { charsetLabel, colorRef, SvgDevice, type Font, type GdiObject, type Pt } from './gdi';
import type { MetafileSvg } from './emf';

const MAX_RECORDS = 500_000;

export function convertWmf(bytes: Uint8Array): MetafileSvg {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  let placeable: { box: [number, number, number, number]; inch: number } | undefined;
  if (bytes.length >= 22 && v.getUint32(0, true) === 0x9ac6cdd7) {
    const [l, t, r, b] = [v.getInt16(6, true), v.getInt16(8, true), v.getInt16(10, true), v.getInt16(12, true)];
    placeable = { box: [Math.min(l, r), Math.min(t, b), Math.abs(r - l), Math.abs(b - t)], inch: v.getUint16(14, true) || 1440 };
    p = 22;
  }
  if (p + 18 > bytes.length) throw new Error('Not a WMF file.');
  const type = v.getUint16(p, true);
  const headerWords = v.getUint16(p + 2, true);
  if ((type !== 1 && type !== 2) || headerWords !== 9) throw new Error('Not a WMF file.');
  p += 18;
  const first = p;

  const i16 = (o: number) => v.getInt16(o, true);
  const u16 = (o: number) => v.getUint16(o, true);

  // The first window origin and extent define the picture's own coordinate space.
  let org: Pt | undefined;
  let ext: Pt | undefined;
  for (let q = first, n = 0; q + 6 <= bytes.length && n < MAX_RECORDS && !(org && ext); n++) {
    const size = v.getUint32(q, true) * 2;
    const fn = u16(q + 4);
    if (size < 6 || q + size > bytes.length) break;
    if (fn === 0x020b) org = [i16(q + 8), i16(q + 6)];
    if (fn === 0x020c) ext = [i16(q + 8), i16(q + 6)];
    if (fn === 0) break;
    q += size;
  }
  const baseOrg: Pt = org ?? (placeable ? [placeable.box[0], placeable.box[1]] : [0, 0]);
  const baseExt: Pt = ext ? [Math.abs(ext[0]) || 1, Math.abs(ext[1]) || 1] : placeable ? [placeable.box[2] || 1, placeable.box[3] || 1] : [1000, 1000];

  const dev = new SvgDevice();
  dev.wmfBase = { org: baseOrg, ext: baseExt };
  dev.s.windowOrg = org ?? baseOrg;
  dev.s.windowExt = ext ?? baseExt;

  const objects: Array<GdiObject | undefined> = [];
  const add = (o: GdiObject) => {
    let i = objects.indexOf(undefined);
    if (i < 0) i = objects.length;
    objects[i] = o;
  };
  const decode = (b: Uint8Array) => new TextDecoder(charsetLabel(dev.s.font.charset)).decode(b);

  for (let n = 0; p + 6 <= bytes.length && n < MAX_RECORDS; n++) {
    const size = v.getUint32(p, true) * 2;
    const fn = u16(p + 4);
    if (size < 6 || p + size > bytes.length) break;
    const r = p + 6; // parameters
    const end = p + size;
    p = end;
    if (fn === 0) break;
    try {
      switch (fn) {
        case 0x001e:
          dev.save();
          break;
        case 0x0127:
          dev.restore(i16(r));
          break;
        case 0x0102:
          dev.s.bkMode = u16(r);
          break;
        case 0x0103:
          dev.s.mapMode = u16(r);
          break;
        case 0x0106:
          dev.s.polyFill = u16(r);
          break;
        case 0x012e:
          dev.s.textAlign = u16(r);
          break;
        case 0x0201:
          dev.s.bkColor = colorRef(v, r);
          break;
        case 0x0209:
          dev.s.textColor = colorRef(v, r);
          break;
        case 0x020b:
          dev.s.windowOrg = [i16(r + 2), i16(r)];
          break;
        case 0x020c:
          dev.s.windowExt = [i16(r + 2), i16(r)];
          break;
        case 0x020f:
          dev.s.windowOrg = [dev.s.windowOrg[0] + i16(r + 2), dev.s.windowOrg[1] + i16(r)];
          break;
        case 0x0410: {
          const [yd, yn, xd, xn] = [i16(r), i16(r + 2), i16(r + 4), i16(r + 6)];
          if (xd && yd) dev.s.windowExt = [(dev.s.windowExt[0] * xn) / xd, (dev.s.windowExt[1] * yn) / yd];
          break;
        }
        case 0x0214:
          dev.moveTo([i16(r + 2), i16(r)]);
          break;
        case 0x0213:
          dev.lineTo([i16(r + 2), i16(r)]);
          break;
        case 0x041b:
          dev.rect(i16(r + 6), i16(r + 4), i16(r + 2), i16(r));
          break;
        case 0x0418:
          dev.ellipse(i16(r + 6), i16(r + 4), i16(r + 2), i16(r));
          break;
        case 0x061c:
          dev.roundRect(i16(r + 10), i16(r + 8), i16(r + 6), i16(r + 4), i16(r + 2), i16(r));
          break;
        case 0x0817: // ARC
        case 0x081a: // PIE
        case 0x0830: {
          // CHORD
          const kind = fn === 0x0817 ? 'arc' : fn === 0x081a ? 'pie' : 'chord';
          dev.arc(kind, i16(r + 14), i16(r + 12), i16(r + 10), i16(r + 8), [i16(r + 6), i16(r + 4)], [i16(r + 2), i16(r)]);
          break;
        }
        case 0x0324: // POLYGON
        case 0x0325: {
          // POLYLINE
          const count = i16(r);
          const pts: Pt[] = [];
          for (let i = 0; i < count && r + 2 + i * 4 + 4 <= end; i++) pts.push([i16(r + 2 + i * 4), i16(r + 4 + i * 4)]);
          dev.poly(pts, fn === 0x0324, fn === 0x0324);
          break;
        }
        case 0x0538: {
          // POLYPOLYGON
          const nPolys = u16(r);
          const counts = Array.from({ length: nPolys }, (_, i) => u16(r + 2 + i * 2));
          let at = r + 2 + nPolys * 2;
          const polys = counts.map((c) => {
            const pts: Pt[] = [];
            for (let i = 0; i < c && at + 4 <= end; i++, at += 4) pts.push([i16(at), i16(at + 2)]);
            return pts;
          });
          dev.polyPoly(polys, true);
          break;
        }
        case 0x0521: {
          // TEXTOUT: count, string (padded), y, x
          const count = u16(r);
          const strEnd = r + 2 + count + (count % 2);
          dev.text(decode(bytes.subarray(r + 2, r + 2 + count)), [i16(strEnd + 2), i16(strEnd)]);
          break;
        }
        case 0x0a32: {
          // EXTTEXTOUT: y, x, count, options, [rect], string (padded), [dx]
          const y = i16(r);
          const x = i16(r + 2);
          const count = u16(r + 4);
          const options = u16(r + 6);
          let at = r + 8;
          let rect: [number, number, number, number] | undefined;
          if (options & 0x0006) {
            rect = [i16(at), i16(at + 2), i16(at + 4), i16(at + 6)];
            at += 8;
          }
          const text = decode(bytes.subarray(at, Math.min(at + count, end)));
          at += count + (count % 2);
          const dx = at + count * 2 <= end ? Array.from({ length: count }, (_, i) => i16(at + i * 2)) : undefined;
          dev.text(text, [x, y], dx, options & 2 ? rect : undefined);
          break;
        }
        case 0x02fa:
          add({ kind: 'pen', style: u16(r), width: i16(r + 2), color: colorRef(v, r + 6) });
          break;
        case 0x02fc:
          add({ kind: 'brush', style: u16(r), color: colorRef(v, r + 2), hatch: u16(r + 6) });
          break;
        case 0x02fb: {
          let face = '';
          for (let i = 0; i < 32 && r + 18 + i < end; i++) {
            const c = bytes[r + 18 + i]!;
            if (!c) break;
            face += String.fromCharCode(c);
          }
          const font: Font = {
            kind: 'font',
            height: i16(r),
            escapement: i16(r + 4),
            weight: i16(r + 8),
            italic: !!bytes[r + 10],
            underline: !!bytes[r + 11],
            strike: !!bytes[r + 12],
            charset: bytes[r + 13]!,
            face,
          };
          add(font);
          break;
        }
        case 0x0142: {
          // DIBCREATEPATTERNBRUSH: style, colour usage, DIB
          const img = dev.dib(bytes.subarray(r + 4, end));
          add(img ? { kind: 'brush', style: 3, color: '#808080', hatch: 0, image: img } : { kind: 'brush', style: 0, color: '#808080', hatch: 0 });
          break;
        }
        case 0x00f7: // CREATEPALETTE
        case 0x01f9: // CREATEPATTERNBRUSH (old bitmaps)
        case 0x06ff: // CREATEREGION
          add({ kind: 'other' });
          break;
        case 0x012d: {
          const o = objects[u16(r)];
          if (o?.kind === 'pen') dev.s.pen = o;
          else if (o?.kind === 'brush') dev.s.brush = o;
          else if (o?.kind === 'font') dev.s.font = o;
          break;
        }
        case 0x01f0:
          objects[u16(r)] = undefined;
          break;
        case 0x0416: // INTERSECTCLIPRECT
        case 0x0415: // EXCLUDECLIPRECT
          dev.addClip(dev.logicalRectPath(i16(r + 6), i16(r + 4), i16(r + 2), i16(r)), fn === 0x0415 ? 4 : 1);
          break;
        case 0x012c: // SELECTCLIPREGION: regions aren't decoded; drop clipping rather than hide content
          dev.clearClip();
          break;
        case 0x0f43: {
          // STRETCHDIB
          const rop = v.getUint32(r, true);
          if (rop === 0x008800c6) break;
          const img = dev.dib(bytes.subarray(r + 22, end));
          if (img) dev.image(img, i16(r + 20), i16(r + 18), i16(r + 16), i16(r + 14), [i16(r + 12), i16(r + 10), i16(r + 8), i16(r + 6)]);
          break;
        }
        case 0x0b41: {
          // DIBSTRETCHBLT (without a bitmap it is a pattern fill)
          const rop = v.getUint32(r, true);
          const hasDib = end - (r + 20) > 40;
          if (!hasDib) {
            const [h, w, y, x] = [i16(r + 12), i16(r + 14), i16(r + 16), i16(r + 18)];
            const paint = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : dev.fillPaint();
            dev.fillDevice(dev.logicalRectPath(x, y, x + w, y + h), paint);
            break;
          }
          if (rop === 0x008800c6) break;
          const img = dev.dib(bytes.subarray(r + 20, end));
          if (img) dev.image(img, i16(r + 18), i16(r + 16), i16(r + 14), i16(r + 12), [i16(r + 10), i16(r + 8), i16(r + 6), i16(r + 4)]);
          break;
        }
        case 0x0940: {
          // DIBBITBLT
          const rop = v.getUint32(r, true);
          const hasDib = end - (r + 16) > 40;
          if (!hasDib) {
            const [h, w, y, x] = [i16(r + 8), i16(r + 10), i16(r + 12), i16(r + 14)];
            const paint = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : dev.fillPaint();
            dev.fillDevice(dev.logicalRectPath(x, y, x + w, y + h), paint);
            break;
          }
          if (rop === 0x008800c6) break;
          const img = dev.dib(bytes.subarray(r + 16, end));
          const [h, w, y, x] = [i16(r + 8), i16(r + 10), i16(r + 12), i16(r + 14)];
          if (img) dev.image(img, x, y, w, h, [i16(r + 6), i16(r + 4), w, h]);
          break;
        }
        case 0x061d: {
          // PATBLT
          const rop = v.getUint32(r, true);
          const [h, w, y, x] = [i16(r + 4), i16(r + 6), i16(r + 8), i16(r + 10)];
          const paint = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : dev.fillPaint();
          dev.fillDevice(dev.logicalRectPath(x, y, x + w, y + h), paint);
          break;
        }
        default:
          break;
      }
    } catch {
      // Damaged record: skip it.
    }
  }

  // Natural size: the placeable header's inch scale, else the picture's own units as pixels
  // (scaled down when they are clearly not pixels).
  let width: number;
  let height: number;
  if (placeable) {
    width = (placeable.box[2] / placeable.inch) * 96;
    height = (placeable.box[3] / placeable.inch) * 96;
  } else {
    const k = Math.max(baseExt[0], baseExt[1]) > 2000 ? 800 / Math.max(baseExt[0], baseExt[1]) : 1;
    width = baseExt[0] * k;
    height = baseExt[1] * k;
  }
  return { svg: dev.toSvg([baseOrg[0], baseOrg[1], baseExt[0], baseExt[1]], width || 1, height || 1), width: width || 1, height: height || 1 };
}
