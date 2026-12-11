/**
 * PowerPoint 97–2003 text (MS-PPT 2.9): paragraph and character property exceptions, the master
 * text styles (TextMasterStyleAtom) and style runs (StyleTextPropAtom), turned into a TextBody.
 */
import type { BulletDef, SlideTextRun, TextBody, TextParagraph } from '../pptx/types';
import { Cursor, type Rec } from './records';

/** Master units (1/576 inch) to CSS px. */
export const muPx = (v: number) => v / 6;

/** A colour as stored in text properties: RGB, or an index into the slide's colour scheme. */
export type ColorIndex = { rgb: string } | { scheme: number };

/** Paragraph properties; only what is set. */
export interface ParaProps {
  hasBullet?: boolean;
  bulletHasFont?: boolean;
  bulletHasColor?: boolean;
  bulletHasSize?: boolean;
  bulletChar?: number;
  bulletFont?: number;
  bulletSize?: number;
  bulletColor?: ColorIndex;
  align?: number;
  lineSpacing?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  leftMargin?: number;
  indent?: number;
}

/** Character properties; only what is set. */
export interface CharProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  shadow?: boolean;
  emboss?: boolean;
  font?: number;
  size?: number;
  color?: ColorIndex;
  position?: number;
}

function colorIndex(c: Cursor): ColorIndex | undefined {
  const r = c.u8();
  const g = c.u8();
  const b = c.u8();
  const index = c.u8();
  if (index === 0xfe) return { rgb: `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}` };
  if (index < 8) return { scheme: index };
  return undefined;
}

/** TextPFException (MS-PPT 2.9.18). */
export function readParaProps(c: Cursor): ParaProps {
  const m = c.u32();
  const p: ParaProps = {};
  if (m & 0xf) {
    const f = c.u16();
    if (m & 1) p.hasBullet = (f & 1) !== 0;
    if (m & 2) p.bulletHasFont = (f & 2) !== 0;
    if (m & 4) p.bulletHasColor = (f & 4) !== 0;
    if (m & 8) p.bulletHasSize = (f & 8) !== 0;
  }
  if (m & 0x80) p.bulletChar = c.u16();
  if (m & 0x10) p.bulletFont = c.u16();
  if (m & 0x40) p.bulletSize = c.i16();
  if (m & 0x20) p.bulletColor = colorIndex(c);
  if (m & 0x800) p.align = c.u16();
  if (m & 0x1000) p.lineSpacing = c.i16();
  if (m & 0x2000) p.spaceBefore = c.i16();
  if (m & 0x4000) p.spaceAfter = c.i16();
  if (m & 0x100) p.leftMargin = c.i16();
  if (m & 0x400) p.indent = c.i16();
  if (m & 0x8000) c.skip(2); // defaultTabSize
  if (m & 0x100000) c.skip(c.u16() * 4); // tabStops
  if (m & 0x10000) c.skip(2); // fontAlign
  if (m & 0xe0000) c.skip(2); // wrapFlags
  if (m & 0x200000) c.skip(2); // textDirection
  return p;
}

/** TextCFException (MS-PPT 2.9.25). */
export function readCharProps(c: Cursor): CharProps {
  const m = c.u32();
  const p: CharProps = {};
  if (m & 0x3eb7) {
    const s = c.u16();
    if (m & 1) p.bold = (s & 1) !== 0;
    if (m & 2) p.italic = (s & 2) !== 0;
    if (m & 4) p.underline = (s & 4) !== 0;
    if (m & 0x10) p.shadow = (s & 0x10) !== 0;
    if (m & 0x200) p.emboss = (s & 0x200) !== 0;
  }
  if (m & 0x10000) p.font = c.u16();
  if (m & 0x200000) c.skip(2); // oldEAFontRef
  if (m & 0x400000) c.skip(2); // ansiFontRef
  if (m & 0x800000) c.skip(2); // symbolFontRef
  if (m & 0x20000) p.size = c.u16();
  if (m & 0x40000) p.color = colorIndex(c);
  if (m & 0x80000) p.position = c.i16();
  return p;
}

/** TextType (MS-PPT 2.13.33). */
export const TextType = { title: 0, body: 1, notes: 2, other: 4, centerBody: 5, centerTitle: 6, halfBody: 7, quarterBody: 8 } as const;

export interface LevelStyle {
  para: ParaProps;
  char: CharProps;
}

/** TextMasterStyleAtom (MS-PPT 2.9.35): up to five levels of paragraph and character properties. */
export function readMasterStyle(r: Rec): LevelStyle[] {
  const c = Cursor.of(r);
  const levels = Math.min(5, c.u16());
  const out: LevelStyle[] = [];
  for (let i = 0; i < levels && c.left > 0; i++) {
    // Text types from CenterBody on name their level.
    const level = r.instance >= 5 ? Math.min(4, c.u16()) : i;
    const para = readParaProps(c);
    const char = readCharProps(c);
    out[level] = { para, char };
  }
  return out;
}

/** The text types a text type takes its styles from, lowest priority first. */
function styleChain(textType: number): number[] {
  switch (textType) {
    case TextType.title:
      return [TextType.title];
    case TextType.centerTitle:
      return [TextType.title, TextType.centerTitle];
    case TextType.body:
      return [TextType.body];
    case TextType.centerBody:
    case TextType.halfBody:
    case TextType.quarterBody:
      return [TextType.body, textType];
    case TextType.notes:
      return [TextType.notes];
    default:
      return [TextType.other];
  }
}

export interface ParaRun extends ParaProps {
  count: number;
  level: number;
}

export interface CharRun extends CharProps {
  count: number;
}

/** StyleTextPropAtom (MS-PPT 2.9.44): paragraph runs then character runs, covering the text plus its final mark. */
export function readStyleRuns(r: Rec | undefined, textLength: number): { paras: ParaRun[]; chars: CharRun[] } {
  const paras: ParaRun[] = [];
  const chars: CharRun[] = [];
  if (!r) return { paras, chars };
  const c = Cursor.of(r);
  const total = textLength + 1;
  for (let seen = 0; seen < total && c.has(6);) {
    const count = c.u32();
    const level = c.u16();
    const props = readParaProps(c);
    if (count === 0) break;
    paras.push({ ...props, count, level: Math.min(4, level) });
    seen += count;
  }
  for (let seen = 0; seen < total && c.has(8);) {
    const count = c.u32();
    const props = readCharProps(c);
    if (count === 0) break;
    chars.push({ ...props, count });
    seen += count;
  }
  return { paras, chars };
}

/** What text needs from its slide: colours, fonts and the master's styles. */
export interface TextEnv {
  scheme: string[];
  fonts: string[];
  /** Master text styles by text type. */
  masterStyles: Map<number, LevelStyle[]>;
  /** Document defaults (TextPFExceptionAtom, TextCFExceptionAtom). */
  defaultPara: ParaProps;
  defaultChar: CharProps;
  slideNumber: number;
}

export const resolveColorIndex = (c: ColorIndex | undefined, scheme: string[]): string | undefined => (!c ? undefined : 'rgb' in c ? c.rgb : scheme[c.scheme]);

/** Props for one level of a text type, from the defaults up through the master's styles. */
export function levelStyle(env: TextEnv, textType: number, level: number): LevelStyle {
  let para: ParaProps = { ...env.defaultPara };
  let char: CharProps = { ...env.defaultChar };
  for (const t of styleChain(textType)) {
    const styles = env.masterStyles.get(t);
    if (!styles) continue;
    // Each level takes what it doesn't set from the levels above it.
    for (let l = 0; l <= level; l++) {
      const s = styles[l];
      if (!s) continue;
      para = { ...para, ...defined(s.para) };
      char = { ...char, ...defined(s.char) };
    }
  }
  return { para, char };
}

function defined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k in o) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

export type RulerLevel = Pick<ParaProps, 'leftMargin' | 'indent'>;

/** TextRulerAtom (MS-PPT 2.9.57): a shape's own margins and indents per level. */
export function readRuler(r: Rec | undefined): RulerLevel[] | undefined {
  if (!r) return undefined;
  const c = Cursor.of(r);
  const m = c.u32();
  if (m & 2) c.skip(2); // cLevels
  if (m & 1) c.skip(2); // defaultTabSize
  if (m & 4) c.skip(c.u16() * 4); // tabStops
  const out: RulerLevel[] = [];
  for (let l = 0; l < 5; l++) {
    const level: RulerLevel = {};
    if (m & (8 << l)) level.leftMargin = c.i16();
    if (m & (0x100 << l)) level.indent = c.i16();
    out.push(level);
  }
  return out;
}

const ALIGN: TextParagraph['align'][] = ['left', 'center', 'right', 'justify', 'justify', 'justify', 'justify'];

/** Line or paragraph spacing: ≥ 0 is a percentage of the line, < 0 is master units. */
const spacingPx = (v: number | undefined, size: number): number => (!v ? 0 : v < 0 ? muPx(-v) : (v / 100) * size * 1.2 * (4 / 3));

export interface TextBodyShape {
  insets: TextBody['insets'];
  anchor: TextBody['anchor'];
  anchorCenter: boolean;
  wrap: boolean;
  vertical?: TextBody['vertical'];
}

/**
 * Text with its style runs → paragraphs. `text` uses "\r" between paragraphs and "\v" for line
 * breaks. Slide-number fields are written as "*" with a SlideNumberMCAtom; we leave them as text.
 */
export function buildParagraphs(text: string, runs: { paras: ParaRun[]; chars: CharRun[] }, textType: number, env: TextEnv, ruler?: RulerLevel[]): TextParagraph[] {
  const out: TextParagraph[] = [];
  const paraTexts = text.split('\r');
  let offset = 0;
  // Run cursors: which run covers a character offset.
  const at = <T extends { count: number }>(list: T[]) => {
    let i = 0;
    let end = list[0]?.count ?? Number.POSITIVE_INFINITY;
    return (pos: number): T | undefined => {
      while (pos >= end && i < list.length - 1) {
        i++;
        end += list[i]!.count;
      }
      return pos < end || i === list.length - 1 ? list[i] : undefined;
    };
  };
  const paraAt = at(runs.paras);
  const charAt = at(runs.chars);

  for (const pt of paraTexts) {
    const pr = paraAt(offset);
    const level = pr?.level ?? 0;
    const base = levelStyle(env, textType, level);
    const para = { ...base.para, ...ruler?.[level], ...(pr ? defined(stripRun(pr)) : {}) };
    const slideRuns: SlideTextRun[] = [];
    // Split the paragraph's text where the character run changes.
    let i = 0;
    while (i < pt.length) {
      const cr = charAt(offset + i);
      let j = i + 1;
      while (j < pt.length && charAt(offset + j) === cr) j++;
      const props = { ...base.char, ...(cr ? defined(stripRun(cr)) : {}) };
      const pieces = pt.slice(i, j).split('\v');
      pieces.forEach((piece, k) => {
        if (k > 0) slideRuns.push({ ...runStyle(props, env), text: '', isBreak: true });
        if (piece) slideRuns.push({ ...runStyle(props, env), text: stripControls(piece) });
      });
      i = j;
    }
    const endProps = { ...base.char, ...(charAt(offset + pt.length) ? defined(stripRun(charAt(offset + pt.length)!)) : {}) };
    const endSize = endProps.size ?? 18;
    const firstSize = slideRuns.find((r) => r.text)?.size ?? endSize;
    let bullet: BulletDef | undefined;
    if (para.hasBullet && pt.trim()) {
      const ch = para.bulletChar ?? 0x2022;
      const font = para.bulletHasFont && para.bulletFont !== undefined ? env.fonts[para.bulletFont] : undefined;
      bullet = { text: bulletText(ch, font) };
      if (font && !/^(symbol|wingdings)/i.test(font)) bullet.font = font;
      if (para.bulletHasColor) bullet.color = resolveColorIndex(para.bulletColor, env.scheme);
      if (para.bulletHasSize && para.bulletSize && para.bulletSize > 0) bullet.sizePct = para.bulletSize / 100;
    }
    const marginLeft = muPx(para.leftMargin ?? 0);
    out.push({
      align: ALIGN[para.align ?? 0] ?? 'left',
      level,
      // PowerPoint stores where the text and the first line (bullet) start; we store a margin and a first-line offset.
      marginLeft,
      indent: muPx(para.indent ?? 0) - marginLeft,
      spaceBefore: spacingPx(para.spaceBefore, firstSize),
      spaceAfter: spacingPx(para.spaceAfter, firstSize),
      lineSpacing: para.lineSpacing === undefined || para.lineSpacing === 100 ? undefined : para.lineSpacing < 0 ? { pt: -para.lineSpacing / 8 } : { pct: para.lineSpacing / 100 },
      bullet,
      runs: slideRuns,
      endSize,
    });
    offset += pt.length + 1;
  }
  return out;
}

/** Control characters other than the ones handled above (fields and the like) aren't drawn. */
const stripControls = (s: string) => [...s].filter((ch) => ch.charCodeAt(0) >= 0x20 || ch === '\t').join('');

function stripRun<T extends { count: number; level?: number }>(r: T): Omit<T, 'count' | 'level'> {
  const { count: _c, level: _l, ...rest } = r;
  return rest;
}

function runStyle(p: CharProps, env: TextEnv): Omit<SlideTextRun, 'text'> {
  const font = p.font !== undefined ? env.fonts[p.font] : undefined;
  return {
    size: p.size || 18,
    font,
    bold: p.bold || undefined,
    italic: p.italic || undefined,
    underline: p.underline || undefined,
    color: resolveColorIndex(p.color, env.scheme),
    baseline: p.position ? p.position : undefined,
  };
}

/** Symbol and Wingdings bullets are private-use characters; show the usual Unicode look-alike. */
const SYMBOL_BULLETS: Record<number, string> = {
  0xb7: '•',
  0xa7: '▪',
  0xa8: '◆',
  0xd8: '➢',
  0xfc: '✓',
  0x6e: '■',
  0x71: '❑',
  0x75: '◆',
  0x76: '❖',
  0xa9: '◊',
  0x9f: '•',
  0xa1: '○',
  0x6c: '●',
  0xe8: '➔',
  0x77: '⬥',
};

function bulletText(ch: number, font: string | undefined): string {
  const low = ch >= 0xf000 && ch <= 0xf0ff ? ch - 0xf000 : ch;
  if (font && /^(symbol|wingdings|webdings)/i.test(font)) return SYMBOL_BULLETS[low] ?? '•';
  if (ch >= 0xf000 && ch <= 0xf0ff) return SYMBOL_BULLETS[low] ?? '•';
  return ch < 0x20 ? '•' : String.fromCharCode(ch);
}
