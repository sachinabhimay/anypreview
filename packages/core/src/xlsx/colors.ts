import { attr, element, elements, type XmlElement } from '../xml/parse';

/** Default indexed colour palette (ECMA-376 §18.8.27). 64 = system foreground, 65 = system background. */
export const INDEXED_COLORS = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
  '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF',
  '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
  '000000', 'FFFFFF',
];

/** Office 2013+ default theme, used when a workbook has no theme part. */
export const DEFAULT_THEME = [
  'FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72',
];

/**
 * Read theme colours in the order Excel's `theme="n"` index uses:
 * lt1, dk1, lt2, dk2, accent1-6, hlink, folHlink. (The XML lists dk before lt; Excel swaps them.)
 */
export function readThemeColors(theme: XmlElement | undefined): string[] {
  const scheme = element(element(theme, 'themeElements'), 'clrScheme');
  if (!scheme) return DEFAULT_THEME;
  const get = (name: string): string | undefined => {
    const node = element(scheme, name);
    const c = elements(node)[0];
    if (!c) return undefined;
    return attr(c, 'lastClr') ?? attr(c, 'val');
  };
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return order.map((n, i) => (get(n) ?? DEFAULT_THEME[i]!).toUpperCase());
}

/** Read a workbook's custom indexed palette (styles.xml <colors><indexedColors>), if any. */
export function readIndexedPalette(styles: XmlElement | undefined): string[] {
  const custom = elements(element(element(styles, 'colors'), 'indexedColors'), 'rgbColor').map((c) => (attr(c, 'rgb') ?? '').slice(-6));
  if (!custom.length) return INDEXED_COLORS;
  return INDEXED_COLORS.map((c, i) => custom[i] ?? c);
}

// HLS with Excel's 0..240 scale isn't needed; standard 0..1 HSL gives the same tint results.
function rgbToHsl(hex: string): [number, number, number] {
  const r = Number.parseInt(hex.slice(0, 2), 16) / 255;
  const g = Number.parseInt(hex.slice(2, 4), 16) / 255;
  const b = Number.parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `${f(0)}${f(8)}${f(4)}`.toUpperCase();
}

/** Apply an OOXML tint (-1..1) to a colour (ECMA-376 §18.8.19). */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex;
  const [h, s, l] = rgbToHsl(hex);
  const nl = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  return hslToHex(h, s, Math.min(1, Math.max(0, nl)));
}

export interface ColorContext {
  theme: string[];
  indexed: string[];
}

/**
 * Resolve a SpreadsheetML colour element (`<color rgb|theme|indexed|auto tint>`) to `#rrggbb`.
 * Returns undefined for "auto" or missing colours so callers can use their default.
 */
export function resolveColor(el: XmlElement | undefined, ctx: ColorContext): string | undefined {
  if (!el) return undefined;
  let hex: string | undefined;
  const rgb = attr(el, 'rgb');
  const theme = attr(el, 'theme');
  const indexed = attr(el, 'indexed');
  if (rgb) hex = rgb.length === 8 ? rgb.slice(2) : rgb.slice(-6);
  else if (theme !== undefined) hex = ctx.theme[Number(theme)];
  else if (indexed !== undefined) {
    const i = Number(indexed);
    if (i === 64 || i === 65) return undefined; // system foreground/background = automatic
    hex = ctx.indexed[i];
  } else return undefined;
  if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const tint = Number(attr(el, 'tint') ?? 0);
  return `#${applyTint(hex.toUpperCase(), tint).toLowerCase()}`;
}
