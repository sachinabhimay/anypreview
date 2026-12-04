import { attr, element, elements, localName, numAttr, type XmlElement } from '../xml/parse';

/** Everything needed to turn a DrawingML colour into CSS. */
export interface ColorContext {
  /** Theme colour scheme: dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink → RRGGBB. */
  scheme: Record<string, string>;
  /** Master colour map: bg1 → lt1, tx1 → dk1, ... */
  clrMap: Record<string, string>;
  /** "Placeholder colour" supplied by a shape style reference (fillRef / lnRef / fontRef). */
  phClr?: string;
}

export const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hlink', folHlink: 'folHlink',
};

const PRESET_COLORS: Record<string, string> = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00',
  cyan: '00FFFF', magenta: 'FF00FF', gray: '808080', grey: '808080', darkGray: 'A9A9A9', lightGray: 'D3D3D3',
  orange: 'FFA500', purple: '800080', navy: '000080', teal: '008080', maroon: '800000', olive: '808000',
  silver: 'C0C0C0', lime: '00FF00', pink: 'FFC0CB', brown: 'A52A2A', gold: 'FFD700', darkBlue: '00008B',
  darkRed: '8B0000', darkGreen: '006400', lightBlue: 'ADD8E6', lightGreen: '90EE90',
};

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const hex = (h: string): Rgba => ({
  r: Number.parseInt(h.slice(0, 2), 16) / 255,
  g: Number.parseInt(h.slice(2, 4), 16) / 255,
  b: Number.parseInt(h.slice(4, 6), 16) / 255,
  a: 1,
});

function toHsl({ r, g, b }: Rgba): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  return [h, s, l];
}

function fromHsl(h: number, s: number, l: number, a: number): Rgba {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const x = s * Math.min(l, 1 - l);
    return l - x * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: f(0), g: f(8), b: f(4), a };
}

function applyModifiers(c: Rgba, mods: XmlElement[]): Rgba {
  let out = { ...c };
  for (const m of mods) {
    const v = (numAttr(m, 'val') ?? 0) / 100000;
    switch (localName(m.name)) {
      case 'alpha':
        out.a = clamp(v);
        break;
      case 'alphaMod':
        out.a = clamp(out.a * v);
        break;
      case 'alphaOff':
        out.a = clamp(out.a + v);
        break;
      case 'lumMod': {
        const [h, s, l] = toHsl(out);
        out = fromHsl(h, s, clamp(l * v), out.a);
        break;
      }
      case 'lumOff': {
        const [h, s, l] = toHsl(out);
        out = fromHsl(h, s, clamp(l + v), out.a);
        break;
      }
      case 'satMod': {
        const [h, s, l] = toHsl(out);
        out = fromHsl(h, clamp(s * v), l, out.a);
        break;
      }
      case 'satOff': {
        const [h, s, l] = toHsl(out);
        out = fromHsl(h, clamp(s + v), l, out.a);
        break;
      }
      case 'hueMod': {
        const [h, s, l] = toHsl(out);
        out = fromHsl((h * v) % 1, s, l, out.a);
        break;
      }
      case 'hueOff': {
        const [h, s, l] = toHsl(out);
        // hueOff is in 60000ths of a degree, not percent.
        out = fromHsl((h + (numAttr(m, 'val') ?? 0) / 60000 / 360 + 1) % 1, s, l, out.a);
        break;
      }
      case 'tint':
        out = { r: out.r + (1 - out.r) * (1 - v), g: out.g + (1 - out.g) * (1 - v), b: out.b + (1 - out.b) * (1 - v), a: out.a };
        break;
      case 'shade':
        out = { r: out.r * v, g: out.g * v, b: out.b * v, a: out.a };
        break;
      case 'comp': {
        const [h, s, l] = toHsl(out);
        out = fromHsl((h + 0.5) % 1, s, l, out.a);
        break;
      }
      case 'inv':
        out = { r: 1 - out.r, g: 1 - out.g, b: 1 - out.b, a: out.a };
        break;
      case 'gray': {
        const y = 0.3 * out.r + 0.59 * out.g + 0.11 * out.b;
        out = { r: y, g: y, b: y, a: out.a };
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function toCss(c: Rgba): string {
  const to255 = (v: number) => Math.round(clamp(v) * 255);
  if (c.a < 1) return `rgba(${to255(c.r)}, ${to255(c.g)}, ${to255(c.b)}, ${Math.round(c.a * 1000) / 1000})`;
  return `#${[c.r, c.g, c.b].map((v) => to255(v).toString(16).padStart(2, '0')).join('')}`;
}

const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr']);

/** Resolve one colour element (srgbClr, schemeClr, ...) or the first colour inside a container. */
export function resolveColor(el: XmlElement | undefined, ctx: ColorContext): string | undefined {
  if (!el) return undefined;
  const c = COLOR_TAGS.has(localName(el.name)) ? el : elements(el).find((e) => COLOR_TAGS.has(localName(e.name)));
  if (!c) return undefined;
  let base: Rgba | undefined;
  switch (localName(c.name)) {
    case 'srgbClr':
      base = hex(attr(c, 'val') ?? '000000');
      break;
    case 'sysClr':
      base = hex(attr(c, 'lastClr') ?? (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000'));
      break;
    case 'prstClr':
      base = hex(PRESET_COLORS[attr(c, 'val') ?? ''] ?? '000000');
      break;
    case 'scrgbClr': {
      // Linear RGB percentages → sRGB.
      const lin = (n: string) => {
        const v = clamp((numAttr(c, n) ?? 0) / 100000);
        return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      };
      base = { r: lin('r'), g: lin('g'), b: lin('b'), a: 1 };
      break;
    }
    case 'hslClr':
      base = fromHsl((numAttr(c, 'hue') ?? 0) / 60000 / 360, (numAttr(c, 'sat') ?? 0) / 100000, (numAttr(c, 'lum') ?? 0) / 100000, 1);
      break;
    case 'schemeClr': {
      const name = attr(c, 'val') ?? 'tx1';
      let value: string | undefined;
      if (name === 'phClr') value = ctx.phClr;
      else {
        const mapped = ctx.clrMap[name] ?? DEFAULT_CLR_MAP[name] ?? name;
        value = ctx.scheme[mapped] ?? ctx.scheme[name];
      }
      if (!value) return undefined;
      // phClr may already be a CSS colour from an earlier resolution.
      base = value.startsWith('#') ? hex(value.slice(1)) : value.startsWith('rgba') ? parseRgba(value) : hex(value);
      break;
    }
  }
  if (!base) return undefined;
  return toCss(applyModifiers(base, elements(c)));
}

function parseRgba(s: string): Rgba {
  const [r, g, b, a] = s.match(/[\d.]+/g)!.map(Number) as [number, number, number, number];
  return { r: r / 255, g: g / 255, b: b / 255, a };
}

/** Read the theme colour scheme (a:clrScheme) as RRGGBB strings. */
export function readColorScheme(theme: XmlElement | undefined): Record<string, string> {
  const scheme: Record<string, string> = {
    dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31',
    accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72',
  };
  const cs = element(element(theme, 'themeElements'), 'clrScheme');
  for (const c of elements(cs)) {
    const v = elements(c)[0];
    const val = attr(v, 'lastClr') ?? attr(v, 'val');
    if (val && /^[0-9a-fA-F]{6}$/.test(val)) scheme[localName(c.name)] = val.toUpperCase();
  }
  return scheme;
}

/** Read a p:clrMap / p:clrMapOvr element. */
export function readClrMap(el: XmlElement | undefined, base: Record<string, string> = DEFAULT_CLR_MAP): Record<string, string> {
  if (!el) return base;
  const map = { ...base };
  for (const [k, v] of Object.entries(el.attrs)) if (!k.startsWith('xmlns')) map[localName(k)] = v;
  return map;
}
