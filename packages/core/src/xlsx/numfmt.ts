/**
 * Excel number format engine (ECMA-376 Part 1, §18.8.31).
 *
 * Supports: up to four sections (positive;negative;zero;text), [Color] and [Color n] tags,
 * [>=100] conditions, [$€-407] currency/locale tags, literals ("text", \x), _x spacing,
 * *x fill (ignored), 0 # ? placeholders, thousands separators and scaling commas, %, E+ / E-,
 * fractions (# ?/? and # ?/8), dates and times (y m d h s, AM/PM, A/P, [h] [m] [s] elapsed,
 * fractional seconds) and the General format. English month/day names for now.
 */

export interface FormatResult {
  text: string;
  /** CSS colour from a [Red]-style tag. */
  color?: string;
}

export interface FormatOptions {
  /** Workbook uses the 1904 date system (old Mac Excel). */
  date1904?: boolean;
}

/** Built-in formats (ECMA-376 §18.8.30) as shown by en-US Excel. */
export const BUILTIN_FORMATS: Record<number, string> = {
  0: 'General',
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '"$"#,##0_);("$"#,##0)',
  6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)',
  8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  12: '# ?/?',
  13: '# ??/??',
  14: 'm/d/yyyy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yyyy h:mm',
  37: '#,##0_);(#,##0)',
  38: '#,##0_);[Red](#,##0)',
  39: '#,##0.00_);(#,##0.00)',
  40: '#,##0.00_);[Red](#,##0.00)',
  41: '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)',
  42: '_("$"* #,##0_);_("$"* (#,##0);_("$"* "-"_);_(@_)',
  43: '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)',
  44: '_("$"* #,##0.00_);_("$"* (#,##0.00);_("$"* "-"??_);_(@_)',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '##0.0E+0',
  49: '@',
};

/** Locale-dependent built-ins (CJK date formats etc.) fall back to a sensible equivalent. */
export function builtinFormat(id: number): string {
  const f = BUILTIN_FORMATS[id];
  if (f) return f;
  if ((id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'm/d/yyyy';
  if (id >= 59 && id <= 62) return BUILTIN_FORMATS[id - 58]!;
  if (id >= 67 && id <= 68) return BUILTIN_FORMATS[id - 58]!;
  return 'General';
}

const COLORS: Record<string, string> = {
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  green: '#00ff00',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- tokens ----------

type Token =
  | { t: 'lit'; v: string }
  | { t: 'digit'; v: '0' | '#' | '?' }
  | { t: 'point' }
  | { t: 'comma' }
  | { t: 'percent' }
  | { t: 'exp'; sign: '+' | '-' }
  | { t: 'slash' }
  | { t: 'text' }
  | { t: 'general' }
  | { t: 'date'; v: string }
  | { t: 'ampm'; v: string }
  | { t: 'elapsed'; v: 'h' | 'm' | 's'; len: number };

interface Condition {
  op: '<' | '>' | '=' | '<=' | '>=' | '<>';
  value: number;
}

interface Section {
  tokens: Token[];
  color?: string;
  condition?: Condition;
  kind: 'number' | 'date' | 'text' | 'general';
}

interface CompiledFormat {
  sections: Section[];
}

function splitSections(code: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  let inBracket = false;
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (c === '\\' && !inQuote) {
      cur += c + (code[i + 1] ?? '');
      i++;
      continue;
    }
    if (c === '"') inQuote = !inQuote;
    else if (!inQuote && c === '[') inBracket = true;
    else if (!inQuote && c === ']') inBracket = false;
    if (c === ';' && !inQuote && !inBracket) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

const INDEXED_FORMAT_COLORS = [
  '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff',
];

function parseBracket(content: string, section: Section, tokens: Token[]) {
  const lower = content.toLowerCase();
  if (COLORS[lower]) {
    section.color = COLORS[lower];
    return;
  }
  const colorN = /^color\s*(\d+)$/i.exec(content);
  if (colorN) {
    section.color = INDEXED_FORMAT_COLORS[(Number(colorN[1]) - 1) % 8];
    return;
  }
  const cond = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:e[+-]?\d+)?)$/i.exec(content);
  if (cond) {
    section.condition = { op: cond[1] as Condition['op'], value: Number(cond[2]) };
    return;
  }
  if (/^(h+|m+|s+)$/i.test(content)) {
    tokens.push({ t: 'elapsed', v: lower[0] as 'h' | 'm' | 's', len: content.length });
    return;
  }
  if (content.startsWith('$')) {
    // [$€-407] → "€"; [$-409] is a locale tag only.
    const symbol = content.slice(1).split('-')[0] ?? '';
    if (symbol) tokens.push({ t: 'lit', v: symbol });
  }
  // Other tags ([DBNum1], [natnum], ...) are ignored.
}

function compileSection(src: string): Section {
  const section: Section = { tokens: [], kind: 'number' };
  const tokens = section.tokens;
  let i = 0;
  const lit = (v: string) => {
    const last = tokens[tokens.length - 1];
    if (last?.t === 'lit') last.v += v;
    else tokens.push({ t: 'lit', v });
  };

  while (i < src.length) {
    const c = src[i]!;
    const rest = src.slice(i);
    const lower = c.toLowerCase();
    if (c === '"') {
      const end = src.indexOf('"', i + 1);
      lit(src.slice(i + 1, end === -1 ? undefined : end));
      i = end === -1 ? src.length : end + 1;
    } else if (c === '\\') {
      lit(src[i + 1] ?? '');
      i += 2;
    } else if (c === '_') {
      lit(' '); // space the width of the next character
      i += 2;
    } else if (c === '*') {
      i += 2; // repeat-to-fill: not meaningful outside a fixed-width cell
    } else if (c === '[') {
      const end = src.indexOf(']', i);
      parseBracket(src.slice(i + 1, end === -1 ? undefined : end), section, tokens);
      i = end === -1 ? src.length : end + 1;
    } else if (/^general/i.test(rest)) {
      tokens.push({ t: 'general' });
      i += 7;
    } else if (/^am\/pm/i.test(rest)) {
      tokens.push({ t: 'ampm', v: src.slice(i, i + 5) });
      i += 5;
    } else if (/^a\/p/i.test(rest)) {
      tokens.push({ t: 'ampm', v: src.slice(i, i + 3) });
      i += 3;
    } else if (c === '0' || c === '#' || c === '?') {
      tokens.push({ t: 'digit', v: c });
      i++;
    } else if (c === '.') {
      // A '.' directly after seconds is fractional seconds; handled in date formatting.
      tokens.push({ t: 'point' });
      i++;
    } else if (c === ',') {
      tokens.push({ t: 'comma' });
      i++;
    } else if (c === '%') {
      tokens.push({ t: 'percent' });
      i++;
    } else if ((c === 'E' || c === 'e') && (src[i + 1] === '+' || src[i + 1] === '-')) {
      tokens.push({ t: 'exp', sign: src[i + 1] as '+' | '-' });
      i += 2;
    } else if (c === '/') {
      tokens.push({ t: 'slash' });
      i++;
    } else if (c === '@') {
      tokens.push({ t: 'text' });
      i++;
    } else if ('ymdhsbe'.includes(lower) || (lower === 'g' && /^g+/i.test(rest))) {
      let j = i;
      while (j < src.length && src[j]!.toLowerCase() === lower) j++;
      const run = src.slice(i, j).toLowerCase();
      tokens.push({ t: 'date', v: lower === 'e' ? 'yyyy' : lower === 'b' ? 'yyyy' : run });
      i = j;
    } else {
      lit(c);
      i++;
    }
  }

  if (tokens.some((t) => t.t === 'date' || t.t === 'ampm' || t.t === 'elapsed')) section.kind = 'date';
  else if (tokens.some((t) => t.t === 'general')) section.kind = 'general';
  else if (tokens.some((t) => t.t === 'text') && !tokens.some((t) => t.t === 'digit')) section.kind = 'text';
  return section;
}

const cache = new Map<string, CompiledFormat>();

function compile(code: string): CompiledFormat {
  let f = cache.get(code);
  if (!f) {
    f = { sections: splitSections(code).map(compileSection) };
    if (cache.size > 2000) cache.clear();
    cache.set(code, f);
  }
  return f;
}

// ---------- dates ----------

interface DateParts {
  y: number;
  m: number; // 1-12
  d: number;
  dow: number; // 0 = Sunday
  H: number;
  M: number;
  S: number;
  /** Fraction of a second, 0..1. */
  frac: number;
}

const MS_PER_DAY = 86400000;

/** Convert an Excel serial date to calendar parts, honouring the 1900 leap-year bug. */
export function serialToDate(serial: number, date1904 = false): DateParts | undefined {
  if (!Number.isFinite(serial) || serial < 0 || serial >= 2958466) return undefined;
  let days = Math.floor(serial);
  const time = serial - days;
  let y: number, m: number, d: number, dow: number;
  if (!date1904 && days === 60) {
    // Excel's fictional 29 Feb 1900.
    [y, m, d, dow] = [1900, 2, 29, 3];
  } else {
    if (!date1904 && days < 60) days += 1;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const date = new Date(epoch + days * MS_PER_DAY);
    [y, m, d, dow] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCDay()];
    if (!date1904 && days === 0) [y, m, d] = [1900, 1, 0]; // serial 0 displays as 1900-01-00
  }
  const totalSeconds = time * 86400;
  const whole = Math.floor(totalSeconds + 1e-9);
  return { y, m, d, dow, H: Math.floor(whole / 3600), M: Math.floor((whole % 3600) / 60), S: whole % 60, frac: Math.max(0, totalSeconds - whole) };
}

/** ISO date string (cell type "d") → Excel serial. */
export function isoToSerial(iso: string, date1904 = false): number | undefined {
  const t = Date.parse(/(?:[zZ]|[+-]\d\d:?\d\d)$/.test(iso) || iso.length <= 10 ? iso : `${iso}Z`);
  if (Number.isNaN(t)) return undefined;
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  let serial = (t - epoch) / MS_PER_DAY;
  if (!date1904 && serial < 61) serial -= 1;
  return serial;
}

function pad(n: number, len: number) {
  return String(n).padStart(len, '0');
}

function formatDate(section: Section, value: number, opts: FormatOptions): string {
  const tokens = section.tokens;
  // Fractional-second digits: "ss.00" → 2 digits.
  let fracDigits = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.t === 'point' && i > 0 && tokens[i - 1]!.t === 'date' && (tokens[i - 1] as { v: string }).v[0] === 's') {
      for (let j = i + 1; j < tokens.length && tokens[j]!.t === 'digit'; j++) fracDigits++;
    }
  }
  // Round to the displayed precision so 59.9999 s doesn't show as 59.
  const unit = 86400 * 10 ** fracDigits;
  const rounded = Math.round(value * unit) / unit;
  const p = serialToDate(rounded, opts.date1904);
  if (!p) return '#'.repeat(10);
  const hasAmPm = tokens.some((t) => t.t === 'ampm');

  // Decide whether each 'm' token is minutes: after an hour token or before a seconds token.
  const isMinute = (idx: number) => {
    for (let j = idx - 1; j >= 0; j--) {
      const t = tokens[j]!;
      if (t.t === 'date') return t.v[0] === 'h';
      if (t.t === 'elapsed') return t.v === 'h';
    }
    for (let j = idx + 1; j < tokens.length; j++) {
      const t = tokens[j]!;
      if (t.t === 'date') return t.v[0] === 's';
      if (t.t === 'elapsed') return t.v === 's';
    }
    return false;
  };

  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    switch (t.t) {
      case 'lit':
        out += t.v;
        break;
      case 'date': {
        const v = t.v;
        const k = v[0];
        if (k === 'y' || k === 'e' || k === 'g') out += v.length <= 2 ? pad(p.y % 100, 2) : String(p.y);
        else if (k === 'd') {
          if (v.length === 1) out += p.d;
          else if (v.length === 2) out += pad(p.d, 2);
          else if (v.length === 3) out += DAYS[p.dow]!.slice(0, 3);
          else out += DAYS[p.dow];
        } else if (k === 'm') {
          if (v.length <= 2 && isMinute(i)) out += v.length === 1 ? p.M : pad(p.M, 2);
          else if (v.length === 1) out += p.m;
          else if (v.length === 2) out += pad(p.m, 2);
          else if (v.length === 3) out += MONTHS[p.m - 1]!.slice(0, 3);
          else if (v.length === 5) out += MONTHS[p.m - 1]![0];
          else out += MONTHS[p.m - 1];
        } else if (k === 'h') {
          const h = hasAmPm ? p.H % 12 || 12 : p.H;
          out += v.length === 1 ? h : pad(h, 2);
        } else if (k === 's') {
          out += v.length === 1 ? p.S : pad(p.S, 2);
        }
        break;
      }
      case 'ampm': {
        const pm = p.H >= 12;
        if (t.v.length === 3) out += pm ? (t.v[2] === 'p' ? 'p' : 'P') : t.v[0] === 'a' ? 'a' : 'A';
        else out += pm ? 'PM' : 'AM';
        break;
      }
      case 'elapsed': {
        const totalSeconds = Math.round(rounded * 86400 * 10 ** fracDigits) / 10 ** fracDigits;
        const n = t.v === 'h' ? Math.floor(totalSeconds / 3600) : t.v === 'm' ? Math.floor(totalSeconds / 60) : Math.floor(totalSeconds);
        out += pad(n, t.len);
        break;
      }
      case 'point':
        if (fracDigits && i > 0 && tokens[i - 1]!.t === 'date') {
          out += '.' + pad(Math.round(p.frac * 10 ** fracDigits) % 10 ** fracDigits, fracDigits);
          while (tokens[i + 1]?.t === 'digit') i++;
        } else out += '.';
        break;
      case 'digit':
        out += t.v === '0' ? '0' : '';
        break;
      case 'comma':
        out += ',';
        break;
      case 'slash':
        out += '/';
        break;
      case 'percent':
        out += '%';
        break;
      default:
        break;
    }
  }
  return out;
}

// ---------- numbers ----------

/** Excel's General format: up to 11 characters, switching to scientific notation for extremes. */
export function formatGeneral(value: number): string {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e11 || abs < 1e-9) {
    const [mant, exp] = value.toExponential(5).split('e') as [string, string];
    const m = trimFraction(mant);
    const e = Number(exp);
    return `${m}E${e < 0 ? '-' : '+'}${pad(Math.abs(e), 2)}`;
  }
  if (Number.isInteger(value)) return String(value);
  const intDigits = Math.max(1, Math.floor(Math.log10(abs)) + 1);
  const decimals = Math.max(0, 10 - intDigits);
  return String(Number(value.toFixed(decimals)));
}

/** `1234567` as `1,234,567`. */
function groupThousands(digits: string): string {
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ',';
    out += digits[i];
  }
  return out;
}

/** A decimal without trailing zeros in its fraction (`1.500` → `1.5`, `2.000` → `2`). */
function trimFraction(s: string): string {
  if (!s.includes('.')) return s;
  let end = s.length;
  while (s[end - 1] === '0') end--;
  if (s[end - 1] === '.') end--;
  return s.slice(0, end);
}

/** Best rational approximation with a bounded denominator (continued fractions). */
function approximateFraction(x: number, maxDen: number): [number, number] {
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let v = x;
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(v);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDen) break;
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    if (Math.abs(v - a) < 1e-12) break;
    v = 1 / (v - a);
  }
  return [h1, k1];
}

function formatNumberSection(section: Section, value: number, signInFormat: boolean): string {
  const tokens = section.tokens;
  let v = value;
  const negative = v < 0 && !signInFormat;
  v = Math.abs(v);

  const percentCount = tokens.filter((t) => t.t === 'percent').length;
  v *= 100 ** percentCount;

  const expIdx = tokens.findIndex((t) => t.t === 'exp');
  const slashIdx = tokens.findIndex((t) => t.t === 'slash');
  const pointIdx = tokens.findIndex((t) => t.t === 'point');
  const endOfInt = [pointIdx, expIdx, slashIdx].filter((x) => x >= 0).reduce((a, b) => Math.min(a, b), tokens.length);

  // Scaling: each comma that follows the last digit placeholder (or sits right before the
  // decimal point) divides by 1000. A comma between integer placeholders turns on grouping.
  const mantissaEnd = expIdx >= 0 ? expIdx : tokens.length;
  let lastDigit = -1;
  for (let i = 0; i < mantissaEnd; i++) if (tokens[i]!.t === 'digit') lastDigit = i;
  let scale = 0;
  for (let i = lastDigit + 1; i < mantissaEnd && tokens[i]!.t === 'comma'; i++) scale++;
  if (pointIdx > 0) for (let i = pointIdx - 1; i >= 0 && tokens[i]!.t === 'comma'; i--) scale++;
  v /= 1000 ** scale;
  let grouping = false;
  for (let i = 0; i < endOfInt; i++) {
    if (tokens[i]!.t !== 'comma') continue;
    const digitBefore = tokens.slice(0, i).some((p) => p.t === 'digit');
    const digitAfter = tokens.slice(i + 1, endOfInt).some((p) => p.t === 'digit');
    if (digitBefore && digitAfter) grouping = true;
  }

  // ---- fractions: "# ?/?" or "?/8"
  if (slashIdx >= 0) {
    const denTokens = tokens.slice(slashIdx + 1).filter((t) => t.t === 'digit').length;
    const fixedDen = (() => {
      const after = tokens.slice(slashIdx + 1);
      const lit = after.find((t) => t.t === 'lit');
      const n = lit && lit.t === 'lit' ? Number.parseInt(lit.v, 10) : Number.NaN;
      return Number.isFinite(n) && !after.some((t) => t.t === 'digit') ? n : undefined;
    })();
    // Is there a whole-number part? Digits, then a literal space, then numerator digits.
    const before = tokens.slice(0, slashIdx);
    const litSplit = before.findIndex((t, idx) => t.t === 'lit' && before.slice(0, idx).some((p) => p.t === 'digit'));
    const hasWhole = litSplit >= 0;
    const whole = hasWhole ? Math.floor(v) : 0;
    const rem = hasWhole ? v - whole : v;
    let num: number, den: number;
    if (fixedDen) {
      den = fixedDen;
      num = Math.round(rem * den);
    } else {
      [num, den] = approximateFraction(rem, 10 ** Math.max(1, denTokens) - 1);
    }
    let w = whole;
    if (num === den && hasWhole) {
      w += 1;
      num = 0;
    }
    const sep = hasWhole ? (before[litSplit] as { v: string }).v : '';
    const numWidth = before.slice(hasWhole ? litSplit + 1 : 0).filter((t) => t.t === 'digit').length;
    const fracStr = num === 0 && hasWhole ? ' '.repeat(numWidth + 1 + Math.max(denTokens, String(den).length)) : `${String(num).padStart(numWidth, ' ')}/${String(den).padEnd(denTokens, ' ')}`;
    const wholeStr = hasWhole ? (w === 0 && num !== 0 ? '' : String(w)) : '';
    const out = hasWhole ? `${wholeStr}${wholeStr && num !== 0 ? sep : ''}${num === 0 ? '' : fracStr}`.trimEnd() || '0' : fracStr;
    return (negative ? '-' : '') + out;
  }

  // ---- scientific
  let exponent = 0;
  if (expIdx >= 0) {
    const intPlaceholders = tokens.slice(0, expIdx).filter((t, idx) => t.t === 'digit' && (pointIdx < 0 || idx < pointIdx)).length || 1;
    if (v !== 0) {
      const e = Math.floor(Math.log10(v));
      exponent = intPlaceholders > 1 && tokens.slice(0, endOfInt).some((t) => t.t === 'digit' && t.v === '#') ? Math.floor(e / intPlaceholders) * intPlaceholders : e - (intPlaceholders - 1);
      v /= 10 ** exponent;
    }
  }

  const fracEnd = expIdx >= 0 ? expIdx : tokens.length;
  const fracTokens = pointIdx >= 0 ? tokens.slice(pointIdx + 1, fracEnd).filter((t) => t.t === 'digit') : [];
  const decimals = fracTokens.length;
  let rounded = Number((Math.round(Number(`${v}e${decimals}`)) + `e-${decimals}`).replace(/^NaN.*/, '0'));
  if (!Number.isFinite(rounded)) rounded = v;
  if (expIdx >= 0 && rounded >= 10 ** Math.max(1, tokens.slice(0, endOfInt).filter((t) => t.t === 'digit').length)) {
    rounded /= 10;
    exponent += 1;
  }
  const fixed = rounded.toFixed(decimals);
  const [intPartRaw, fracPartRaw = ''] = fixed.split('.') as [string, string?];
  let intDigits = intPartRaw === '0' ? '' : intPartRaw;

  // Fraction digits: '0' keeps zeros; '#' drops trailing zeros; '?' pads them with spaces.
  let fracOut = '';
  {
    const chars = fracPartRaw.split('');
    let trimTo = chars.length;
    while (trimTo > 0 && chars[trimTo - 1] === '0' && fracTokens[trimTo - 1] && (fracTokens[trimTo - 1] as { v: string }).v !== '0') trimTo--;
    for (let k = 0; k < chars.length; k++) {
      if (k < trimTo) fracOut += chars[k];
      else fracOut += (fracTokens[k] as { v: string }).v === '?' ? ' ' : '';
    }
  }

  // Integer placeholders, filled right to left.
  const intTokenIdx: number[] = [];
  for (let i = 0; i < endOfInt; i++) if (tokens[i]!.t === 'digit') intTokenIdx.push(i);
  const minDigits = intTokenIdx.filter((i) => (tokens[i] as { v: string }).v === '0').length;
  const fillIn = new Map<number, string>();
  if (grouping) {
    intDigits = groupThousands(intDigits.padStart(minDigits, '0'));
    if (intTokenIdx.length) fillIn.set(intTokenIdx[0]!, intDigits);
    for (const idx of intTokenIdx.slice(1)) fillIn.set(idx, '');
  } else {
    let remaining = intDigits;
    for (let k = intTokenIdx.length - 1; k >= 0; k--) {
      const idx = intTokenIdx[k]!;
      const ph = (tokens[idx] as { v: string }).v;
      let s: string;
      if (remaining.length) {
        s = k === 0 ? remaining : remaining.slice(-1);
        remaining = k === 0 ? '' : remaining.slice(0, -1);
      } else {
        s = ph === '0' ? '0' : ph === '?' ? ' ' : '';
      }
      fillIn.set(idx, s);
    }
  }

  let out = '';
  let fracPos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (i === expIdx) {
      const expDigits = tokens.slice(expIdx + 1).filter((x) => x.t === 'digit').length;
      const sign = exponent < 0 ? '-' : t.t === 'exp' && t.sign === '+' ? '+' : '';
      out += `E${sign}${pad(Math.abs(exponent), expDigits)}`;
      // Skip the exponent's digit placeholders.
      while (tokens[i + 1]?.t === 'digit') i++;
      continue;
    }
    switch (t.t) {
      case 'digit':
        if (i < endOfInt) out += fillIn.get(i) ?? '';
        else {
          // fraction digit
          out += fracOut[fracPos] ?? '';
          fracPos++;
        }
        break;
      case 'point':
        out += '.';
        break;
      case 'percent':
        out += '%';
        break;
      case 'lit':
        out += t.v;
        break;
      case 'text':
        break;
      default:
        break;
    }
  }
  // Excel drops the minus sign when the value rounds to zero ("-0.00" shows as "0.00").
  return (negative && rounded !== 0 ? '-' : '') + out;
}

function matches(cond: Condition, v: number): boolean {
  switch (cond.op) {
    case '<':
      return v < cond.value;
    case '>':
      return v > cond.value;
    case '=':
      return v === cond.value;
    case '<=':
      return v <= cond.value;
    case '>=':
      return v >= cond.value;
    case '<>':
      return v !== cond.value;
  }
}

function pickSection(f: CompiledFormat, v: number): { section: Section; signInFormat: boolean } {
  const s = f.sections;
  const numeric = s.filter((x, i) => i < 3 && !(x.kind === 'text' && i === s.length - 1 && s.length === 4));
  if (numeric.some((x) => x.condition)) {
    for (const x of numeric) if (x.condition && matches(x.condition, v)) return { section: x, signInFormat: false };
    const fallback = numeric.find((x) => !x.condition) ?? numeric[numeric.length - 1]!;
    return { section: fallback, signInFormat: false };
  }
  if (v > 0 || numeric.length === 1) return { section: numeric[0]!, signInFormat: false };
  if (v < 0) return { section: numeric[1] ?? numeric[0]!, signInFormat: numeric.length >= 2 };
  return { section: numeric[2] ?? numeric[0]!, signInFormat: false };
}

/** Format a cell value with an Excel number format code. */
export function formatValue(value: number | string | boolean, code: string, opts: FormatOptions = {}): FormatResult {
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' };
  const f = compile(code || 'General');

  if (typeof value === 'string') {
    // Text uses the 4th section, or a text-only single section; otherwise it is shown as is.
    const textSection = f.sections[3] ?? (f.sections.length === 1 && f.sections[0]!.kind === 'text' ? f.sections[0] : undefined);
    if (!textSection) return { text: value };
    let out = '';
    for (const t of textSection.tokens) {
      if (t.t === 'text') out += value;
      else if (t.t === 'lit') out += t.v;
    }
    return { text: out, color: textSection.color };
  }

  if (!Number.isFinite(value)) return { text: String(value) };
  const { section, signInFormat } = pickSection(f, value);
  let text: string;
  switch (section.kind) {
    case 'general': {
      const g = formatGeneral(signInFormat ? Math.abs(value) : value);
      text = section.tokens.map((t) => (t.t === 'general' ? g : t.t === 'lit' ? t.v : '')).join('');
      break;
    }
    case 'date':
      text = value < 0 ? '#'.repeat(10) : formatDate(section, value, opts);
      break;
    case 'text':
      text = section.tokens.map((t) => (t.t === 'text' ? formatGeneral(value) : t.t === 'lit' ? t.v : '')).join('');
      break;
    default:
      text = section.tokens.length ? formatNumberSection(section, value, signInFormat) : '';
  }
  return { text, color: section.color };
}

/** True when the format displays a date or time (used to right-align and label cells). */
export function isDateFormat(code: string): boolean {
  return compile(code).sections.some((s) => s.kind === 'date');
}
