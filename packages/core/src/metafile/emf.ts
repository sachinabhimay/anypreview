/**
 * Enhanced Metafile (EMF, MS-EMF) → SVG. Records are replayed against an SvgDevice. EMF+ (GDI+)
 * records travel inside comment records alongside an EMF fallback, which is what gets drawn.
 */
import { charsetLabel, colorRef, SvgDevice, stockObject, type Brush, type Font, type GdiObject, type Pen, type Pt } from './gdi';
import { convertWmf } from './wmf';

export interface MetafileSvg {
  svg: string;
  /** Natural size in CSS pixels. */
  width: number;
  height: number;
}

const MAX_RECORDS = 500_000;

export function convertEmf(bytes: Uint8Array): MetafileSvg {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 88 || v.getUint32(0, true) !== 1) throw new Error('Not an EMF file.');
  const bounds = [v.getInt32(8, true), v.getInt32(12, true), v.getInt32(16, true), v.getInt32(20, true)] as const;
  const frame = [v.getInt32(24, true), v.getInt32(28, true), v.getInt32(32, true), v.getInt32(36, true)] as const;
  const devW = v.getInt32(72, true);
  const devH = v.getInt32(76, true);
  const mmW = v.getInt32(80, true);
  const mmH = v.getInt32(84, true);

  const dev = new SvgDevice();
  // Device pixels per millimetre, from the reference device.
  const pxPerMmX = mmW > 0 && devW > 0 ? devW / mmW : 96 / 25.4;
  const pxPerMmY = mmH > 0 && devH > 0 ? devH / mmH : 96 / 25.4;
  dev.pxPerMm = (pxPerMmX + pxPerMmY) / 2;

  const objects = new Map<number, GdiObject>();
  const select = (ih: number) => {
    const o = ih & 0x80000000 ? stockObject(ih & 0x7fffffff) : objects.get(ih);
    if (!o) return;
    if (o.kind === 'pen') dev.s.pen = o;
    else if (o.kind === 'brush') dev.s.brush = o;
    else if (o.kind === 'font') dev.s.font = o;
  };
  const i32 = (o: number) => v.getInt32(o, true);
  const u32 = (o: number) => v.getUint32(o, true);
  const pointsL = (o: number, n: number): Pt[] => Array.from({ length: n }, (_, i) => [i32(o + i * 8), i32(o + i * 8 + 4)] as Pt);
  const pointsS = (o: number, n: number): Pt[] => Array.from({ length: n }, (_, i) => [v.getInt16(o + i * 4, true), v.getInt16(o + i * 4 + 2, true)] as Pt);
  const sub = (start: number, off: number, len: number) => (off && len && start + off + len <= bytes.length ? bytes.subarray(start + off, start + off + len) : undefined);
  const xform = (o: number): [number, number, number, number, number, number] => [
    v.getFloat32(o, true), v.getFloat32(o + 4, true), v.getFloat32(o + 8, true), v.getFloat32(o + 12, true), v.getFloat32(o + 16, true), v.getFloat32(o + 20, true),
  ];
  const regionRects = (o: number, size: number): Array<[number, number, number, number]> => {
    if (size < 32) return [];
    const n = u32(o + 8);
    const out: Array<[number, number, number, number]> = [];
    for (let i = 0; i < n && o + 32 + i * 16 + 16 <= bytes.length && i < 10000; i++) {
      const p = o + 32 + i * 16;
      out.push([i32(p), i32(p + 4), i32(p + 8), i32(p + 12)]);
    }
    return out;
  };
  /** Bitmap records: BITBLT-style source plus destination. */
  const blit = (r: number, dest: [number, number, number, number], srcAt: number, rop: number, opacity = 1, srcSize?: [number, number]) => {
    // From xSrc: ySrc +4, xformSrc +8 (24 bytes), crBkColorSrc +32, iUsageSrc +36, then offsets.
    const info = sub(r, u32(srcAt + 40), u32(srcAt + 44));
    const bits = sub(r, u32(srcAt + 48), u32(srcAt + 52));
    const [x, y, w, h] = dest;
    if (!info) {
      // No source bitmap: a pattern fill (PATCOPY), or white / black.
      const paint = rop === 0x00ff0062 ? '#ffffff' : rop === 0x00000042 ? '#000000' : rop === 0x00f00021 ? dev.fillPaint() : undefined;
      if (paint) dev.fillDevice(dev.logicalRectPath(x, y, x + w, y + h), paint);
      return;
    }
    // A monochrome AND mask of a transparent icon: drawing it would leave black boxes.
    if (rop === 0x008800c6) return;
    const img = dev.dib(info, bits);
    if (!img) return;
    const sx = i32(srcAt);
    const sy = i32(srcAt + 4);
    const [sw, sh] = srcSize ?? [Math.abs(w), Math.abs(h)];
    dev.image(img, x, y, w, h, [sx, sy, sw, sh], opacity);
  };

  let emfPlus = false;
  /** A WMF carried in an EMR_COMMENT_WINDOWS_METAFILE comment. */
  let embeddedWmf: Uint8Array | undefined;
  let p = 0;
  for (let count = 0; p + 8 <= bytes.length && count < MAX_RECORDS; count++) {
    const type = u32(p);
    const size = u32(p + 4);
    if (size < 8 || size % 4 || p + size > bytes.length) break;
    const r = p;
    p += size;
    try {
      switch (type) {
        case 14: // EOF
          p = bytes.length;
          break;
        case 2: // POLYBEZIER
          dev.bezier(pointsL(r + 28, u32(r + 24)), false);
          break;
        case 85:
          dev.bezier(pointsS(r + 28, u32(r + 24)), false);
          break;
        case 3: // POLYGON
          dev.poly(pointsL(r + 28, u32(r + 24)), true, true);
          break;
        case 86:
          dev.poly(pointsS(r + 28, u32(r + 24)), true, true);
          break;
        case 4: // POLYLINE
          dev.poly(pointsL(r + 28, u32(r + 24)), false, false);
          break;
        case 87:
          dev.poly(pointsS(r + 28, u32(r + 24)), false, false);
          break;
        case 5: // POLYBEZIERTO
          dev.bezier(pointsL(r + 28, u32(r + 24)), true);
          break;
        case 88:
          dev.bezier(pointsS(r + 28, u32(r + 24)), true);
          break;
        case 6: // POLYLINETO
          dev.polylineTo(pointsL(r + 28, u32(r + 24)));
          break;
        case 89:
          dev.polylineTo(pointsS(r + 28, u32(r + 24)));
          break;
        case 7: // POLYPOLYLINE
        case 8: // POLYPOLYGON
        case 90:
        case 91: {
          const n = u32(r + 24);
          const counts = Array.from({ length: Math.min(n, 100000) }, (_, i) => u32(r + 32 + i * 4));
          let at = r + 32 + n * 4;
          const short = type >= 90;
          const polys = counts.map((c) => {
            const pts = short ? pointsS(at, c) : pointsL(at, c);
            at += c * (short ? 4 : 8);
            return pts;
          });
          dev.polyPoly(polys, type === 8 || type === 91);
          break;
        }
        case 9:
          dev.s.windowExt = [i32(r + 8), i32(r + 12)];
          break;
        case 10:
          dev.s.windowOrg = [i32(r + 8), i32(r + 12)];
          break;
        case 11:
          dev.s.viewportExt = [i32(r + 8), i32(r + 12)];
          break;
        case 12:
          dev.s.viewportOrg = [i32(r + 8), i32(r + 12)];
          break;
        case 31: // SCALEVIEWPORTEXTEX
        case 32: {
          const [xn, xd, yn, yd] = [i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20)];
          const target = type === 31 ? 'viewportExt' : 'windowExt';
          if (xd && yd) dev.s[target] = [(dev.s[target][0] * xn) / xd, (dev.s[target][1] * yn) / yd];
          break;
        }
        case 17:
          dev.s.mapMode = u32(r + 8);
          break;
        case 18:
          dev.s.bkMode = u32(r + 8);
          break;
        case 19:
          dev.s.polyFill = u32(r + 8);
          break;
        case 22:
          dev.s.textAlign = u32(r + 8);
          break;
        case 24:
          dev.s.textColor = colorRef(v, r + 8);
          break;
        case 25:
          dev.s.bkColor = colorRef(v, r + 8);
          break;
        case 27: // MOVETOEX
          dev.moveTo([i32(r + 8), i32(r + 12)]);
          break;
        case 29: // EXCLUDECLIPRECT
        case 30: // INTERSECTCLIPRECT
          dev.addClip(dev.logicalRectPath(i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20)), type === 29 ? 4 : 1);
          break;
        case 33:
          dev.save();
          break;
        case 34:
          dev.restore(i32(r + 8));
          break;
        case 35:
          dev.setWorld(xform(r + 8));
          break;
        case 36:
          dev.modifyWorld(xform(r + 8), u32(r + 32));
          break;
        case 37:
          select(u32(r + 8));
          break;
        case 38: {
          // CREATEPEN: LOGPEN
          const pen: Pen = { kind: 'pen', style: u32(r + 12), width: i32(r + 16), color: colorRef(v, r + 24) };
          objects.set(u32(r + 8), pen);
          break;
        }
        case 95: {
          // EXTCREATEPEN: LOGPEN_EX, with user dash entries
          const style = u32(r + 28);
          const nEntries = u32(r + 48);
          const brushStyle = u32(r + 36);
          const pen: Pen = {
            kind: 'pen',
            style: brushStyle === 1 ? 5 : style,
            width: u32(r + 32),
            color: colorRef(v, r + 40),
            dashes: (style & 0x0f) === 7 && nEntries ? Array.from({ length: Math.min(nEntries, 16) }, (_, i) => u32(r + 52 + i * 4)) : undefined,
          };
          objects.set(u32(r + 8), pen);
          break;
        }
        case 39: {
          const brush: Brush = { kind: 'brush', style: u32(r + 12), color: colorRef(v, r + 16), hatch: u32(r + 20) };
          objects.set(u32(r + 8), brush);
          break;
        }
        case 93: // CREATEMONOBRUSH
        case 94: {
          // CREATEDIBPATTERNBRUSHPT
          const info = sub(r, u32(r + 16), u32(r + 20));
          const img = info ? dev.dib(info, sub(r, u32(r + 24), u32(r + 28))) : undefined;
          objects.set(u32(r + 8), img ? { kind: 'brush', style: 3, color: '#808080', hatch: 0, image: img } : { kind: 'brush', style: 0, color: '#808080', hatch: 0 });
          break;
        }
        case 82: {
          // EXTCREATEFONTINDIRECTW: LOGFONTW
          const o = r + 12;
          let face = '';
          for (let i = 0; i < 32; i++) {
            const c = v.getUint16(o + 28 + i * 2, true);
            if (!c) break;
            face += String.fromCharCode(c);
          }
          const font: Font = {
            kind: 'font',
            height: i32(o),
            escapement: i32(o + 8),
            weight: i32(o + 16),
            italic: !!bytes[o + 20],
            underline: !!bytes[o + 21],
            strike: !!bytes[o + 22],
            charset: bytes[o + 23]!,
            face,
          };
          objects.set(u32(r + 8), font);
          break;
        }
        case 40:
          objects.delete(u32(r + 8));
          break;
        case 49: // CREATEPALETTE
        case 99: // CREATECOLORSPACE
        case 122:
          objects.set(u32(r + 8), { kind: 'other' });
          break;
        case 41: {
          // ANGLEARC: center, radius, start and sweep angles (degrees, counter-clockwise)
          const [cx, cy, rad] = [i32(r + 8), i32(r + 12), u32(r + 16)];
          const a0 = (v.getFloat32(r + 20, true) * Math.PI) / 180;
          const sw = (v.getFloat32(r + 24, true) * Math.PI) / 180;
          const pts: Pt[] = [];
          const n = Math.max(8, Math.ceil(Math.abs(sw) / (Math.PI / 36)));
          for (let i = 0; i <= n; i++) pts.push([cx + rad * Math.cos(a0 + (sw * i) / n), cy - rad * Math.sin(a0 + (sw * i) / n)]);
          dev.lineTo(pts[0]!);
          dev.polylineTo(pts.slice(1));
          break;
        }
        case 42:
          dev.ellipse(i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20));
          break;
        case 43:
          dev.rect(i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20));
          break;
        case 44:
          dev.roundRect(i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20), i32(r + 24), i32(r + 28));
          break;
        case 45: // ARC
        case 46: // CHORD
        case 47: // PIE
        case 55: {
          // ARCTO
          const kind = type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcto';
          dev.arc(kind, i32(r + 8), i32(r + 12), i32(r + 16), i32(r + 20), [i32(r + 24), i32(r + 28)], [i32(r + 32), i32(r + 36)]);
          break;
        }
        case 54:
          dev.lineTo([i32(r + 8), i32(r + 12)]);
          break;
        case 56: {
          // POLYDRAW: points with per-point types
          const n = u32(r + 24);
          const pts = pointsL(r + 28, n);
          const types = bytes.subarray(r + 28 + n * 8, r + 28 + n * 9);
          for (let i = 0; i < n; i++) {
            const t = types[i]! & ~1;
            if (t === 6) dev.moveTo(pts[i]!);
            else if (t === 2) dev.lineTo(pts[i]!);
            else if (t === 4 && i + 2 < n) {
              dev.bezier([pts[i]!, pts[i + 1]!, pts[i + 2]!], true);
              i += 2;
            }
            if (types[i]! & 1) dev.closeFigure();
          }
          break;
        }
        case 57:
          dev.s.arcClockwise = u32(r + 8) === 2;
          break;
        case 59:
          dev.beginPath();
          break;
        case 60:
          dev.endPath();
          break;
        case 61:
          dev.closeFigure();
          break;
        case 62:
          dev.fillPath(true, false);
          break;
        case 63:
          dev.fillPath(true, true);
          break;
        case 64:
          dev.fillPath(false, true);
          break;
        case 67:
          dev.clipPath(u32(r + 8));
          break;
        case 68: // ABORTPATH
          dev.beginPath();
          dev.fillPath(false, false);
          break;
        case 70: {
          // GDICOMMENT: EMF+ (GDI+) records travel here; we draw the plain EMF fallback.
          // The first EMF+ record is its header; without the "dual" flag the EMF records are only
          // a placeholder and the picture can't be drawn from them.
          if (u32(r + 12) === 0x2b464d45 && v.getUint16(r + 16, true) === 0x4001 && !(v.getUint16(r + 18, true) & 1)) emfPlus = true;
          // Public "GDIC" comment holding a whole WMF (version, checksum, flags, size, then the file).
          if (u32(r + 12) === 0x43494447 && u32(r + 16) === 0x80000001 && !embeddedWmf) {
            const len = u32(r + 32);
            embeddedWmf = bytes.subarray(r + 36, Math.min(bytes.length, r + 36 + len));
          }
          break;
        }
        case 71: {
          // FILLRGN
          const ih = u32(r + 28);
          const brush = ih & 0x80000000 ? stockObject(ih & 0x7fffffff) : objects.get(ih);
          const rects = regionRects(r + 32, u32(r + 24));
          if (brush?.kind === 'brush' && rects.length) dev.fillDevice(dev.rectsPath(rects), dev.fillPaint(brush));
          break;
        }
        case 74: {
          // PAINTRGN
          const rects = regionRects(r + 28, u32(r + 24));
          if (rects.length) dev.fillDevice(dev.rectsPath(rects), dev.fillPaint());
          break;
        }
        case 75: {
          // EXTSELECTCLIPRGN (device units); an empty region with RGN_COPY resets clipping
          const cb = u32(r + 8);
          const mode = u32(r + 12);
          if (!cb) {
            if (mode === 5) dev.clearClip();
            break;
          }
          const rects = regionRects(r + 16, cb);
          dev.addClip(rects.length ? dev.rectsPath(rects) : 'M0 0', mode === 2 ? 1 : mode);
          break;
        }
        case 76: // BITBLT
          blit(r, [i32(r + 24), i32(r + 28), i32(r + 32), i32(r + 36)], r + 44, u32(r + 40));
          break;
        case 77: // STRETCHBLT
          blit(r, [i32(r + 24), i32(r + 28), i32(r + 32), i32(r + 36)], r + 44, u32(r + 40), 1, [i32(r + 100), i32(r + 104)]);
          break;
        case 114: {
          // ALPHABLEND: constant alpha in the blend function
          const alpha = bytes[r + 42]! / 255;
          blit(r, [i32(r + 24), i32(r + 28), i32(r + 32), i32(r + 36)], r + 44, 0x00cc0020, alpha, [i32(r + 100), i32(r + 104)]);
          break;
        }
        case 116: // TRANSPARENTBLT
          blit(r, [i32(r + 24), i32(r + 28), i32(r + 32), i32(r + 36)], r + 44, 0x00cc0020, 1, [i32(r + 100), i32(r + 104)]);
          break;
        case 81: {
          // STRETCHDIBITS
          const info = sub(r, u32(r + 48), u32(r + 52));
          const rop = u32(r + 68);
          if (!info || rop === 0x008800c6) break;
          const img = dev.dib(info, sub(r, u32(r + 56), u32(r + 60)));
          if (img) dev.image(img, i32(r + 24), i32(r + 28), i32(r + 72), i32(r + 76), [i32(r + 32), i32(r + 36), i32(r + 40), i32(r + 44)]);
          break;
        }
        case 80: {
          // SETDIBITSTODEVICE
          const info = sub(r, u32(r + 48), u32(r + 52));
          const img = info ? dev.dib(info, sub(r, u32(r + 56), u32(r + 60))) : undefined;
          if (img) dev.image(img, i32(r + 24), i32(r + 28), i32(r + 40), i32(r + 44), [i32(r + 32), i32(r + 36), i32(r + 40), i32(r + 44)]);
          break;
        }
        case 83: // EXTTEXTOUTA
        case 84: {
          // EXTTEXTOUTW
          const t = r + 36;
          const ref: Pt = [i32(t), i32(t + 4)];
          const n = u32(t + 8);
          const offString = u32(t + 12);
          const options = u32(t + 16);
          const rect: [number, number, number, number] = [i32(t + 20), i32(t + 24), i32(t + 28), i32(t + 32)];
          const offDx = u32(t + 36);
          if (n > 100000 || r + offString > bytes.length) break;
          let text: string;
          if (type === 84) {
            text = '';
            for (let i = 0; i < n && r + offString + i * 2 + 2 <= r + size; i++) text += String.fromCharCode(v.getUint16(r + offString + i * 2, true));
          } else {
            text = new TextDecoder(charsetLabel(dev.s.font.charset)).decode(bytes.subarray(r + offString, Math.min(r + offString + n, r + size)));
          }
          // ETO_PDY (0x2000): dx holds x and y advances.
          const step = options & 0x2000 ? 8 : 4;
          const dx = offDx ? Array.from({ length: n }, (_, i) => (r + offDx + i * step + 4 <= r + size ? i32(r + offDx + i * step) : 0)) : undefined;
          dev.text(text, ref, dx, options & 2 ? rect : undefined);
          break;
        }
        case 108: {
          // SMALLTEXTOUT
          const ref: Pt = [i32(r + 8), i32(r + 12)];
          const n = u32(r + 16);
          const options = u32(r + 20);
          let at = r + 36;
          let rect: [number, number, number, number] | undefined;
          if (!(options & 0x100)) {
            rect = [i32(at), i32(at + 4), i32(at + 8), i32(at + 12)];
            at += 16;
          }
          const text = options & 0x200 ? new TextDecoder(charsetLabel(dev.s.font.charset)).decode(bytes.subarray(at, at + n)) : String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint16(at + i * 2, true)));
          dev.text(text, ref, undefined, options & 2 ? rect : undefined);
          break;
        }
        case 118: {
          // GRADIENTFILL: rectangles (horizontal / vertical) or triangles (averaged)
          const nVer = u32(r + 24);
          const nTri = u32(r + 28);
          const mode = u32(r + 32);
          const verts = Array.from({ length: Math.min(nVer, 10000) }, (_, i) => {
            const o = r + 36 + i * 16;
            const c = [v.getUint16(o + 8, true), v.getUint16(o + 10, true), v.getUint16(o + 12, true)].map((x) => (x >> 8).toString(16).padStart(2, '0'));
            return { p: [i32(o), i32(o + 4)] as Pt, color: `#${c.join('')}` };
          });
          let o = r + 36 + nVer * 16;
          const m = dev.matrix();
          for (let i = 0; i < Math.min(nTri, 10000); i++) {
            if (mode === 2) {
              const tri = [u32(o), u32(o + 4), u32(o + 8)].map((k) => verts[k]).filter((x) => !!x);
              o += 12;
              if (tri.length === 3) dev.fillDevice(`M${tri.map((t) => dev.pt(t.p, m)).join(' L')} Z`, tri[0]!.color);
            } else {
              const a = verts[u32(o)];
              const b = verts[u32(o + 4)];
              o += 8;
              if (!a || !b) continue;
              const d = dev.logicalRectPath(a.p[0], a.p[1], b.p[0], b.p[1]);
              dev.fillDevice(d, dev.linearGradient([a.color, b.color], mode === 0, dev.map(a.p, m), dev.map(b.p, m)));
            }
          }
          break;
        }
        default:
          break;
      }
    } catch {
      // A damaged record: skip it and keep drawing the rest.
    }
  }

  // Nothing drawn by the EMF records themselves: show the embedded WMF if there is one.
  if (dev.empty && embeddedWmf) {
    try {
      return convertWmf(embeddedWmf);
    } catch {
      // fall through
    }
  }
  if (emfPlus) throw new Error('This picture is drawn only with EMF+ (GDI+) records, which are not supported yet.');

  // View box: the bounds the file declares (device pixels, inclusive); else the frame.
  const frameToPx = (v1: number, perMm: number) => (v1 / 100) * perMm;
  let box: [number, number, number, number];
  if (bounds[2] > bounds[0] && bounds[3] > bounds[1]) box = [bounds[0], bounds[1], bounds[2] - bounds[0] + 1, bounds[3] - bounds[1] + 1];
  else box = [frameToPx(frame[0], pxPerMmX), frameToPx(frame[1], pxPerMmY), frameToPx(frame[2] - frame[0], pxPerMmX), frameToPx(frame[3] - frame[1], pxPerMmY)];
  // Natural size from the frame (0.01 mm), at 96 dpi.
  const fw = ((frame[2] - frame[0]) / 2540) * 96;
  const fh = ((frame[3] - frame[1]) / 2540) * 96;
  const width = fw > 1 ? fw : box[2];
  const height = fh > 1 ? fh : box[3];
  return { svg: dev.toSvg(box, width, height), width, height };
}

/** EMF or WMF bytes → SVG, by signature. */
export function metafileToSvg(bytes: Uint8Array): MetafileSvg {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 44 && v.getUint32(0, true) === 1 && v.getUint32(40, true) === 0x464d4520) return convertEmf(bytes);
  return convertWmf(bytes);
}
