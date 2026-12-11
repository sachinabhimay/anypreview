/**
 * OfficeArt (MS-ODRAW) as PowerPoint 97–2003 stores it: shape property tables (FOPT), colours,
 * shape types mapped to the DrawingML preset names our geometry knows, and freeform paths.
 */
import type { GeometryPath } from '../pptx/types';
import { Cursor, type Rec } from './records';

export const RT = {
  dggContainer: 0xf000,
  bstoreContainer: 0xf001,
  dgContainer: 0xf002,
  spgrContainer: 0xf003,
  spContainer: 0xf004,
  fbse: 0xf007,
  fspgr: 0xf009,
  fsp: 0xf00a,
  fopt: 0xf00b,
  clientTextbox: 0xf00d,
  childAnchor: 0xf00f,
  clientAnchor: 0xf010,
  clientData: 0xf011,
  secondaryFopt: 0xf121,
  tertiaryFopt: 0xf122,
} as const;

export interface Prop {
  value: number;
  complex?: Uint8Array;
}

export type Props = Map<number, Prop>;

/** OfficeArtFOPT and friends: `instance` properties, then the complex data in the same order. */
export function readProps(r: Rec, into: Props = new Map()): Props {
  const c = Cursor.of(r);
  const n = Math.min(r.instance, Math.floor((r.end - r.start) / 6));
  const entries: Array<{ id: number; complex: boolean; value: number }> = [];
  for (let i = 0; i < n; i++) {
    const opid = c.u16();
    const value = c.u32();
    entries.push({ id: opid & 0x3fff, complex: (opid & 0x8000) !== 0, value });
  }
  for (const e of entries) {
    const prop: Prop = { value: e.value };
    if (e.complex) {
      // Complex data longer than what is left is cut to it.
      prop.complex = c.bytes(Math.min(e.value, c.left));
    }
    into.set(e.id, prop);
  }
  return into;
}

export const P = {
  rotation: 0x0004,
  textLeft: 0x0081,
  textTop: 0x0082,
  textRight: 0x0083,
  textBottom: 0x0084,
  wrapText: 0x0085,
  anchorText: 0x0087,
  textFlow: 0x0088,
  cropTop: 0x0100,
  cropBottom: 0x0101,
  cropLeft: 0x0102,
  cropRight: 0x0103,
  pib: 0x0104,
  geoLeft: 0x0140,
  geoTop: 0x0141,
  geoRight: 0x0142,
  geoBottom: 0x0143,
  vertices: 0x0145,
  segments: 0x0146,
  adjust: 0x0147,
  fillType: 0x0180,
  fillColor: 0x0181,
  fillOpacity: 0x0182,
  fillBackColor: 0x0183,
  fillBlip: 0x0186,
  fillAngle: 0x018b,
  fillFocus: 0x018c,
  fillShadeColors: 0x0197,
  fillBools: 0x01bf,
  lineColor: 0x01c0,
  lineWidth: 0x01cb,
  lineDashing: 0x01ce,
  lineStartArrow: 0x01d0,
  lineEndArrow: 0x01d1,
  lineStartWidth: 0x01d2,
  lineEndWidth: 0x01d4,
  lineCap: 0x01d7,
  lineBools: 0x01ff,
  shadowColor: 0x0201,
  shadowOffsetX: 0x0205,
  shadowOffsetY: 0x0206,
  shadowBools: 0x023f,
  name: 0x0380,
  description: 0x0381,
  groupBools: 0x03bf,
} as const;

export const num = (props: Props, id: number): number | undefined => props.get(id)?.value;
export const signed = (props: Props, id: number): number | undefined => {
  const v = num(props, id);
  return v === undefined ? undefined : v | 0;
};
/** 16.16 fixed point. */
export const fixed = (props: Props, id: number): number | undefined => {
  const v = signed(props, id);
  return v === undefined ? undefined : v / 65536;
};

/**
 * A flag from a boolean property set (MS-ODRAW 2.3.x): bit `bit` holds the value and bit `bit + 16`
 * says it is set. Older writers leave the "use" bits clear; then the value bit counts as is.
 */
export function flag(props: Props, id: number, bit: number, fallback: boolean): boolean {
  const v = num(props, id);
  if (v === undefined) return fallback;
  if (v >>> 16 === 0) return (v & (1 << bit)) !== 0;
  return (v & (1 << (bit + 16))) !== 0 ? (v & (1 << bit)) !== 0 : fallback;
}

/** UTF-16 text from a complex property, without its trailing NUL. */
export function stringProp(props: Props, id: number): string | undefined {
  const b = props.get(id)?.complex;
  if (!b) return undefined;
  let s = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    const ch = b[i]! | (b[i + 1]! << 8);
    if (ch === 0) break;
    s += String.fromCharCode(ch);
  }
  return s || undefined;
}

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

export interface ColorEnv {
  scheme: string[];
  /** The shape's own fill and line colours, for colours that refer to them. */
  fill?: string;
  line?: string;
  fillBack?: string;
}

/**
 * OfficeArtCOLORREF (MS-ODRAW 2.2.2): RGB, a scheme index, or a system colour index that can refer
 * to the shape's fill or line colour with a darken or lighten step (used by gradients and shadows).
 */
export function colorRef(v: number | undefined, env: ColorEnv): string | undefined {
  if (v === undefined) return undefined;
  const r = v & 0xff;
  const g = (v >>> 8) & 0xff;
  const b = (v >>> 16) & 0xff;
  const flags = v >>> 24;
  if (flags & 0x10) {
    // fSysIndex: red holds the source, green the procedure and blue its parameter.
    const base = r === 0xf0 ? env.fill : r === 0xf1 ? (env.line ?? env.fill) : r === 0xf2 ? env.line : r === 0xf5 ? env.fillBack : r === 0xf7 ? (env.fill ?? env.line) : undefined;
    if (!base) return undefined;
    return modify(base, g & 0x0f, b);
  }
  if (flags & 0x08) return env.scheme[r];
  return hex(r, g, b);
}

function modify(color: string, proc: number, param: number): string {
  const n = Number.parseInt(color.slice(1), 16);
  let [r, g, b] = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  if (proc === 1) [r, g, b] = [(r * param) / 255, (g * param) / 255, (b * param) / 255];
  else if (proc === 2) [r, g, b] = [255 - ((255 - r) * param) / 255, 255 - ((255 - g) * param) / 255, 255 - ((255 - b) * param) / 255];
  return hex(r, g, b);
}

/** MSOSPT shape types → DrawingML preset names (MS-ODRAW 2.4.24). */
const PRESETS: Record<number, string> = {
  1: 'rect',
  2: 'roundRect',
  3: 'ellipse',
  4: 'diamond',
  5: 'triangle',
  6: 'rtTriangle',
  7: 'parallelogram',
  8: 'trapezoid',
  9: 'hexagon',
  10: 'octagon',
  11: 'plus',
  12: 'star5',
  13: 'rightArrow',
  14: 'rightArrow',
  15: 'homePlate',
  16: 'cube',
  17: 'wedgeRoundRectCallout',
  18: 'star16',
  19: 'arc',
  20: 'line',
  21: 'plaque',
  22: 'can',
  23: 'donut',
  32: 'straightConnector1',
  33: 'bentConnector2',
  34: 'bentConnector3',
  35: 'bentConnector4',
  36: 'bentConnector5',
  37: 'curvedConnector2',
  38: 'curvedConnector3',
  39: 'curvedConnector4',
  40: 'curvedConnector5',
  41: 'callout1',
  42: 'callout2',
  43: 'callout3',
  44: 'accentCallout1',
  45: 'accentCallout2',
  46: 'accentCallout3',
  47: 'borderCallout1',
  48: 'borderCallout2',
  49: 'borderCallout3',
  50: 'accentBorderCallout1',
  51: 'accentBorderCallout2',
  52: 'accentBorderCallout3',
  53: 'ribbon',
  54: 'ribbon2',
  55: 'chevron',
  56: 'pentagon',
  57: 'noSmoking',
  58: 'star8',
  59: 'star16',
  60: 'star32',
  61: 'wedgeRectCallout',
  62: 'wedgeRoundRectCallout',
  63: 'wedgeEllipseCallout',
  64: 'wave',
  65: 'foldedCorner',
  66: 'leftArrow',
  67: 'downArrow',
  68: 'upArrow',
  69: 'leftRightArrow',
  70: 'upDownArrow',
  71: 'irregularSeal1',
  72: 'irregularSeal2',
  73: 'lightningBolt',
  74: 'heart',
  75: 'rect',
  76: 'quadArrow',
  77: 'leftArrowCallout',
  78: 'rightArrowCallout',
  79: 'upArrowCallout',
  80: 'downArrowCallout',
  81: 'leftRightArrowCallout',
  82: 'upDownArrowCallout',
  83: 'quadArrowCallout',
  84: 'bevel',
  85: 'leftBracket',
  86: 'rightBracket',
  87: 'leftBrace',
  88: 'rightBrace',
  89: 'leftUpArrow',
  90: 'bentUpArrow',
  91: 'bentArrow',
  92: 'star24',
  93: 'stripedRightArrow',
  94: 'notchedRightArrow',
  95: 'blockArc',
  96: 'smileyFace',
  97: 'verticalScroll',
  98: 'horizontalScroll',
  99: 'circularArrow',
  101: 'uturnArrow',
  102: 'curvedRightArrow',
  103: 'curvedLeftArrow',
  104: 'curvedUpArrow',
  105: 'curvedDownArrow',
  106: 'cloudCallout',
  107: 'ellipseRibbon',
  108: 'ellipseRibbon2',
  109: 'flowChartProcess',
  110: 'flowChartDecision',
  111: 'flowChartInputOutput',
  112: 'flowChartPredefinedProcess',
  113: 'flowChartInternalStorage',
  114: 'flowChartDocument',
  115: 'flowChartMultidocument',
  116: 'flowChartTerminator',
  117: 'flowChartPreparation',
  118: 'flowChartManualInput',
  119: 'flowChartManualOperation',
  120: 'flowChartConnector',
  121: 'flowChartPunchedCard',
  122: 'flowChartPunchedTape',
  123: 'flowChartSummingJunction',
  124: 'flowChartOr',
  125: 'flowChartCollate',
  126: 'flowChartSort',
  127: 'flowChartExtract',
  128: 'flowChartMerge',
  129: 'flowChartOfflineStorage',
  130: 'flowChartOnlineStorage',
  131: 'flowChartMagneticTape',
  132: 'flowChartMagneticDisk',
  133: 'flowChartMagneticDrum',
  134: 'flowChartDisplay',
  135: 'flowChartDelay',
  176: 'flowChartAlternateProcess',
  177: 'flowChartOffpageConnector',
  178: 'callout1',
  179: 'accentCallout1',
  180: 'borderCallout1',
  181: 'accentBorderCallout1',
  182: 'leftRightUpArrow',
  183: 'sun',
  184: 'moon',
  185: 'bracketPair',
  186: 'bracePair',
  187: 'star4',
  188: 'doubleWave',
  189: 'actionButtonBlank',
  190: 'actionButtonHome',
  191: 'actionButtonHelp',
  192: 'actionButtonInformation',
  193: 'actionButtonForwardNext',
  194: 'actionButtonBackPrevious',
  195: 'actionButtonEnd',
  196: 'actionButtonBeginning',
  197: 'actionButtonReturn',
  198: 'actionButtonDocument',
  199: 'actionButtonSound',
  200: 'actionButtonMovie',
  202: 'rect',
};

/** The preset name for a shape type, if we draw it as a preset. */
export const presetName = (shapeType: number): string | undefined => PRESETS[shapeType];

/** Shape types that are WordArt (text effects): drawn as their text. */
export const isWordArt = (shapeType: number) => shapeType >= 136 && shapeType <= 175;

/**
 * A freeform (shape type 0) from its vertices and segment commands (MS-ODRAW 2.3.6.x), scaled from
 * the geometry box (geoLeft..geoRight) to w × h.
 */
export function freeform(props: Props, w: number, h: number): GeometryPath[] | undefined {
  const verts = props.get(P.vertices)?.complex;
  if (!verts || verts.length < 6) return undefined;
  const points = readArray(verts, (c, size) => (size === 4 ? [c.i16(), c.i16()] : size === 8 ? [c.i32(), c.i32()] : (c.skip(size), [0, 0])));
  let left = signed(props, P.geoLeft) ?? 0;
  let top = signed(props, P.geoTop) ?? 0;
  let right = signed(props, P.geoRight) ?? 21600;
  let bottom = signed(props, P.geoBottom) ?? 21600;
  // Some writers leave the geometry box empty: take the vertices' own bounds.
  if (right <= left || bottom <= top) {
    left = Math.min(...points.map((p) => p[0]!));
    top = Math.min(...points.map((p) => p[1]!));
    right = Math.max(...points.map((p) => p[0]!));
    bottom = Math.max(...points.map((p) => p[1]!));
  }
  const sx = w / Math.max(1, right - left);
  const sy = h / Math.max(1, bottom - top);
  const pt = (i: number) => {
    const p = points[Math.min(i, points.length - 1)] ?? [0, 0];
    return `${((p[0]! - left) * sx).toFixed(2)} ${((p[1]! - top) * sy).toFixed(2)}`;
  };
  const segBytes = props.get(P.segments)?.complex;
  const segs = segBytes ? readArray(segBytes, (c, size) => (size === 2 ? c.u16() : (c.skip(size), 0))) : [];
  let d = '';
  let i = 0;
  const filled = { closed: false };
  if (!segs.length) {
    // No segment info: one polyline through every vertex.
    d = points.map((_, k) => `${k ? 'L' : 'M'}${pt(k)}`).join(' ');
  }
  for (const seg of segs) {
    const type = seg >> 13;
    const count = seg & 0x1fff;
    switch (type) {
      case 0: // lineTo
        for (let k = 0; k < Math.max(1, count); k++) d += ` L${pt(i++)}`;
        break;
      case 1: // curveTo
        for (let k = 0; k < Math.max(1, count); k++) {
          d += ` C${pt(i)} ${pt(i + 1)} ${pt(i + 2)}`;
          i += 3;
        }
        break;
      case 2: // moveTo
        d += ` M${pt(i++)}`;
        break;
      case 3: // close
        d += ' Z';
        filled.closed = true;
        break;
      case 4: // end
        break;
      default:
        // Escape codes (arcs and the like) we don't draw; their vertices are skipped.
        if (type === 5) i += count;
        break;
    }
    if (i > points.length + 3) break;
  }
  d = d.trim();
  if (!d.startsWith('M')) d = `M${pt(0)} ${d}`;
  return [{ d, fill: true, stroke: true }];
}

/** IMsoArray (MS-ODRAW 2.2.51): count, reserved count, element size; 0xFFF0 is a 4-byte size of 2-byte pairs. */
function readArray<T>(bytes: Uint8Array, read: (c: Cursor, size: number) => T): T[] {
  const c = new Cursor(bytes, 0, bytes.length);
  const n = c.u16();
  c.skip(2);
  let size = c.u16();
  if (size === 0xfff0) size = 4;
  const out: T[] = [];
  if (size === 0) return out;
  for (let k = 0; k < n && c.has(size); k++) out.push(read(c, size));
  return out;
}
