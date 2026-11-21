import { attr, element, elements, numAttr, type XmlElement } from '../xml/parse';
import { readParaProps, readRunProps, type DocxTheme, type ParaProps } from './props';
import type { RunStyle } from './types';

interface Level {
  start: number;
  format: string;
  text: string;
  suffix: 'tab' | 'space' | 'nothing';
  pPr: ParaProps;
  rPr: Partial<RunStyle>;
  isLegal: boolean;
  /** Restart when a level at or above this 0-based index advances (default: any higher level; -1 never). */
  restart?: number;
}

interface NumDef {
  abstractId: string;
  levels: Level[];
  /** Has overrides, so it keeps its own counters. */
  independent: boolean;
}

/** Word uses Private Use Area code points from Symbol / Wingdings for bullets. */
const SYMBOL_BULLETS: Record<string, string> = {
  '': '•', '': '▪', '': '➢', '': '✓', '': '❖', '': '◻', '': '■',
  '': '◆', '': '➔', '': '⇨', '': '–', '': '◊', '': '○', '': '•',
};

export function mapSymbolChar(text: string): string {
  let out = '';
  for (const ch of text) {
    if (SYMBOL_BULLETS[ch]) out += SYMBOL_BULLETS[ch];
    else {
      const code = ch.codePointAt(0)!;
      // Other Symbol-font PUA characters map to their ASCII position.
      out += code >= 0xf020 && code <= 0xf0ff ? String.fromCharCode(code - 0xf000) : ch;
    }
  }
  return out;
}

function toRoman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const table: Array<[number, string]> = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let s = '';
  for (const [v, r] of table) while (n >= v) [s, n] = [s + r, n - v];
  return s;
}

function toLetters(n: number): string {
  // Word repeats letters: a..z, aa..zz, aaa...
  if (n <= 0) return '';
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

function ordinalSuffix(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]!);
}

export function formatNumber(n: number, format: string): string {
  switch (format) {
    case 'decimal':
      return String(n);
    case 'decimalZero':
      return n < 10 ? `0${n}` : String(n);
    case 'lowerLetter':
      return toLetters(n);
    case 'upperLetter':
      return toLetters(n).toUpperCase();
    case 'lowerRoman':
      return toRoman(n);
    case 'upperRoman':
      return toRoman(n).toUpperCase();
    case 'ordinal':
      return ordinalSuffix(n);
    case 'none':
      return '';
    case 'bullet':
      return '';
    default:
      return String(n);
  }
}

export class Numbering {
  private readonly nums = new Map<string, NumDef>();
  private readonly counters = new Map<string, number[]>();

  constructor(doc: XmlElement | undefined, theme: DocxTheme) {
    const abstracts = new Map<string, Level[]>();
    for (const a of elements(doc, 'abstractNum')) {
      const id = attr(a, 'abstractNumId');
      if (id !== undefined) abstracts.set(id, elements(a, 'lvl').map((l) => readLevel(l, theme)));
    }
    for (const n of elements(doc, 'num')) {
      const numId = attr(n, 'numId');
      const abstractId = attr(element(n, 'abstractNumId'), 'val');
      if (numId === undefined || abstractId === undefined) continue;
      const levels = (abstracts.get(abstractId) ?? []).map((l) => ({ ...l }));
      const overrides = elements(n, 'lvlOverride');
      for (const o of overrides) {
        const ilvl = numAttr(o, 'ilvl') ?? 0;
        const lvl = element(o, 'lvl');
        if (lvl) levels[ilvl] = readLevel(lvl, theme);
        const start = numAttr(element(o, 'startOverride'), 'val');
        if (start !== undefined && levels[ilvl]) levels[ilvl] = { ...levels[ilvl]!, start };
      }
      this.nums.set(numId, { abstractId, levels, independent: overrides.length > 0 });
    }
  }

  level(numId: string, ilvl: number): Level | undefined {
    return this.nums.get(numId)?.levels[ilvl];
  }

  /** Advance the counter for a list paragraph and return its marker text. */
  next(numId: string, ilvl: number): { text: string; level: Level } | undefined {
    const def = this.nums.get(numId);
    const level = def?.levels[ilvl];
    if (!def || !level) return undefined;
    // Lists that share an abstract definition continue each other's numbering unless overridden.
    const key = def.independent ? `n${numId}` : `a${def.abstractId}`;
    let counts = this.counters.get(key);
    if (!counts) {
      counts = def.levels.map((l) => l.start - 1);
      this.counters.set(key, counts);
    }
    counts[ilvl] = (counts[ilvl] ?? level.start - 1) + 1;
    for (let deeper = ilvl + 1; deeper < def.levels.length; deeper++) {
      const d = def.levels[deeper]!;
      if (d.restart === undefined || ilvl <= d.restart) counts[deeper] = d.start - 1;
    }
    if (level.format === 'bullet') return { text: mapSymbolChar(level.text), level };
    const text = level.text.replace(/%(\d)/g, (_, d: string) => {
      const i = Number(d) - 1;
      const l = def.levels[i];
      if (!l) return '';
      const value = Math.max(counts![i] ?? l.start, l.start);
      return formatNumber(value, level.isLegal ? 'decimal' : l.format);
    });
    return { text, level };
  }
}

function readLevel(lvl: XmlElement, theme: DocxTheme): Level {
  const suff = attr(element(lvl, 'suff'), 'val');
  const restart = numAttr(element(lvl, 'lvlRestart'), 'val');
  return {
    start: numAttr(element(lvl, 'start'), 'val') ?? 1,
    format: attr(element(lvl, 'numFmt'), 'val') ?? 'decimal',
    text: attr(element(lvl, 'lvlText'), 'val') ?? '',
    suffix: suff === 'space' ? 'space' : suff === 'nothing' ? 'nothing' : 'tab',
    pPr: readParaProps(element(lvl, 'pPr'), theme),
    rPr: readRunProps(element(lvl, 'rPr'), theme),
    isLegal: !!element(lvl, 'isLgl'),
    // lvlRestart N (1-based): restart after level N is used; 0 means never (-1 here).
    restart: restart === undefined ? undefined : restart - 1,
  };
}
