import { attr, boolAttr, element, elements, numAttr, type XmlElement } from '../xml/parse';
import { applyTint } from '../xlsx/colors';
import type { BorderLine, Borders, LineSpacing, ParagraphStyle, RunStyle, TabStopDef } from './types';

// ---------- units ----------

/** 1/20 pt → px. */
const twips = (v: number | undefined) => (v === undefined ? undefined : v / 15);
/** EMU → px. */
export const emu = (v: number | undefined) => (v === undefined ? undefined : v / 9525);

// ---------- theme ----------

export interface DocxTheme {
  /** Colour by scheme name (accent1, dk1, hlink, ...). */
  colors: Record<string, string>;
  majorFont: string;
  minorFont: string;
}

const THEME_ALIASES: Record<string, string> = {
  text1: 'dk1',
  background1: 'lt1',
  text2: 'dk2',
  background2: 'lt2',
  dark1: 'dk1',
  light1: 'lt1',
  dark2: 'dk2',
  light2: 'lt2',
  hyperlink: 'hlink',
  followedHyperlink: 'folHlink',
};

export function readTheme(theme: XmlElement | undefined): DocxTheme {
  const elementsRoot = element(theme, 'themeElements');
  const scheme = element(elementsRoot, 'clrScheme');
  const colors: Record<string, string> = {
    dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31',
    accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72',
  };
  for (const c of elements(scheme)) {
    const name = c.name.split(':').pop()!;
    const v = elements(c)[0];
    const hex = attr(v, 'lastClr') ?? attr(v, 'val');
    if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) colors[name] = hex.toUpperCase();
  }
  const fonts = element(elementsRoot, 'fontScheme');
  const face = (kind: string) => attr(element(element(fonts, kind), 'latin'), 'typeface');
  return { colors, majorFont: face('majorFont') || 'Calibri Light', minorFont: face('minorFont') || 'Calibri' };
}

/** Resolve w:color / w:shd-style colour attributes (val, themeColor, themeTint, themeShade). */
export function colorFrom(el: XmlElement | undefined, theme: DocxTheme, valAttr = 'val', prefix = 'theme'): string | undefined {
  if (!el) return undefined;
  const themeName = attr(el, `${prefix}Color`);
  let hex: string | undefined;
  if (themeName) hex = theme.colors[THEME_ALIASES[themeName] ?? themeName];
  if (!hex) {
    const v = attr(el, valAttr);
    if (!v || v === 'auto' || !/^[0-9a-fA-F]{6}$/.test(v)) return undefined;
    hex = v.toUpperCase();
  }
  const tint = attr(el, `${prefix}Tint`);
  const shade = attr(el, `${prefix}Shade`);
  if (themeName && tint) hex = applyTint(hex, 1 - Number.parseInt(tint, 16) / 255);
  if (themeName && shade) hex = applyTint(hex, -(1 - Number.parseInt(shade, 16) / 255));
  return `#${hex.toLowerCase()}`;
}

const HIGHLIGHTS: Record<string, string> = {
  yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000',
  darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000',
  darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff',
};

// ---------- borders ----------

export function readBorder(el: XmlElement | undefined, theme: DocxTheme): BorderLine | undefined {
  if (!el) return undefined;
  const val = attr(el, 'val') ?? 'single';
  if (val === 'nil' || val === 'none') return { style: 'none', width: 0, color: 'transparent' };
  const sz = numAttr(el, 'sz') ?? 4;
  let style: BorderLine['style'] = 'solid';
  if (/double|triple|thinThick|thickThin/i.test(val)) style = 'double';
  else if (/^dot(ted)?$/i.test(val)) style = 'dotted';
  else if (/dash|dot/i.test(val)) style = 'dashed';
  let width = Math.max(1, Math.round((sz / 6) * 10) / 10);
  if (style === 'double') width = Math.max(3, width * 3);
  if (val === 'thick') width = Math.max(width, 2);
  return { style, width, color: colorFrom(el, theme, 'color') ?? '#000000' };
}

export function readBorders(el: XmlElement | undefined, theme: DocxTheme): Borders & { insideH?: BorderLine; insideV?: BorderLine } {
  if (!el) return {};
  return {
    top: readBorder(element(el, 'top'), theme),
    right: readBorder(element(el, 'right') ?? element(el, 'end'), theme),
    bottom: readBorder(element(el, 'bottom'), theme),
    left: readBorder(element(el, 'left') ?? element(el, 'start'), theme),
    insideH: readBorder(element(el, 'insideH'), theme),
    insideV: readBorder(element(el, 'insideV'), theme),
  };
}

// ---------- run properties ----------

function toggle(el: XmlElement | undefined, local: string): boolean | undefined {
  const c = element(el, local);
  return c ? boolAttr(c, 'val', true) : undefined;
}

/** Strip undefined values so object spread only overrides what a level actually sets. */
export function defined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k in o) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

export function readRunProps(rPr: XmlElement | undefined, theme: DocxTheme): Partial<RunStyle> {
  if (!rPr) return {};
  const fonts = element(rPr, 'rFonts');
  let fontFamily = attr(fonts, 'ascii') ?? attr(fonts, 'hAnsi');
  const themeFont = attr(fonts, 'asciiTheme') ?? attr(fonts, 'hAnsiTheme');
  if (!fontFamily && themeFont) fontFamily = themeFont.startsWith('major') ? theme.majorFont : theme.minorFont;
  const sz = numAttr(element(rPr, 'sz'), 'val');
  const u = element(rPr, 'u');
  const uVal = attr(u, 'val');
  let underline: RunStyle['underline'];
  if (u && uVal !== 'none') {
    if (!uVal || uVal === 'single' || uVal === 'words') underline = 'single';
    else if (uVal.startsWith('double')) underline = 'double';
    else if (uVal.startsWith('dot')) underline = 'dotted';
    else if (uVal.startsWith('dash')) underline = 'dashed';
    else if (uVal.startsWith('wav')) underline = 'wavy';
    else if (uVal === 'thick') underline = 'thick';
    else underline = 'single';
  }
  const va = attr(element(rPr, 'vertAlign'), 'val');
  const highlight = attr(element(rPr, 'highlight'), 'val');
  const shd = element(rPr, 'shd');
  const spacing = numAttr(element(rPr, 'spacing'), 'val');
  return defined<RunStyle>({
    fontFamily,
    size: sz !== undefined ? sz / 2 : undefined,
    bold: toggle(rPr, 'b'),
    italic: toggle(rPr, 'i'),
    underline: u ? (underline ?? ('none' as never)) : undefined,
    underlineColor: u ? colorFrom(u, theme, 'color') : undefined,
    strike: toggle(rPr, 'strike'),
    doubleStrike: toggle(rPr, 'dstrike'),
    color: colorFrom(element(rPr, 'color'), theme),
    highlight: highlight && highlight !== 'none' ? HIGHLIGHTS[highlight] : undefined,
    shading: shd ? colorFrom(shd, theme, 'fill', 'themeFill') : undefined,
    vertAlign: va === 'superscript' || va === 'subscript' ? va : undefined,
    caps: toggle(rPr, 'caps'),
    smallCaps: toggle(rPr, 'smallCaps'),
    spacing: spacing !== undefined ? spacing / 15 : undefined,
    hidden: toggle(rPr, 'vanish'),
  });
}

// ---------- paragraph properties ----------

/** Paragraph properties as read from one level; merged later in priority order. */
/** A tab stop as declared at one style level; `clear` removes an inherited stop at that position. */
export type TabDecl = Omit<TabStopDef, 'align'> & { align: TabStopDef['align'] | 'clear' };

export interface ParaProps extends Partial<Omit<ParagraphStyle, 'tabs'>> {
  tabs?: TabDecl[];
  styleId?: string;
  numId?: string;
  numLevel?: number;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
  outlineLevel?: number;
  contextualSpacing?: boolean;
  beforeAuto?: boolean;
  afterAuto?: boolean;
}

export function readParaProps(pPr: XmlElement | undefined, theme: DocxTheme): ParaProps {
  if (!pPr) return {};
  const ind = element(pPr, 'ind');
  const spacing = element(pPr, 'spacing');
  const jc = attr(element(pPr, 'jc'), 'val');
  let align: ParagraphStyle['align'];
  if (jc === 'center') align = 'center';
  else if (jc === 'right' || jc === 'end') align = 'right';
  else if (jc === 'both' || jc === 'distribute' || jc === 'thaiDistribute') align = 'justify';
  else if (jc === 'left' || jc === 'start') align = 'left';

  let firstLine: number | undefined;
  const hanging = numAttr(ind, 'hanging');
  // `first-line` is a non-standard spelling written by some converters (e.g. macOS textutil).
  const first = numAttr(ind, 'firstLine') ?? numAttr(ind, 'first-line');
  if (hanging !== undefined) firstLine = -hanging / 15;
  else if (first !== undefined) firstLine = first / 15;

  let line: LineSpacing | undefined;
  const lineVal = numAttr(spacing, 'line');
  if (lineVal !== undefined) {
    const rule = attr(spacing, 'lineRule') ?? 'auto';
    line = rule === 'auto' ? { rule: 'auto', multiple: lineVal / 240 } : { rule: rule === 'exact' ? 'exact' : 'atLeast', px: lineVal / 15 };
  }
  const tabsEl = element(pPr, 'tabs');
  const tabs: TabDecl[] | undefined = tabsEl
    ? elements(tabsEl, 'tab').map((t) => {
        const val = attr(t, 'val') ?? 'left';
        const leader = attr(t, 'leader');
        return {
          pos: (numAttr(t, 'pos') ?? 0) / 15,
          align: (val === 'start' ? 'left' : val === 'end' ? 'right' : val === 'num' ? 'decimal' : val) as TabDecl['align'],
          leader: leader && leader !== 'none' ? (leader as TabStopDef['leader']) : undefined,
        };
      })
    : undefined;
  const numPr = element(pPr, 'numPr');
  const shd = element(pPr, 'shd');
  const pBdr = element(pPr, 'pBdr');
  const bidi = element(pPr, 'bidi');
  return defined<ParaProps>({
    styleId: attr(element(pPr, 'pStyle'), 'val'),
    align,
    indentLeft: twips(numAttr(ind, 'left') ?? numAttr(ind, 'start')),
    indentRight: twips(numAttr(ind, 'right') ?? numAttr(ind, 'end')),
    firstLine,
    spaceBefore: twips(numAttr(spacing, 'before')),
    spaceAfter: twips(numAttr(spacing, 'after')),
    beforeAuto: spacing ? boolAttr(spacing, 'beforeAutospacing') || undefined : undefined,
    afterAuto: spacing ? boolAttr(spacing, 'afterAutospacing') || undefined : undefined,
    line,
    shading: shd ? colorFrom(shd, theme, 'fill', 'themeFill') : undefined,
    borders: pBdr ? readBorders(pBdr, theme) : undefined,
    rtl: bidi ? boolAttr(bidi, 'val', true) : undefined,
    numId: numPr ? attr(element(numPr, 'numId'), 'val') : undefined,
    numLevel: numPr ? numAttr(element(numPr, 'ilvl'), 'val') : undefined,
    keepNext: toggle(pPr, 'keepNext'),
    pageBreakBefore: toggle(pPr, 'pageBreakBefore'),
    outlineLevel: numAttr(element(pPr, 'outlineLvl'), 'val'),
    contextualSpacing: toggle(pPr, 'contextualSpacing'),
    tabs,
    widowControl: toggle(pPr, 'widowControl'),
    keepLines: toggle(pPr, 'keepLines'),
  });
}

// ---------- style sheet ----------

export interface TableStyleParts {
  pPr: ParaProps;
  rPr: Partial<RunStyle>;
  shading?: string;
  borders?: ReturnType<typeof readBorders>;
}

export interface StyleDef {
  id: string;
  type: 'paragraph' | 'character' | 'table' | 'numbering';
  name?: string;
  basedOn?: string;
  pPr: ParaProps;
  rPr: Partial<RunStyle>;
  /** Table styles: conditional formatting by type (wholeTable, firstRow, band1Horz, ...). */
  conditional?: Record<string, TableStyleParts>;
  tblBorders?: ReturnType<typeof readBorders>;
  cellMargin?: Partial<Record<'top' | 'right' | 'bottom' | 'left', number>>;
  rowBandSize?: number;
}

export interface StyleSheet {
  styles: Map<string, StyleDef>;
  defaultParagraph?: string;
  defaultTable?: string;
  defaultRun: Partial<RunStyle>;
  defaultPara: ParaProps;
  theme: DocxTheme;
}

export function readCellMargins(el: XmlElement | undefined): StyleDef['cellMargin'] {
  if (!el) return undefined;
  const side = (n: string, alt?: string) => {
    const c = element(el, n) ?? (alt ? element(el, alt) : undefined);
    const w = numAttr(c, 'w');
    return w !== undefined && (attr(c, 'type') ?? 'dxa') === 'dxa' ? w / 15 : undefined;
  };
  return defined({ top: side('top'), right: side('right', 'end'), bottom: side('bottom'), left: side('left', 'start') });
}

export function readStyleSheet(doc: XmlElement | undefined, theme: DocxTheme): StyleSheet {
  const styles = new Map<string, StyleDef>();
  let defaultParagraph: string | undefined;
  let defaultTable: string | undefined;
  for (const s of elements(doc, 'style')) {
    const id = attr(s, 'styleId');
    if (!id) continue;
    const type = (attr(s, 'type') ?? 'paragraph') as StyleDef['type'];
    const def: StyleDef = {
      id,
      type,
      name: attr(element(s, 'name'), 'val'),
      basedOn: attr(element(s, 'basedOn'), 'val'),
      pPr: readParaProps(element(s, 'pPr'), theme),
      rPr: readRunProps(element(s, 'rPr'), theme),
    };
    if (type === 'table') {
      const tblPr = element(s, 'tblPr');
      def.tblBorders = readBorders(element(tblPr, 'tblBorders'), theme);
      def.cellMargin = readCellMargins(element(tblPr, 'tblCellMar'));
      def.rowBandSize = numAttr(element(tblPr, 'tblStyleRowBandSize'), 'val');
      const whole: TableStyleParts = { pPr: def.pPr, rPr: def.rPr };
      const shd = element(element(s, 'tcPr'), 'shd');
      if (shd) whole.shading = colorFrom(shd, theme, 'fill', 'themeFill');
      def.conditional = { wholeTable: whole };
      for (const c of elements(s, 'tblStylePr')) {
        const t = attr(c, 'type');
        if (!t) continue;
        const tcPr = element(c, 'tcPr');
        const cshd = element(tcPr, 'shd');
        def.conditional[t] = {
          pPr: readParaProps(element(c, 'pPr'), theme),
          rPr: readRunProps(element(c, 'rPr'), theme),
          shading: cshd ? colorFrom(cshd, theme, 'fill', 'themeFill') : undefined,
          borders: element(tcPr, 'tcBorders') ? readBorders(element(tcPr, 'tcBorders'), theme) : undefined,
        };
      }
    }
    styles.set(id, def);
    if (boolAttr(s, 'default')) {
      if (type === 'paragraph') defaultParagraph = id;
      if (type === 'table') defaultTable = id;
    }
  }
  const defaults = element(doc, 'docDefaults');
  return {
    styles,
    defaultParagraph,
    defaultTable,
    defaultRun: readRunProps(element(element(defaults, 'rPrDefault'), 'rPr'), theme),
    defaultPara: readParaProps(element(element(defaults, 'pPrDefault'), 'pPr'), theme),
    theme,
  };
}

/** Walk a style's basedOn chain (base first), guarding against cycles. */
export function styleChain(sheet: StyleSheet, id: string | undefined): StyleDef[] {
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let cur = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const s = sheet.styles.get(cur);
    if (!s) break;
    chain.unshift(s);
    cur = s.basedOn;
  }
  return chain;
}

export function mergeParaProps(...levels: (ParaProps | undefined)[]): ParaProps {
  const out: ParaProps = {};
  let tabs: TabDecl[] | undefined;
  for (const l of levels) {
    if (!l) continue;
    const { tabs: levelTabs, ...rest } = l;
    Object.assign(out, rest);
    // Tab stops accumulate across levels; "clear" removes an inherited stop.
    if (levelTabs) {
      tabs = [...(tabs ?? [])];
      for (const t of levelTabs) {
        tabs = tabs.filter((x) => Math.abs(x.pos - t.pos) > 0.5);
        if (t.align !== 'clear') tabs.push(t);
      }
    }
  }
  if (tabs) out.tabs = tabs;
  return out;
}

export function mergeRunProps(...levels: (Partial<RunStyle> | undefined)[]): RunStyle {
  const out: RunStyle = {};
  for (const l of levels) if (l) Object.assign(out, l);
  if ((out.underline as string) === 'none') delete out.underline;
  return out;
}

/** Turn merged paragraph properties into the final, fully-specified style. */
export function finalizeParagraph(p: ParaProps): ParagraphStyle {
  return {
    align: p.align,
    indentLeft: p.indentLeft ?? 0,
    indentRight: p.indentRight ?? 0,
    firstLine: p.firstLine ?? 0,
    // "Auto" spacing is HTML-style 14pt.
    spaceBefore: p.beforeAuto ? 14 * (4 / 3) : (p.spaceBefore ?? 0),
    spaceAfter: p.afterAuto ? 14 * (4 / 3) : (p.spaceAfter ?? 0),
    line: p.line,
    shading: p.shading,
    borders: p.borders,
    rtl: p.rtl,
    tabs: p.tabs?.length ? (p.tabs.filter((t) => t.align !== 'clear') as TabStopDef[]).sort((a, b) => a.pos - b.pos) : undefined,
    // Off unless the style hierarchy turns it on (ECMA-376 §17.3.1.44); Word's Normal style usually does.
    widowControl: p.widowControl ?? false,
    keepLines: p.keepLines,
  };
}
