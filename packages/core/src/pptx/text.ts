import { attr, element, elements, localName, numAttr, relId, textContent, type XmlElement } from '../xml/parse';
import { resolveColor, type ColorContext } from '../drawingml/color';
import { emuPx } from '../drawingml/fill';
import type { BulletDef, TextBody, TextParagraph, SlideTextRun, TextRunStyle } from './types';

export interface ThemeFonts {
  major: string;
  minor: string;
}

export interface TextContext {
  color: ColorContext;
  fonts: ThemeFonts;
  /** Text colour from the shape style's fontRef, used when nothing else sets one. */
  defaultColor?: string;
  defaultFont?: string;
  slideNumber: number;
  /** Resolve a hyperlink relationship id. */
  link: (relId: string) => string | undefined;
}

/** Sources for one text body, lowest priority first. */
export interface TextSources {
  /** List styles (lstStyle, txStyles/bodyStyle, defaultTextStyle): each holds lvl1pPr..lvl9pPr. */
  lstStyles: Array<XmlElement | undefined>;
  /** bodyPr from master placeholder, layout placeholder, then the shape. */
  bodyPrs: Array<XmlElement | undefined>;
}

function resolveFont(typeface: string | undefined, fonts: ThemeFonts): string | undefined {
  if (!typeface) return undefined;
  if (typeface.startsWith('+mj')) return fonts.major;
  if (typeface.startsWith('+mn')) return fonts.minor;
  return typeface;
}

/** Read run properties (rPr, defRPr, endParaRPr) — only what is set. */
function readRunProps(rPr: XmlElement | undefined, ctx: TextContext): Partial<TextRunStyle> {
  if (!rPr) return {};
  const out: Partial<TextRunStyle> = {};
  const sz = numAttr(rPr, 'sz');
  if (sz) out.size = sz / 100;
  const b = attr(rPr, 'b');
  if (b !== undefined) out.bold = b === '1' || b === 'true';
  const i = attr(rPr, 'i');
  if (i !== undefined) out.italic = i === '1' || i === 'true';
  const u = attr(rPr, 'u');
  if (u !== undefined) out.underline = u !== 'none';
  const strike = attr(rPr, 'strike');
  if (strike !== undefined) out.strike = strike !== 'noStrike';
  const baseline = numAttr(rPr, 'baseline');
  if (baseline !== undefined) out.baseline = baseline / 1000;
  const cap = attr(rPr, 'cap');
  if (cap) out.caps = cap === 'all' ? 'all' : cap === 'small' ? 'small' : undefined;
  const spc = numAttr(rPr, 'spc');
  if (spc !== undefined) out.spacing = (spc / 100) * (4 / 3);
  const fill = element(rPr, 'solidFill') ?? element(rPr, 'gradFill');
  if (fill) {
    const c = localName(fill.name) === 'gradFill' ? resolveColor(elements(element(fill, 'gsLst'), 'gs')[0], ctx.color) : resolveColor(fill, ctx.color);
    if (c) out.color = c;
  }
  const hl = element(rPr, 'highlight');
  if (hl) {
    const c = resolveColor(hl, ctx.color);
    if (c) out.highlight = c;
  }
  const font = resolveFont(attr(element(rPr, 'latin'), 'typeface'), ctx.fonts);
  if (font) out.font = font;
  return out;
}

interface ParaProps {
  align?: TextParagraph['align'];
  marL?: number;
  indent?: number;
  rtl?: boolean;
  lnSpc?: { pct: number } | { pt: number };
  spcBef?: { pct: number } | { pt: number };
  spcAft?: { pct: number } | { pt: number };
  bullet?: { kind: 'none' } | { kind: 'char'; char: string } | { kind: 'auto'; scheme: string; startAt: number };
  buFont?: string;
  buColor?: string;
  buSizePct?: number;
  defRPr?: Partial<TextRunStyle>;
}

function readSpacing(el: XmlElement | undefined): { pct: number } | { pt: number } | undefined {
  if (!el) return undefined;
  const pct = numAttr(element(el, 'spcPct'), 'val');
  if (pct !== undefined) return { pct: pct / 100000 };
  const pts = numAttr(element(el, 'spcPts'), 'val');
  if (pts !== undefined) return { pt: pts / 100 };
  return undefined;
}

const ALIGN: Record<string, TextParagraph['align']> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', justLow: 'justify', dist: 'justify', thaiDist: 'justify' };

function readParaProps(pPr: XmlElement | undefined, ctx: TextContext): ParaProps {
  if (!pPr) return {};
  const out: ParaProps = {};
  const algn = attr(pPr, 'algn');
  if (algn) out.align = ALIGN[algn] ?? 'left';
  const marL = numAttr(pPr, 'marL');
  if (marL !== undefined) out.marL = emuPx(marL);
  const indent = numAttr(pPr, 'indent');
  if (indent !== undefined) out.indent = emuPx(indent);
  const rtl = attr(pPr, 'rtl');
  if (rtl !== undefined) out.rtl = rtl === '1';
  out.lnSpc = readSpacing(element(pPr, 'lnSpc'));
  out.spcBef = readSpacing(element(pPr, 'spcBef'));
  out.spcAft = readSpacing(element(pPr, 'spcAft'));
  if (element(pPr, 'buNone')) out.bullet = { kind: 'none' };
  const buChar = element(pPr, 'buChar');
  if (buChar) out.bullet = { kind: 'char', char: attr(buChar, 'char') ?? '•' };
  const buAuto = element(pPr, 'buAutoNum');
  if (buAuto) out.bullet = { kind: 'auto', scheme: attr(buAuto, 'type') ?? 'arabicPeriod', startAt: numAttr(buAuto, 'startAt') ?? 1 };
  const buFont = attr(element(pPr, 'buFont'), 'typeface');
  if (buFont) out.buFont = resolveFont(buFont, ctx.fonts);
  const buClr = element(pPr, 'buClr');
  if (buClr) out.buColor = resolveColor(buClr, ctx.color);
  const buSz = numAttr(element(pPr, 'buSzPct'), 'val');
  if (buSz !== undefined) out.buSizePct = buSz / 100000;
  const defRPr = element(pPr, 'defRPr');
  if (defRPr) out.defRPr = readRunProps(defRPr, ctx);
  // Drop unset keys so merging keeps inherited values.
  for (const k of Object.keys(out) as Array<keyof ParaProps>) if (out[k] === undefined) delete out[k];
  return out;
}

function mergePara(levels: ParaProps[]): ParaProps {
  const out: ParaProps = {};
  for (const l of levels) {
    const { defRPr, ...rest } = l;
    Object.assign(out, rest);
    if (defRPr) out.defRPr = { ...out.defRPr, ...defRPr };
  }
  return out;
}

function toRoman(n: number): string {
  const t: Array<[number, string]> = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  for (const [v, r] of t) while (n >= v) [s, n] = [s + r, n - v];
  return s;
}

/** Text of an auto-number bullet (ECMA-376 ST_TextAutonumberScheme). */
export function autoNumber(scheme: string, n: number): string {
  const letter = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1);
  let core: string;
  if (scheme.startsWith('alphaLc')) core = letter;
  else if (scheme.startsWith('alphaUc')) core = letter.toUpperCase();
  else if (scheme.startsWith('romanLc')) core = toRoman(n);
  else if (scheme.startsWith('romanUc')) core = toRoman(n).toUpperCase();
  else core = String(n);
  if (scheme.endsWith('ParenBoth')) return `(${core})`;
  if (scheme.endsWith('ParenR')) return `${core})`;
  if (scheme.endsWith('Period')) return `${core}.`;
  if (scheme.endsWith('Minus')) return `- ${core} -`;
  return core;
}

const levelKey = (level: number) => `lvl${level + 1}pPr`;

/** Build a TextBody from p:txBody / a:txBody plus inherited list styles and body properties. */
export function readTextBody(txBody: XmlElement | undefined, sources: TextSources, ctx: TextContext): TextBody | undefined {
  if (!txBody) return undefined;
  const bodyPrs = [...sources.bodyPrs, element(txBody, 'bodyPr')];
  const bp = (name: string) => {
    let v: string | undefined;
    for (const b of bodyPrs) {
      const a = attr(b, name);
      if (a !== undefined) v = a;
    }
    return v;
  };
  const autofitHolder = [...bodyPrs].reverse().find((b) => element(b, 'normAutofit') || element(b, 'spAutoFit') || element(b, 'noAutofit'));
  const norm = element(autofitHolder, 'normAutofit');
  const ins = (name: string, def: number) => {
    const v = bp(name);
    return v !== undefined ? emuPx(Number(v)) : def;
  };
  const anchor = bp('anchor');
  const vert = bp('vert');
  const body: TextBody = {
    insets: { l: ins('lIns', 9.6), t: ins('tIns', 4.8), r: ins('rIns', 9.6), b: ins('bIns', 4.8) },
    anchor: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top',
    anchorCenter: bp('anchorCtr') === '1',
    wrap: bp('wrap') !== 'none',
    vertical: vert === 'vert' || vert === 'eaVert' ? 'vert' : vert === 'vert270' ? 'vert270' : vert === 'wordArtVert' ? 'stacked' : undefined,
    fontScale: norm ? (numAttr(norm, 'fontScale') ?? 100000) / 100000 : 1,
    lineReduction: norm ? (numAttr(norm, 'lnSpcReduction') ?? 0) / 100000 : 0,
    columns: Number(bp('numCol') ?? 1) || 1,
    paragraphs: [],
  };

  const ownLst = element(txBody, 'lstStyle');
  const lstStyles = [...sources.lstStyles, ownLst];
  const counters: number[] = [];

  for (const p of elements(txBody, 'p')) {
    const pPr = element(p, 'pPr');
    const level = Math.min(8, numAttr(pPr, 'lvl') ?? 0);
    const props = mergePara([
      ...lstStyles.map((ls) => readParaProps(element(ls, levelKey(level)), ctx)),
      readParaProps(pPr, ctx),
    ]);
    const baseRun: Partial<TextRunStyle> = { size: 18, color: ctx.defaultColor, font: ctx.defaultFont ?? ctx.fonts.minor, ...props.defRPr };

    const runs: SlideTextRun[] = [];
    for (const c of elements(p)) {
      const tag = localName(c.name);
      if (tag === 'r' || tag === 'fld') {
        const rPr = element(c, 'rPr');
        const style = { ...baseRun, ...readRunProps(rPr, ctx) } as TextRunStyle;
        let text = textContent(element(c, 't'));
        if (tag === 'fld' && attr(c, 'type') === 'slidenum') text = String(ctx.slideNumber);
        const linkId = relId(element(rPr, 'hlinkClick'));
        const link = linkId ? ctx.link(linkId) : undefined;
        runs.push({ ...style, text, link });
      } else if (tag === 'br') {
        runs.push({ ...(baseRun as TextRunStyle), ...readRunProps(element(c, 'rPr'), ctx), text: '', isBreak: true });
      }
    }
    const endProps = readRunProps(element(p, 'endParaRPr'), ctx);
    const endSize = (endProps.size ?? baseRun.size ?? 18) * body.fontScale;
    const firstSize = runs.find((r) => r.text)?.size ?? baseRun.size ?? 18;

    // Bullets only show on paragraphs with text.
    let bullet: BulletDef | undefined;
    const hasText = runs.some((r) => r.text.trim());
    if (props.bullet?.kind === 'auto') {
      counters[level] = (counters[level] ?? props.bullet.startAt - 1) + 1;
      counters.length = level + 1;
      if (hasText) bullet = { text: autoNumber(props.bullet.scheme, counters[level]!) };
    } else {
      counters.length = level;
      if (props.bullet?.kind === 'char' && hasText) bullet = { text: props.bullet.char };
    }
    if (bullet) {
      bullet.font = props.buFont;
      bullet.color = props.buColor;
      bullet.sizePct = props.buSizePct;
    }

    const toPx = (s: { pct: number } | { pt: number } | undefined) =>
      !s ? 0 : 'pt' in s ? (s.pt * 4) / 3 : s.pct * firstSize * body.fontScale * 1.2 * (4 / 3);
    let lineSpacing = props.lnSpc;
    if (lineSpacing && 'pct' in lineSpacing && body.lineReduction) lineSpacing = { pct: Math.max(0.5, lineSpacing.pct - body.lineReduction) };
    else if (!lineSpacing && body.lineReduction) lineSpacing = { pct: 1 - body.lineReduction };

    body.paragraphs.push({
      align: props.align ?? 'left',
      level,
      marginLeft: props.marL ?? 0,
      indent: props.indent ?? 0,
      spaceBefore: toPx(props.spcBef),
      spaceAfter: toPx(props.spcAft),
      lineSpacing,
      bullet,
      runs: runs.map((r) => ({ ...r, size: r.size * body.fontScale })),
      endSize,
      rtl: props.rtl,
    });
  }
  return body;
}

/** Plain text of a text body (speaker notes, accessibility). */
export function plainText(txBody: XmlElement | undefined): string {
  return elements(txBody, 'p')
    .map((p) => elements(p).map((c) => (localName(c.name) === 'br' ? '\n' : textContent(element(c, 't')))).join(''))
    .join('\n')
    .trim();
}
