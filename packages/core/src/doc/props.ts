/**
 * Character, paragraph, table and section properties (MS-DOC 2.6) as the sprms set them, and
 * their conversion to the Word model's styles. Lengths in the file are twips (1/1440 inch).
 */
import type { BorderLine, Borders, LineSpacing, ParagraphStyle, RunStyle, TabStopDef } from '../docx/types';
import { op16, op32, op8, opI16, sprms, type Sprm } from './sprm';

/** Twips to CSS pixels. */
export const px = (twips: number) => twips / 15;

/** The 17 colours of the ico index (MS-DOC 2.9.119). */
const ICO = [undefined, '#000000', '#0000ff', '#00ffff', '#00ff00', '#ff00ff', '#ff0000', '#ffff00', '#ffffff', '#000080', '#008080', '#008000', '#800080', '#800000', '#808000', '#808080', '#c0c0c0'];
export const icoColor = (ico: number) => ICO[ico];

/** A COLORREF (red, green, blue, then 0xFF for "auto"). */
export function colorRef(v: number): string | undefined {
  if (v >>> 24 === 0xff) return undefined;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(v & 0xff)}${hex((v >> 8) & 0xff)}${hex((v >> 16) & 0xff)}`;
}

export interface ChpState {
  ftc: number;
  ftcFE?: number;
  hps: number;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  dstrike: boolean;
  caps: boolean;
  smallCaps: boolean;
  hidden: boolean;
  kul: number;
  color?: string;
  ulColor?: string;
  highlight?: string;
  shading?: string;
  iss: number;
  dxaSpace: number;
  // Special characters and objects.
  fSpec: boolean;
  fData: boolean;
  fObj: boolean;
  fOle2: boolean;
  picLocation?: number;
  symbol?: { ftc: number; xchar: number };
  /** Tracked deletion: not part of the document as it reads now. */
  deleted: boolean;
  fFldVanish: boolean;
  istd: number;
}

export const defaultChp = (ftc = 0): ChpState => ({
  ftc,
  hps: 20,
  bold: false,
  italic: false,
  strike: false,
  dstrike: false,
  caps: false,
  smallCaps: false,
  hidden: false,
  kul: 0,
  iss: 0,
  dxaSpace: 0,
  fSpec: false,
  fData: false,
  fObj: false,
  fOle2: false,
  deleted: false,
  fFldVanish: false,
  istd: 10,
});

type Toggle = 'bold' | 'italic' | 'strike' | 'dstrike' | 'caps' | 'smallCaps' | 'hidden';
const TOGGLES: Record<number, Toggle> = { 0x0835: 'bold', 0x0836: 'italic', 0x0837: 'strike', 0x2a53: 'dstrike', 0x083b: 'caps', 0x083a: 'smallCaps', 0x083c: 'hidden' };

/** SHD80 (2 bytes): fore and back ico and a pattern. */
function shd80(v: number): string | undefined {
  const fore = icoColor(v & 0x1f);
  const back = icoColor((v >> 5) & 0x1f);
  const ipat = v >> 10;
  return ipat === 1 ? (fore ?? '#000000') : ipat === 0 ? back : (back ?? fore);
}
/** SHD (10 bytes): cvFore, cvBack, ipat. */
function shd(b: Uint8Array, at: number): string | undefined {
  const cv = (p: number) => (b[p]! | (b[p + 1]! << 8) | (b[p + 2]! << 16) | (b[p + 3]! << 24)) >>> 0;
  const fore = colorRef(cv(at));
  const back = colorRef(cv(at + 4));
  const ipat = b[at + 8]! | (b[at + 9]! << 8);
  return ipat === 1 ? (fore ?? '#000000') : ipat === 0 ? back : (back ?? fore);
}
export const readShd80 = (b: Uint8Array, at: number) => shd80(b[at]! | (b[at + 1]! << 8));
export const readShd = shd;

const BRC_STYLE: Record<number, BorderLine['style']> = {
  1: 'solid',
  2: 'solid',
  3: 'double',
  5: 'solid',
  6: 'dotted',
  7: 'dashed',
  8: 'dashed',
  9: 'dashed',
  10: 'dotted',
  22: 'dashed',
  23: 'dashed',
};
function brcLine(width8: number, type: number, color: string | undefined): BorderLine | undefined {
  if (type === 0 || type === 0xff) return undefined;
  return { style: BRC_STYLE[type] ?? (type >= 10 && type <= 21 ? 'double' : 'solid'), width: Math.max(1, (width8 / 8) * (4 / 3)), color: color ?? '#000000' };
}
/** BRC80 (4 bytes): width in eighths of a point, type, ico. A value of 0xFFFFFFFF is nil. */
export function readBrc80(b: Uint8Array, at: number): BorderLine | undefined | null {
  if (b[at] === 0xff && b[at + 1] === 0xff && b[at + 2] === 0xff && b[at + 3] === 0xff) return null;
  return brcLine(b[at]!, b[at + 1]!, icoColor(b[at + 2]!));
}
/** BRC (8 bytes): colour, width, type. */
export function readBrc(b: Uint8Array, at: number): BorderLine | undefined | null {
  if (b[at + 4] === 0xff && b[at + 5] === 0xff && b[at + 6] === 0xff && b[at + 7] === 0xff) return null;
  const cv = (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
  return brcLine(b[at + 4]!, b[at + 5]!, colorRef(cv));
}

/**
 * Apply character sprms. Toggle values 0x80 and 0x81 mean "as the style" and "the opposite of
 * the style", so `style` holds the properties the styles give. `charStyle` resolves sprmCIstd.
 */
export function applyChp(chp: ChpState, b: Uint8Array, start: number, end: number, style: ChpState, charStyle?: (istd: number) => ChpState | undefined): ChpState {
  for (const s of sprms(b, start, end)) applyChpSprm(chp, b, s, style, charStyle);
  return chp;
}

function applyChpSprm(c: ChpState, b: Uint8Array, s: Sprm, style: ChpState, charStyle?: (istd: number) => ChpState | undefined) {
  const toggle = TOGGLES[s.op];
  if (toggle) {
    const v = op8(b, s);
    c[toggle] = v === 0x80 ? style[toggle] : v === 0x81 ? !style[toggle] : v !== 0;
    return;
  }
  switch (s.op) {
    case 0x4a30: {
      // sprmCIstd: a character style, on top of the paragraph style's properties.
      const istd = op16(b, s);
      const cs = charStyle?.(istd);
      if (cs) Object.assign(c, cs, { picLocation: c.picLocation, fSpec: c.fSpec, fData: c.fData, fObj: c.fObj, fOle2: c.fOle2 });
      c.istd = istd;
      break;
    }
    case 0x2a33: // sprmCPlain: back to the paragraph style's properties
      Object.assign(c, style, { fSpec: c.fSpec, picLocation: c.picLocation });
      break;
    case 0x4a43:
      c.hps = Math.max(2, op16(b, s));
      break;
    case 0x4a4f:
    case 0x4a4d: // sprmCRgFtc0 (ASCII font) / sprmCFtcDefault (Word 6-era)
      c.ftc = op16(b, s);
      break;
    case 0x4a50:
      c.ftcFE = op16(b, s);
      break;
    case 0x2a3e:
      c.kul = op8(b, s);
      break;
    case 0x2a42:
      c.color = icoColor(op8(b, s));
      break;
    case 0x6870:
      c.color = colorRef(op32(b, s));
      break;
    case 0x6877:
      c.ulColor = colorRef(op32(b, s));
      break;
    case 0x2a0c:
      c.highlight = icoColor(op8(b, s));
      break;
    case 0x4866:
      c.shading = shd80(op16(b, s));
      break;
    case 0xca71:
      if (s.len >= 10) c.shading = shd(b, s.at);
      break;
    case 0x2a48:
      c.iss = op8(b, s);
      break;
    case 0x8840:
      c.dxaSpace = opI16(b, s);
      break;
    case 0x0855:
      c.fSpec = op8(b, s) !== 0;
      break;
    case 0x0806:
      c.fData = op8(b, s) !== 0;
      break;
    case 0x0856:
      c.fObj = op8(b, s) !== 0;
      break;
    case 0x080a:
      c.fOle2 = op8(b, s) !== 0;
      break;
    case 0x6a03:
      c.picLocation = op32(b, s);
      break;
    case 0x6a09:
      if (s.len >= 4) c.symbol = { ftc: b[s.at]! | (b[s.at + 1]! << 8), xchar: b[s.at + 2]! | (b[s.at + 3]! << 8) };
      break;
    case 0x0800:
      c.deleted = op8(b, s) !== 0;
      break;
    case 0x0802:
      c.fFldVanish = op8(b, s) !== 0;
      break;
  }
}

const KUL: Record<number, RunStyle['underline']> = {
  1: 'single',
  2: 'single',
  3: 'double',
  4: 'dotted',
  6: 'thick',
  7: 'dashed',
  9: 'dashed',
  10: 'dashed',
  11: 'wavy',
  20: 'dotted',
  23: 'dashed',
  25: 'dashed',
  26: 'dashed',
  27: 'wavy',
  39: 'dashed',
  43: 'wavy',
  55: 'dashed',
  57: 'dashed',
  58: 'dashed',
};

export function runStyle(c: ChpState, fontName: (ftc: number) => string | undefined): RunStyle {
  const style: RunStyle = { size: c.hps / 2 };
  const font = fontName(c.ftc);
  if (font) style.fontFamily = font;
  if (c.bold) style.bold = true;
  if (c.italic) style.italic = true;
  if (c.kul) style.underline = KUL[c.kul] ?? 'single';
  if (c.ulColor && c.kul) style.underlineColor = c.ulColor;
  if (c.strike) style.strike = true;
  if (c.dstrike) style.doubleStrike = true;
  if (c.color) style.color = c.color;
  if (c.highlight) style.highlight = c.highlight;
  if (c.shading) style.shading = c.shading;
  if (c.iss === 1) style.vertAlign = 'superscript';
  else if (c.iss === 2) style.vertAlign = 'subscript';
  if (c.caps) style.caps = true;
  if (c.smallCaps) style.smallCaps = true;
  if (c.dxaSpace) style.spacing = px(c.dxaSpace);
  if (c.hidden) style.hidden = true;
  return style;
}

export interface PapState {
  istd: number;
  jc: number;
  dxaLeft: number;
  dxaRight: number;
  dxaLeft1: number;
  dyaBefore: number;
  dyaAfter: number;
  line?: LineSpacing;
  keep: boolean;
  keepFollow: boolean;
  pageBreakBefore: boolean;
  widowControl: boolean;
  bidi: boolean;
  inTable: boolean;
  ttp: boolean;
  itap: number;
  innerCell: boolean;
  innerTtp: boolean;
  ilfo: number;
  ilvl: number;
  outLvl: number;
  /** "Don't add space between paragraphs of the same style". */
  contextual: boolean;
  tabs: TabStopDef[];
  shading?: string;
  borders: Borders;
  /** Table sprms in this paragraph's PAPX (on a row's end mark). */
  tap?: { bytes: Uint8Array; start: number; end: number };
}

export const defaultPap = (): PapState => ({
  istd: 0,
  jc: 0,
  dxaLeft: 0,
  dxaRight: 0,
  dxaLeft1: 0,
  dyaBefore: 0,
  dyaAfter: 0,
  keep: false,
  keepFollow: false,
  pageBreakBefore: false,
  widowControl: false,
  bidi: false,
  inTable: false,
  ttp: false,
  itap: 0,
  innerCell: false,
  innerTtp: false,
  ilfo: 0,
  ilvl: 0,
  outLvl: 9,
  contextual: false,
  tabs: [],
  borders: {},
});

export const clonePap = (p: PapState): PapState => ({ ...p, tabs: [...p.tabs], borders: { ...p.borders } });

const TAB_ALIGN: TabStopDef['align'][] = ['left', 'center', 'right', 'decimal', 'bar'];
const TAB_LEADER: Array<TabStopDef['leader']> = [undefined, 'dot', 'hyphen', 'underscore', 'heavy', 'middleDot'];

function changeTabs(p: PapState, b: Uint8Array, s: Sprm) {
  let q = s.at;
  const end = s.at + s.len;
  if (q >= end) return;
  const del = b[q++]!;
  const deleted: number[] = [];
  for (let i = 0; i < del && q + 2 <= end; i++, q += 2) deleted.push(((b[q]! | (b[q + 1]! << 8)) << 16) >> 16);
  if (s.long) q += del * 2; // close ranges
  if (q >= end) return;
  const add = b[q++]!;
  const positions: number[] = [];
  for (let i = 0; i < add && q + 2 <= end; i++, q += 2) positions.push(((b[q]! | (b[q + 1]! << 8)) << 16) >> 16);
  const tbd = q;
  p.tabs = p.tabs.filter((t) => !deleted.some((d) => Math.abs(px(d) - t.pos) < 0.5));
  positions.forEach((pos, i) => {
    const v = tbd + i < end ? b[tbd + i]! : 0;
    const align = TAB_ALIGN[v & 7] ?? 'left';
    const leader = TAB_LEADER[(v >> 3) & 7];
    p.tabs = p.tabs.filter((t) => Math.abs(t.pos - px(pos)) >= 0.5);
    p.tabs.push(leader ? { pos: px(pos), align, leader } : { pos: px(pos), align });
  });
  p.tabs.sort((a, b2) => a.pos - b2.pos);
}

const BORDER_SIDES80: Record<number, keyof Borders> = { 0x6424: 'top', 0x6425: 'left', 0x6426: 'bottom', 0x6427: 'right' };
const BORDER_SIDES: Record<number, keyof Borders> = { 0xc64e: 'top', 0xc64f: 'left', 0xc650: 'bottom', 0xc651: 'right' };

/** Apply paragraph sprms (and note table sprms for the row). */
export function applyPap(p: PapState, b: Uint8Array, start: number, end: number): PapState {
  let hasTap = false;
  for (const s of sprms(b, start, end)) {
    if (((s.op >> 10) & 7) === 5) {
      // sgc 5: table sprms, read by the table builder from the same grpprl.
      hasTap = true;
      continue;
    }
    switch (s.op) {
      case 0x4600:
        p.istd = op16(b, s);
        break;
      case 0x2403:
      case 0x2461:
        p.jc = op8(b, s);
        break;
      case 0x2405:
        p.keep = op8(b, s) !== 0;
        break;
      case 0x2406:
        p.keepFollow = op8(b, s) !== 0;
        break;
      case 0x2407:
        p.pageBreakBefore = op8(b, s) !== 0;
        break;
      case 0x840e:
      case 0x845d:
        p.dxaRight = opI16(b, s);
        break;
      case 0x840f:
      case 0x845e:
        p.dxaLeft = opI16(b, s);
        break;
      case 0x8411:
      case 0x8460:
        p.dxaLeft1 = opI16(b, s);
        break;
      case 0x6412: {
        const dyaLine = ((b[s.at]! | (b[s.at + 1]! << 8)) << 16) >> 16;
        const mult = (b[s.at + 2]! | (b[s.at + 3]! << 8)) !== 0;
        p.line = mult ? { rule: 'auto', multiple: dyaLine / 240 } : dyaLine < 0 ? { rule: 'exact', px: px(-dyaLine) } : { rule: 'atLeast', px: px(dyaLine) };
        break;
      }
      case 0xa413:
        p.dyaBefore = op16(b, s);
        break;
      case 0xa414:
        p.dyaAfter = op16(b, s);
        break;
      case 0x2416:
        p.inTable = op8(b, s) !== 0;
        break;
      case 0x2417:
        p.ttp = op8(b, s) !== 0;
        break;
      case 0x6649:
        p.itap = op32(b, s);
        break;
      case 0x664a:
        p.itap = Math.max(0, p.itap + (op32(b, s) | 0));
        break;
      case 0x244b:
        p.innerCell = op8(b, s) !== 0;
        break;
      case 0x244c:
        p.innerTtp = op8(b, s) !== 0;
        break;
      case 0x460b:
        p.ilfo = op16(b, s);
        break;
      case 0x260a:
        p.ilvl = op8(b, s) & 0xf;
        break;
      case 0x2640:
        p.outLvl = op8(b, s);
        break;
      case 0x246d:
        p.contextual = op8(b, s) !== 0;
        break;
      case 0x2431:
        p.widowControl = op8(b, s) !== 0;
        break;
      case 0x2441:
        p.bidi = op8(b, s) !== 0;
        break;
      case 0xc615:
      case 0xc60d:
        changeTabs(p, b, s);
        break;
      case 0x442d:
        p.shading = readShd80(b, s.at);
        break;
      case 0xc64d:
        if (s.len >= 10) p.shading = readShd(b, s.at);
        break;
      default: {
        const side80 = BORDER_SIDES80[s.op];
        const side = BORDER_SIDES[s.op];
        if (side80 && s.len >= 4) p.borders[side80] = readBrc80(b, s.at) ?? undefined;
        else if (side && s.len >= 8) p.borders[side] = readBrc(b, s.at) ?? undefined;
      }
    }
  }
  if (hasTap) p.tap = { bytes: b, start, end };
  return p;
}

export function paragraphStyle(p: PapState): ParagraphStyle {
  const align = p.jc === 1 ? 'center' : p.jc === 2 ? 'right' : p.jc === 3 || p.jc === 4 || p.jc === 5 ? 'justify' : 'left';
  const borders = Object.values(p.borders).some(Boolean) ? p.borders : undefined;
  return {
    align: p.bidi && align === 'left' ? undefined : align,
    indentLeft: px(p.dxaLeft),
    indentRight: px(p.dxaRight),
    firstLine: px(p.dxaLeft1),
    spaceBefore: px(p.dyaBefore),
    spaceAfter: px(p.dyaAfter),
    line: p.line,
    shading: p.shading,
    borders,
    rtl: p.bidi || undefined,
    tabs: p.tabs.length ? p.tabs : undefined,
    widowControl: p.widowControl,
    keepLines: p.keep || undefined,
  };
}

export interface SepState {
  bkc: number;
  titlePage: boolean;
  xaPage: number;
  yaPage: number;
  dxaLeft: number;
  dxaRight: number;
  dyaTop: number;
  dyaBottom: number;
  dyaHdrTop: number;
  dyaHdrBottom: number;
  landscape: boolean;
  ccolM1: number;
  dxaColumns: number;
  lineBetween: boolean;
  evenlySpaced: boolean;
  colWidths: number[];
  colSpacings: number[];
}

export const defaultSep = (): SepState => ({
  bkc: 2,
  titlePage: false,
  xaPage: 12240,
  yaPage: 15840,
  dxaLeft: 1800,
  dxaRight: 1800,
  dyaTop: 1440,
  dyaBottom: 1440,
  dyaHdrTop: 720,
  dyaHdrBottom: 720,
  landscape: false,
  ccolM1: 0,
  dxaColumns: 720,
  lineBetween: false,
  evenlySpaced: true,
  colWidths: [],
  colSpacings: [],
});

export function applySep(sep: SepState, b: Uint8Array, start: number, end: number): SepState {
  for (const s of sprms(b, start, end)) {
    switch (s.op) {
      case 0x3009:
        sep.bkc = op8(b, s);
        break;
      case 0x300a:
        sep.titlePage = op8(b, s) !== 0;
        break;
      case 0x500b:
        sep.ccolM1 = Math.min(op16(b, s), 44);
        break;
      case 0x900c:
        sep.dxaColumns = op16(b, s);
        break;
      case 0x3019:
        sep.lineBetween = op8(b, s) !== 0;
        break;
      case 0x3005:
        sep.evenlySpaced = op8(b, s) !== 0;
        break;
      case 0xf203:
        if (s.len >= 3 && b[s.at]! < 45) sep.colWidths[b[s.at]!] = b[s.at + 1]! | (b[s.at + 2]! << 8);
        break;
      case 0xf204:
        if (s.len >= 3 && b[s.at]! < 45) sep.colSpacings[b[s.at]!] = b[s.at + 1]! | (b[s.at + 2]! << 8);
        break;
      case 0xb01f:
        sep.xaPage = op16(b, s);
        break;
      case 0xb020:
        sep.yaPage = op16(b, s);
        break;
      case 0xb021:
        sep.dxaLeft = op16(b, s);
        break;
      case 0xb022:
        sep.dxaRight = op16(b, s);
        break;
      case 0x9023:
        sep.dyaTop = Math.abs(opI16(b, s));
        break;
      case 0x9024:
        sep.dyaBottom = Math.abs(opI16(b, s));
        break;
      case 0xb017:
        sep.dyaHdrTop = op16(b, s);
        break;
      case 0xb018:
        sep.dyaHdrBottom = op16(b, s);
        break;
      case 0x301d:
        sep.landscape = op8(b, s) === 2;
        break;
    }
  }
  return sep;
}
