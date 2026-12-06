/**
 * Rich Text Format (.rtf) → our DocxDocument model, so the Word page layout renders it.
 *
 * Our own reader, written from the RTF 1.9.1 specification: text and paragraphs, character
 * formatting with the font and colour tables, paragraph alignment, indents, spacing, tabs and
 * borders, lists (Word 97+ `\ls` list tables and Word 6/95 `\pn` numbering), tables, PNG / JPEG /
 * EMF / WMF pictures, hyperlink and page fields, bookmarks, footnotes, headers and footers,
 * sections, Unicode (`\uN`) and code-page text (`\'hh`). Destinations it does not know that are
 * marked ignorable (`{\*\…}`) are skipped, as the specification asks.
 */
import { safeHref } from '../links';
import { formatNumber, mapSymbolChar } from '../docx/numbering';
import { metafileToSvgBytes } from '../metafile';
import type { Block, BorderLine, Borders, DocxDocument, DocxNote, DocxSection, HeaderFooterSet, Inline, LinkInline, NoteRef, PageSetup, Paragraph, ParagraphStyle, RunStyle, TabStopDef, Table, TableCell, TableRow } from '../docx/types';
import { lexRtf, type RtfGroup, type RtfNode } from './lex';

/** RTF measures in twips (1/20 pt); the model uses CSS px (1/96 in). */
const px = (twips: number) => twips / 15;

// ---------------------------------------------------------------------------------------------
// State

interface CharState {
  font?: number;
  /** Half-points. */
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: RunStyle['underline'];
  strike?: boolean;
  dstrike?: boolean;
  color?: number;
  highlight?: number;
  shade?: number;
  vert?: RunStyle['vertAlign'];
  caps?: boolean;
  scaps?: boolean;
  hidden?: boolean;
  /** Letter spacing, px. */
  spacing?: number;
  ulColor?: number;
}

interface PnDef {
  kind: 'blt' | 'body' | 'cont' | 'lvl';
  level: number;
  format: string;
  start: number;
  before: string;
  after: string;
}

interface ParaState {
  align?: ParagraphStyle['align'];
  li: number;
  ri: number;
  fi: number;
  sb: number;
  sa: number;
  sl: number;
  slmult: boolean;
  keepn?: boolean;
  keep?: boolean;
  pagebb?: boolean;
  widow: boolean;
  style?: number;
  outline?: number;
  intbl?: boolean;
  ls?: number;
  ilvl: number;
  pn?: PnDef;
  tabs?: TabStopDef[];
  shading?: number;
  borders?: Borders;
  rtl?: boolean;
}

/** Formatting in force inside a group. The objects are replaced, never changed, so copies are cheap. */
interface State {
  chr: CharState;
  para: ParaState;
  /** How many fallback characters follow each `\uN`. */
  uc: number;
}

const DEFAULT_PARA: ParaState = { li: 0, ri: 0, fi: 0, sb: 0, sa: 0, sl: 0, slmult: false, widow: false, ilvl: 0 };

interface CellDef {
  right: number;
  borders: Borders;
  shading?: number;
  vAlign: TableCell['vAlign'];
  vmerge?: 'start' | 'cont';
  hmerge?: 'start' | 'cont';
}

interface RowDef {
  left: number;
  gaph: number;
  align?: Table['align'];
  height?: TableRow['height'];
  header: boolean;
  cells: CellDef[];
  borders: Borders & { h?: BorderLine; v?: BorderLine };
  pad: { top?: number; right?: number; bottom?: number; left?: number };
}

const newCellDef = (): CellDef => ({ right: 0, borders: {}, vAlign: 'top' });
const newRowDef = (): RowDef => ({ left: 0, gaph: 0, header: false, cells: [], borders: {}, pad: {} });

interface OpenTable {
  rows: Array<{ def: RowDef; cells: Block[][] }>;
  cells: Block[][];
  cur: Block[];
}

/** A run of blocks being written: the body, a header or footer, a footnote. */
class Story {
  blocks: Block[] = [];
  inlines: Inline[] = [];
  anchors: string[] = [];
  /** Marker text written by the file (`\listtext`, `\pntext`). */
  marker?: { text: string; style: RunStyle };
  link?: { href: string; inline?: LinkInline; para: number };
  paraNo = 0;
  /** While reading a list marker: where its text goes. */
  capture?: Inline[];
  table?: OpenTable;
  constructor(readonly kind: 'body' | 'header' | 'note') {}
}

interface Font {
  name: string;
  /** TextDecoder label, or 'symbol' for Symbol / Wingdings fonts. */
  cp: string;
}

interface ListLevel {
  format: string;
  start: number;
  /** Marker template: chars \x00–\x08 stand for the number of that level. */
  text: string;
  follow: 'tab' | 'space' | 'nothing';
}

type Slot = keyof HeaderFooterSet;

interface SectionState {
  page: PageSetup;
  headers: HeaderFooterSet;
  footers: HeaderFooterSet;
  titlePage: boolean;
  startsNewPage: boolean;
}

// ---------------------------------------------------------------------------------------------
// Tables of names

/** A lookup by control-word name that only answers for its own keys (not `constructor` etc.). */
const table = <T>(entries: Record<string, T>) => new Map(Object.entries(entries));

const CHARSET_CP: Record<number, string> = {
  0: 'windows-1252', 2: 'symbol', 77: 'macintosh', 128: 'shift_jis', 129: 'euc-kr', 130: 'euc-kr', 134: 'gbk', 136: 'big5',
  161: 'windows-1253', 162: 'windows-1254', 163: 'windows-1258', 177: 'windows-1255', 178: 'windows-1256', 186: 'windows-1257',
  204: 'windows-1251', 222: 'windows-874', 238: 'windows-1250',
};

function codepageLabel(cp: number): string {
  if (cp >= 1250 && cp <= 1258) return `windows-${cp}`;
  const named: Record<number, string> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 866: 'ibm866', 10000: 'macintosh', 65001: 'utf-8', 20127: 'windows-1252' };
  return named[cp] ?? 'windows-1252';
}

/** `\levelnfc` / `\pn…` number formats → formatNumber names. */
const NFC: Record<number, string> = { 0: 'decimal', 1: 'upperRoman', 2: 'lowerRoman', 3: 'upperLetter', 4: 'lowerLetter', 5: 'ordinal', 22: 'decimalZero', 23: 'bullet', 255: 'none' };

const UNDERLINES = table<RunStyle['underline']>({
  ul: 'single', ulw: 'single', uld: 'dotted', uldash: 'dashed', uldashd: 'dashed', uldashdd: 'dashed', ulldash: 'dashed', ulthdash: 'dashed', ulthdashd: 'dashed', ulthdashdd: 'dashed', ulthldash: 'dashed',
  uldb: 'double', ulth: 'thick', ulthd: 'thick', ulwave: 'wavy', ulhwave: 'wavy', ululdbwave: 'wavy',
});

const SPECIAL_CHARS = table<string>({
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', emdash: '—', endash: '–',
  emspace: ' ', enspace: ' ', qmspace: ' ', '~': ' ', _: '‑', zwj: '‍', zwnj: '‌',
  ltrmark: '‎', rtlmark: '‏', zwbo: '​', zwnbo: '﻿',
});

const BORDER_STYLES = table<BorderLine['style']>({
  brdrs: 'solid', brdrth: 'solid', brdrsh: 'solid', brdrhair: 'solid', brdroutset: 'solid', brdrinset: 'solid', brdremboss: 'solid', brdrengrave: 'solid',
  brdrdb: 'double', brdrtriple: 'double', brdrthtnsg: 'double', brdrtnthsg: 'double', brdrtnthtnsg: 'double', brdrthtnmg: 'double', brdrtnthmg: 'double', brdrthtnlg: 'double', brdrtnthlg: 'double',
  brdrdot: 'dotted', brdrdash: 'dashed', brdrdashsm: 'dashed', brdrdashd: 'dashed', brdrdashdd: 'dashed', brdrdashdotstr: 'dashed', brdrwavy: 'solid', brdrwavydb: 'double',
  brdrnone: 'none', brdrnil: 'none', brdrtbl: 'none',
});

/** Destinations whose content is read as ordinary text, starred or not. */
const TRANSPARENT = new Set(['shppict', 'ud', 'fldrslt', 'shprslt', 'result']);

/** Groups whose content is never document text. */
const SKIPPED = new Set([
  'info', 'xmlnstbl', 'revtbl', 'filetbl', 'pgdsctbl', 'rsidtbl', 'generator', 'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  'xe', 'tc', 'tcn', 'txe', 'rxe', 'nonshppict', 'do', 'listpicture', 'pnseclvl', 'ftnsep', 'ftnsepc', 'ftncn', 'aftnsep', 'aftnsepc', 'aftncn',
  'template', 'docvar', 'fldtype', 'objdata', 'objclass', 'objname', 'bkmkend', 'nesttableprops', 'annotation', 'atnid', 'atnauthor', 'atrfstart', 'atrfend',
  'atndate', 'atnref', 'mmathPr', 'stylesheet', 'falt', 'panose', 'fname', 'listname', 'expandedcolortbl', 'shpinst', 'sp', 'userprops', 'background',
]);

// ---------------------------------------------------------------------------------------------
// Reader

const DEFAULT_PAGE_TWIPS = { width: 12240, height: 15840, marginLeft: 1800, marginRight: 1800, marginTop: 1440, marginBottom: 1440, headerDistance: 720, footerDistance: 720 };

function pageFromTwips(t: typeof DEFAULT_PAGE_TWIPS & { columns?: number; columnGap?: number; separator?: boolean }): PageSetup {
  return {
    width: px(t.width), height: px(t.height),
    marginTop: px(t.marginTop), marginRight: px(t.marginRight), marginBottom: px(t.marginBottom), marginLeft: px(t.marginLeft),
    headerDistance: px(t.headerDistance), footerDistance: px(t.footerDistance),
    columns: Math.max(1, t.columns ?? 1), columnGap: px(t.columnGap ?? 720), columnSeparator: !!t.separator,
  };
}

class RtfReader {
  readonly fonts = new Map<number, Font>();
  readonly colors: Array<string | undefined> = [];
  /** Paragraph styles by number: name and heading level. */
  readonly styles = new Map<number, { name: string; heading?: number }>();
  readonly lists = new Map<number, ListLevel[]>();
  readonly overrides = new Map<number, number>();
  readonly listCounters = new Map<number, Array<number | undefined>>();
  pnCounters: Array<number | undefined> = [];
  pnLast?: PnDef['kind'];
  readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();
  readonly notes: DocxNote[] = [];
  readonly noteCount = { footnote: 0, endnote: 0 };
  pendingNoteRef?: NoteRef;
  currentNoteLabel?: string;
  readonly unsupported = new Set<string>();
  readonly sections: DocxSection[] = [];

  defaultFont?: number;
  /** Document code page (`\ansicpg`). */
  cp = 'windows-1252';
  defaultTab = 720;

  /** Document page defaults (twips), set by `\paperw` etc. */
  docPage = { ...DEFAULT_PAGE_TWIPS, columns: 1, columnGap: 720, separator: false };
  sectPage = { ...this.docPage };
  section: Omit<SectionState, 'page'> = { headers: {}, footers: {}, titlePage: false, startsNewPage: true };

  story = new Story('body');
  row = newRowDef();
  cellDef = newCellDef();
  /** What `\brdr…` words apply to. */
  borderTarget?: { kind: 'para' | 'cell' | 'row'; side: keyof Borders | 'h' | 'v' | 'box' };
  pendingTab: { align: TabStopDef['align']; leader?: TabStopDef['leader'] } = { align: 'left' };

  /** Code-page bytes not yet decoded, with the state they were written in. */
  private pending: number[] = [];
  private pendingState?: State;
  private readonly styleCache = new WeakMap<CharState, RunStyle>();
  private readonly decoders = new Map<string, TextDecoder | null>();
  private imageNo = 0;

  read(root: RtfGroup): DocxDocument {
    const st: State = { chr: { size: 24 }, para: DEFAULT_PARA, uc: 1 };
    this.walkItems(root.items, st);
    this.flush();
    this.finishStory(this.story, st);
    this.endSection(true);
    return {
      sections: this.sections,
      notes: this.notes,
      comments: [],
      media: this.media,
      defaultTabStop: px(this.defaultTab) || 48,
      unsupported: [...this.unsupported],
    };
  }

  // ----- text -----

  private decoder(label: string): TextDecoder | null {
    let d = this.decoders.get(label);
    if (d === undefined) {
      try {
        d = new TextDecoder(label);
      } catch {
        d = null;
      }
      this.decoders.set(label, d);
    }
    return d;
  }

  private fontCp(st: State): string {
    const f = this.fonts.get(st.chr.font ?? this.defaultFont ?? -1);
    return f?.cp ?? this.cp;
  }

  private decodeBytes(bytes: number[], cp: string): string {
    if (cp === 'symbol') return mapSymbolChar(bytes.map((b) => String.fromCharCode(b < 0x20 ? b : 0xf000 + b)).join(''));
    const d = this.decoder(cp) ?? this.decoder('windows-1252');
    return d ? d.decode(new Uint8Array(bytes)) : String.fromCharCode(...bytes);
  }

  /** Queue code-page bytes (they may be halves of double-byte characters). */
  private addBytes(st: State, bytes: Iterable<number>) {
    if (this.pendingState && this.pendingState.chr !== st.chr) this.flush();
    this.pendingState = st;
    for (const b of bytes) this.pending.push(b);
  }

  private flush() {
    const st = this.pendingState;
    if (!st || !this.pending.length) {
      this.pendingState = undefined;
      return;
    }
    const text = this.decodeBytes(this.pending, this.fontCp(st));
    this.pending = [];
    this.pendingState = undefined;
    this.emitText(st, text);
  }

  runStyle(c: CharState): RunStyle {
    let s = this.styleCache.get(c);
    if (s) return s;
    s = { size: c.size / 2 };
    const font = this.fonts.get(c.font ?? this.defaultFont ?? -1);
    if (font?.name) s.fontFamily = font.name;
    if (c.bold) s.bold = true;
    if (c.italic) s.italic = true;
    if (c.underline) s.underline = c.underline;
    if (c.underline && c.ulColor) s.underlineColor = this.colors[c.ulColor];
    if (c.strike) s.strike = true;
    if (c.dstrike) s.doubleStrike = true;
    if (c.color) s.color = this.colors[c.color];
    if (c.highlight) s.highlight = this.colors[c.highlight];
    if (c.shade) s.shading = this.colors[c.shade];
    if (c.vert) s.vertAlign = c.vert;
    if (c.caps) s.caps = true;
    if (c.scaps) s.smallCaps = true;
    if (c.hidden) s.hidden = true;
    if (c.spacing) s.spacing = c.spacing;
    for (const k of Object.keys(s) as Array<keyof RunStyle>) if (s[k] === undefined) delete s[k];
    this.styleCache.set(c, s);
    return s;
  }

  /** Where inlines go: the marker being read, the open link, or the paragraph. */
  private target(): Inline[] {
    const story = this.story;
    if (story.capture) return story.capture;
    const link = story.link;
    if (!link) return story.inlines;
    if (!link.inline || link.para !== story.paraNo) {
      link.inline = { type: 'link', href: link.href, children: [] };
      link.para = story.paraNo;
      story.inlines.push(link.inline);
    }
    return link.inline.children;
  }

  private emitText(st: State, text: string) {
    if (!text) return;
    const style = this.runStyle(st.chr);
    const target = this.target();
    const last = target[target.length - 1];
    if (last?.type === 'text' && last.style === style) last.text += text;
    else target.push({ type: 'text', text, style });
  }

  private emit(inline: Inline) {
    this.target().push(inline);
  }

  // ----- walking -----

  private walkGroup(g: RtfGroup, parent: State) {
    this.flush();
    let first = g.items[0];
    const star = first?.k === 'w' && first.name === '*';
    if (star) first = g.items[1];
    const name = first?.k === 'w' ? first.name : undefined;
    if (name && this.destination(name, g, parent)) return;
    if (star && !TRANSPARENT.has(name!)) return; // an ignorable destination we don't know
    this.walkItems(g.items, { ...parent });
    this.flush();
  }

  /** Read a destination group. False when `name` is not a destination (the group is ordinary text). */
  private destination(name: string, g: RtfGroup, parent: State): boolean {
    switch (name) {
      case 'fonttbl':
        this.readFonts(g);
        return true;
      case 'colortbl':
        this.readColors(g);
        return true;
      case 'stylesheet':
        this.readStyles(g);
        return true;
      case 'listtable':
        this.readLists(g);
        return true;
      case 'listoverridetable':
        this.readOverrides(g);
        return true;
      case 'pict':
        this.picture(g);
        return true;
      case 'field':
        this.field(g, parent);
        return true;
      case 'header':
      case 'headerr':
        this.headerFooter(g, parent, 'headers', 'default');
        return true;
      case 'headerl':
        this.headerFooter(g, parent, 'headers', 'even');
        return true;
      case 'headerf':
        this.headerFooter(g, parent, 'headers', 'first');
        return true;
      case 'footer':
      case 'footerr':
        this.headerFooter(g, parent, 'footers', 'default');
        return true;
      case 'footerl':
        this.headerFooter(g, parent, 'footers', 'even');
        return true;
      case 'footerf':
        this.headerFooter(g, parent, 'footers', 'first');
        return true;
      case 'footnote':
        this.footnote(g, parent);
        return true;
      case 'listtext':
      case 'pntext':
        this.markerText(g, parent);
        return true;
      case 'pn':
        parent.para = { ...parent.para, pn: this.readPn(g) };
        return true;
      case 'bkmkstart': {
        const nameText = this.plainText(g.items).trim();
        if (nameText) this.story.anchors.push(nameText);
        return true;
      }
      case 'shp':
      case 'object':
      case 'upr': {
        // Shapes and objects: draw the stored result (a picture). `\upr`: prefer its Unicode half.
        const want = name === 'shp' ? 'shprslt' : name === 'object' ? 'result' : 'ud';
        const part = g.items.find((x): x is RtfGroup => x.k === 'g' && groupName(x) === want) ?? (name === 'upr' ? g.items.find((x): x is RtfGroup => x.k === 'g') : undefined);
        if (part) this.walkItems(part.items, { ...parent });
        else if (name === 'shp') this.unsupported.add('drawing shapes');
        return true;
      }
      case 'fldinst':
        return true;
      default:
        return SKIPPED.has(name);
    }
  }

  private walkItems(items: RtfNode[], st: State) {
    let skip = 0;
    for (const item of items) {
      switch (item.k) {
        case 't': {
          let s = item.s;
          if (skip) {
            const n = Math.min(skip, s.length);
            skip -= n;
            s = s.slice(n);
          }
          if (!s) break;
          const bytes = new Array<number>(s.length);
          for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
          this.addBytes(st, bytes);
          break;
        }
        case 'x':
          if (skip) skip--;
          else this.addBytes(st, [item.b]);
          break;
        case 'b':
          skip = 0;
          break;
        case 'g':
          skip = 0;
          this.walkGroup(item, st);
          break;
        case 'w':
          if (item.name === 'u') {
            this.flush();
            const v = item.param ?? 0;
            this.emitText(st, String.fromCharCode(v < 0 ? v + 0x10000 : v));
            skip = st.uc;
          } else if (skip) skip--;
          else {
            this.flush();
            this.word(item.name, item.param, st);
          }
          break;
      }
    }
    this.flush();
  }

  // ----- control words -----

  private setChr(st: State, patch: Partial<CharState>) {
    st.chr = { ...st.chr, ...patch };
  }

  private setPara(st: State, patch: Partial<ParaState>) {
    st.para = { ...st.para, ...patch };
  }

  private word(name: string, param: number | undefined, st: State) {
    const on = param !== 0;
    const v = param ?? 0;
    const special = SPECIAL_CHARS.get(name);
    if (special !== undefined) return this.emitText(st, special);
    const ul = UNDERLINES.get(name);
    if (ul) return this.setChr(st, { underline: on ? ul : undefined });
    const bs = BORDER_STYLES.get(name);
    if (bs) return this.border(st, { style: bs, ...(name === 'brdrth' ? { width: 2 } : {}) });
    switch (name) {
      // characters
      case 'plain':
        return void (st.chr = { size: 24 });
      case 'b':
        return this.setChr(st, { bold: on });
      case 'i':
        return this.setChr(st, { italic: on });
      case 'strike':
        return this.setChr(st, { strike: on });
      case 'striked':
        return this.setChr(st, { dstrike: on });
      case 'caps':
        return this.setChr(st, { caps: on });
      case 'scaps':
        return this.setChr(st, { scaps: on });
      case 'v':
        return this.setChr(st, { hidden: on });
      case 'ulnone':
        return this.setChr(st, { underline: undefined });
      case 'ulc':
        return this.setChr(st, { ulColor: v });
      case 'f':
        return this.setChr(st, { font: v });
      case 'fs':
        return this.setChr(st, { size: v > 0 ? v : 24 });
      case 'cf':
        return this.setChr(st, { color: v });
      case 'highlight':
        return this.setChr(st, { highlight: v });
      case 'cb':
      case 'chcbpat':
        return this.setChr(st, { shade: v });
      case 'super':
        return this.setChr(st, { vert: 'superscript' });
      case 'sub':
        return this.setChr(st, { vert: 'subscript' });
      case 'nosupersub':
        return this.setChr(st, { vert: undefined });
      case 'up':
        return this.setChr(st, { vert: v > 0 ? 'superscript' : undefined });
      case 'dn':
        return this.setChr(st, { vert: v > 0 ? 'subscript' : undefined });
      case 'expndtw':
        return this.setChr(st, { spacing: px(v) || undefined });
      case 'expnd':
        return this.setChr(st, { spacing: (v / 4) * (4 / 3) || undefined });
      case 'uc':
        return void (st.uc = Math.max(0, v));

      // paragraphs
      case 'pard':
        this.borderTarget = undefined;
        return void (st.para = DEFAULT_PARA);
      case 'ql':
        return this.setPara(st, { align: 'left' });
      case 'qc':
        return this.setPara(st, { align: 'center' });
      case 'qr':
        return this.setPara(st, { align: 'right' });
      case 'qj':
      case 'qd':
        return this.setPara(st, { align: 'justify' });
      case 'li':
      case 'lin':
        return this.setPara(st, { li: v });
      case 'ri':
      case 'rin':
        return this.setPara(st, { ri: v });
      case 'fi':
        return this.setPara(st, { fi: v });
      case 'sb':
        return this.setPara(st, { sb: v });
      case 'sa':
        return this.setPara(st, { sa: v });
      case 'sl':
        return this.setPara(st, { sl: v });
      case 'slmult':
        return this.setPara(st, { slmult: v === 1 });
      case 'keepn':
        return this.setPara(st, { keepn: on });
      case 'keep':
        return this.setPara(st, { keep: on });
      case 'pagebb':
        return this.setPara(st, { pagebb: on });
      case 'widctlpar':
        return this.setPara(st, { widow: true });
      case 'nowidctlpar':
        return this.setPara(st, { widow: false });
      case 's':
        return this.setPara(st, { style: v });
      case 'outlinelevel':
        return this.setPara(st, { outline: v });
      case 'intbl':
        return this.setPara(st, { intbl: true });
      case 'itap':
        if (v > 1) this.unsupported.add('nested tables');
        return this.setPara(st, { intbl: v > 0 });
      case 'ls':
        return this.setPara(st, { ls: v });
      case 'ilvl':
        return this.setPara(st, { ilvl: v });
      case 'cbpat':
        return this.setPara(st, { shading: v });
      case 'rtlpar':
        return this.setPara(st, { rtl: true });
      case 'ltrpar':
        return this.setPara(st, { rtl: undefined });
      case 'tqr':
        return void (this.pendingTab.align = 'right');
      case 'tqc':
        return void (this.pendingTab.align = 'center');
      case 'tqdec':
        return void (this.pendingTab.align = 'decimal');
      case 'tldot':
        return void (this.pendingTab.leader = 'dot');
      case 'tlhyph':
        return void (this.pendingTab.leader = 'hyphen');
      case 'tlul':
        return void (this.pendingTab.leader = 'underscore');
      case 'tlmdot':
        return void (this.pendingTab.leader = 'middleDot');
      case 'tlth':
        return void (this.pendingTab.leader = 'heavy');
      case 'tx':
      case 'tb': {
        const tab: TabStopDef = { pos: px(v), align: name === 'tb' ? 'bar' : this.pendingTab.align, ...(this.pendingTab.leader ? { leader: this.pendingTab.leader } : {}) };
        this.pendingTab = { align: 'left' };
        return this.setPara(st, { tabs: [...(st.para.tabs ?? []), tab].sort((a, b) => a.pos - b.pos) });
      }
      case 'brdrt':
      case 'brdrb':
      case 'brdrl':
      case 'brdrr':
        return void (this.borderTarget = { kind: 'para', side: ({ brdrt: 'top', brdrb: 'bottom', brdrl: 'left', brdrr: 'right' } as const)[name] });
      case 'box':
        return void (this.borderTarget = { kind: 'para', side: 'box' });
      case 'brdrw':
        return this.border(st, { width: Math.max(px(v), 0.5) });
      case 'brdrcf':
        return this.border(st, { color: this.colors[v] ?? '#000000' });

      // breaks and specials
      case 'par':
        return this.endParagraph(st);
      case 'line':
        return this.emit({ type: 'break' });
      case 'tab':
        if (this.story.capture) return;
        return this.emit({ type: 'tab', style: this.runStyle(st.chr) });
      case 'page':
      case 'column':
        if (st.para.intbl) return;
        if (this.story.inlines.length) this.endParagraph(st);
        this.closeTable(this.story);
        return void this.story.blocks.push(name === 'page' ? { type: 'pageBreak' } : { type: 'pageBreak', column: true });
      case 'sect':
        if (this.story.kind !== 'body') return;
        this.finishStory(this.story, st);
        return this.endSection(false);
      case 'sectd':
        this.sectPage = { ...this.docPage };
        this.section = { ...this.section, titlePage: false, startsNewPage: true };
        return;
      case 'chftn':
        return this.noteMark(st);
      case 'chpgn':
        return this.emit({ type: 'field', field: 'page', style: this.runStyle(st.chr) });
      case 'nestcell':
        return this.emit({ type: 'tab', style: this.runStyle(st.chr) });
      case 'nestrow':
        return this.endParagraph(st);
      case 'cell':
        return this.endCell(st);
      case 'row':
        return this.endRow();

      // tables
      case 'trowd':
        this.row = newRowDef();
        this.cellDef = newCellDef();
        return;
      case 'trgaph':
        return void (this.row.gaph = v);
      case 'trleft':
        return void (this.row.left = v);
      case 'trql':
        return void (this.row.align = 'left');
      case 'trqc':
        return void (this.row.align = 'center');
      case 'trqr':
        return void (this.row.align = 'right');
      case 'trrh':
        return void (this.row.height = v ? { px: px(Math.abs(v)), rule: v < 0 ? 'exact' : 'atLeast' } : undefined);
      case 'trhdr':
        return void (this.row.header = true);
      case 'trpaddl':
        return void (this.row.pad.left = v);
      case 'trpaddr':
        return void (this.row.pad.right = v);
      case 'trpaddt':
        return void (this.row.pad.top = v);
      case 'trpaddb':
        return void (this.row.pad.bottom = v);
      case 'trbrdrt':
      case 'trbrdrb':
      case 'trbrdrl':
      case 'trbrdrr':
      case 'trbrdrh':
      case 'trbrdrv':
        return void (this.borderTarget = { kind: 'row', side: ({ trbrdrt: 'top', trbrdrb: 'bottom', trbrdrl: 'left', trbrdrr: 'right', trbrdrh: 'h', trbrdrv: 'v' } as const)[name] });
      case 'clbrdrt':
      case 'clbrdrb':
      case 'clbrdrl':
      case 'clbrdrr':
        return void (this.borderTarget = { kind: 'cell', side: ({ clbrdrt: 'top', clbrdrb: 'bottom', clbrdrl: 'left', clbrdrr: 'right' } as const)[name] });
      case 'clcbpat':
        return void (this.cellDef.shading = v);
      case 'clvertalt':
        return void (this.cellDef.vAlign = 'top');
      case 'clvertalc':
        return void (this.cellDef.vAlign = 'middle');
      case 'clvertalb':
        return void (this.cellDef.vAlign = 'bottom');
      case 'clvmgf':
        return void (this.cellDef.vmerge = 'start');
      case 'clvmrg':
        return void (this.cellDef.vmerge = 'cont');
      case 'clmgf':
        return void (this.cellDef.hmerge = 'start');
      case 'clmrg':
        return void (this.cellDef.hmerge = 'cont');
      case 'cellx':
        this.row.cells.push({ ...this.cellDef, right: v });
        this.cellDef = newCellDef();
        this.borderTarget = undefined;
        return;

      // document and section
      case 'ansicpg':
        return void (this.cp = codepageLabel(v));
      case 'mac':
        return void (this.cp = 'macintosh');
      case 'deff':
        return void (this.defaultFont = v);
      case 'deftab':
        return void (this.defaultTab = v);
      case 'paperw':
      case 'paperh':
      case 'margl':
      case 'margr':
      case 'margt':
      case 'margb': {
        const key = ({ paperw: 'width', paperh: 'height', margl: 'marginLeft', margr: 'marginRight', margt: 'marginTop', margb: 'marginBottom' } as const)[name];
        this.docPage[key] = v;
        this.sectPage[key] = v;
        return;
      }
      case 'pgwsxn':
      case 'pghsxn':
      case 'marglsxn':
      case 'margrsxn':
      case 'margtsxn':
      case 'margbsxn':
      case 'headery':
      case 'footery': {
        const key = ({ pgwsxn: 'width', pghsxn: 'height', marglsxn: 'marginLeft', margrsxn: 'marginRight', margtsxn: 'marginTop', margbsxn: 'marginBottom', headery: 'headerDistance', footery: 'footerDistance' } as const)[name];
        return void (this.sectPage[key] = v);
      }
      case 'cols':
        return void (this.sectPage.columns = Math.max(1, v));
      case 'colsx':
        return void (this.sectPage.columnGap = v);
      case 'linebetcol':
        return void (this.sectPage.separator = true);
      case 'titlepg':
        return void (this.section.titlePage = true);
      case 'sbknone':
        return void (this.section.startsNewPage = false);
      case 'sbkpage':
      case 'sbkodd':
      case 'sbkeven':
      case 'sbkcol':
        return void (this.section.startsNewPage = true);
      default:
    }
  }

  /** Apply a `\brdr…` word to the border it belongs to. */
  private border(st: State, patch: Partial<BorderLine>) {
    const t = this.borderTarget;
    if (!t) return;
    const base: BorderLine = { style: 'solid', width: 1, color: '#000000' };
    const update = (b: Record<string, BorderLine | undefined>, side: string) => ({ ...b, [side]: { ...base, ...b[side], ...patch } });
    if (t.kind === 'para') {
      let b: Record<string, BorderLine | undefined> = { ...st.para.borders };
      for (const side of t.side === 'box' ? ['top', 'right', 'bottom', 'left'] : [t.side]) b = update(b, side);
      this.setPara(st, { borders: b });
    } else if (t.kind === 'cell') this.cellDef.borders = update(this.cellDef.borders as Record<string, BorderLine>, t.side);
    else this.row.borders = update(this.row.borders as Record<string, BorderLine>, t.side);
  }

  // ----- paragraphs -----

  private endParagraph(st: State) {
    const story = this.story;
    if (story.capture) return;
    const p = this.paragraph(st);
    if (st.para.intbl) {
      const t = (story.table ??= { rows: [], cells: [], cur: [] });
      t.cur.push(p);
    } else {
      this.closeTable(story);
      story.blocks.push(p);
    }
  }

  private paragraph(st: State): Paragraph {
    const story = this.story;
    const para = st.para;
    const markStyle = this.runStyle(st.chr);
    const line = para.sl === 0 || para.sl === 1000 ? undefined : para.slmult ? { rule: 'auto' as const, multiple: para.sl / 240 } : { rule: para.sl < 0 ? ('exact' as const) : ('atLeast' as const), px: px(Math.abs(para.sl)) };
    const style: ParagraphStyle = {
      indentLeft: px(para.li),
      indentRight: px(para.ri),
      firstLine: px(para.fi),
      spaceBefore: px(para.sb),
      spaceAfter: px(para.sa),
      widowControl: para.widow,
    };
    if (para.align) style.align = para.align;
    if (line) style.line = line;
    if (para.shading) style.shading = this.colors[para.shading];
    if (para.borders) style.borders = para.borders;
    if (para.rtl) style.rtl = true;
    if (para.tabs) style.tabs = para.tabs;
    if (para.keep) style.keepLines = true;
    const p: Paragraph = { type: 'paragraph', style, markStyle, inlines: story.inlines };
    const marker = this.marker(st, markStyle);
    if (marker) p.marker = marker;
    const heading = para.outline !== undefined && para.outline < 9 ? para.outline + 1 : para.style !== undefined ? this.styles.get(para.style)?.heading : undefined;
    if (heading) p.headingLevel = heading;
    if (para.style !== undefined) p.styleId = String(para.style);
    if (para.keepn) p.keepNext = true;
    if (para.pagebb) p.pageBreakBefore = true;
    if (story.anchors.length) p.anchors = story.anchors;
    story.inlines = [];
    story.anchors = [];
    story.marker = undefined;
    story.paraNo++;
    return p;
  }

  /** The paragraph's list marker: as written by the file, else worked out from its list. */
  private marker(st: State, markStyle: RunStyle): Paragraph['marker'] {
    const story = this.story;
    const para = st.para;
    const plain: RunStyle = { ...markStyle };
    delete plain.underline;
    delete plain.strike;
    delete plain.highlight;
    delete plain.shading;
    let computed: Paragraph['marker'];
    if (para.ls !== undefined) computed = this.listMarker(para.ls, para.ilvl, plain);
    if (para.pn) computed = this.pnMarker(para.pn, plain);
    else this.pnLast = undefined;
    if (story.marker) return { text: story.marker.text, style: story.marker.style, suffix: computed?.suffix ?? 'tab' };
    return computed;
  }

  private listMarker(ls: number, ilvl: number, style: RunStyle): Paragraph['marker'] {
    const id = this.overrides.get(ls) ?? ls;
    const levels = this.lists.get(id);
    if (!levels?.length) return undefined;
    const lvl = Math.max(0, Math.min(ilvl, levels.length - 1));
    const level = levels[lvl]!;
    let counters = this.listCounters.get(id);
    if (!counters) this.listCounters.set(id, (counters = []));
    for (let k = lvl + 1; k < counters.length; k++) counters[k] = undefined;
    counters[lvl] = counters[lvl] === undefined ? level.start : counters[lvl]! + 1;
    if (level.format === 'none') return undefined;
    let text = '';
    for (const ch of level.text) {
      const k = ch.charCodeAt(0);
      if (k > 8) {
        text += ch;
        continue;
      }
      // A placeholder: the number of level k.
      const l = levels[k];
      text += formatNumber(counters[k] ?? l?.start ?? 1, !l || l.format === 'bullet' ? 'decimal' : l.format);
    }
    if (!text) return undefined;
    return { text, style, suffix: level.follow };
  }

  private pnMarker(pn: PnDef, style: RunStyle): Paragraph['marker'] {
    if (pn.kind === 'cont') return undefined;
    if (pn.kind === 'blt') {
      this.pnLast = 'blt';
      return { text: pn.before || '•', style, suffix: 'tab' };
    }
    const level = pn.kind === 'body' ? 0 : Math.max(0, pn.level - 1);
    const continuing = this.pnLast === pn.kind;
    this.pnLast = pn.kind;
    if (!continuing) this.pnCounters = [];
    for (let k = level + 1; k < this.pnCounters.length; k++) this.pnCounters[k] = undefined;
    const n = this.pnCounters[level] === undefined ? pn.start : this.pnCounters[level]! + 1;
    this.pnCounters[level] = n;
    return { text: pn.before + formatNumber(n, pn.format) + pn.after, style, suffix: 'tab' };
  }

  /** `\listtext` / `\pntext`: the marker as the writing application drew it. */
  private markerText(g: RtfGroup, parent: State) {
    const story = this.story;
    const saved = story.capture;
    const capture: Inline[] = [];
    story.capture = capture;
    this.walkItems(g.items, { ...parent });
    story.capture = saved;
    const texts = capture.filter((i) => i.type === 'text');
    const text = texts.map((t) => t.text).join('').trim();
    if (text) story.marker = { text, style: texts[0]!.style };
  }

  // ----- tables -----

  private endCell(st: State) {
    const story = this.story;
    const t = (story.table ??= { rows: [], cells: [], cur: [] });
    // The cell's last paragraph ends at \cell, not \par.
    t.cur.push(this.paragraph(st));
    t.cells.push(t.cur);
    t.cur = [];
  }

  private endRow() {
    const t = this.story.table;
    if (!t) return;
    t.rows.push({ def: this.row, cells: t.cells });
    t.cells = [];
    // Row properties carry over until the next \trowd; copy so later edits don't reach this row.
    this.row = { ...this.row, cells: this.row.cells.map((c) => ({ ...c })), borders: { ...this.row.borders }, pad: { ...this.row.pad } };
  }

  private closeTable(story: Story) {
    const t = story.table;
    if (!t) return;
    story.table = undefined;
    if (t.cur.length) t.cells.push(t.cur);
    if (t.cells.length) t.rows.push({ def: this.row, cells: t.cells });
    if (t.rows.length) story.blocks.push(this.buildTable(t.rows));
  }

  private buildTable(rows: OpenTable['rows']): Table {
    // Cell edges of every row make the grid.
    const defsOf = (r: OpenTable['rows'][number]) => {
      const defs = [...r.def.cells];
      let right = defs[defs.length - 1]?.right ?? r.def.left;
      while (defs.length < r.cells.length) defs.push({ ...newCellDef(), right: (right += 1440) });
      return defs;
    };
    const edgeSet = new Set<number>();
    for (const r of rows) {
      edgeSet.add(r.def.left);
      for (const c of defsOf(r)) edgeSet.add(c.right);
    }
    const edges = [...edgeSet].sort((a, b) => a - b);
    const index = new Map(edges.map((e, i) => [e, i]));
    const columns = edges.slice(1).map((e, i) => px(e - edges[i]!));
    const owners: Array<Array<TableCell | undefined>> = [];
    const out: TableRow[] = rows.map((r, ri) => {
      const defs = defsOf(r);
      const row: TableRow = { header: r.def.header, cells: [], ...(r.def.height ? { height: r.def.height } : {}) };
      owners[ri] = [];
      const pad = r.def.pad;
      const padding = { top: px(pad.top ?? 0), right: px(pad.right ?? r.def.gaph), bottom: px(pad.bottom ?? 0), left: px(pad.left ?? r.def.gaph) };
      let left = r.def.left;
      r.cells.forEach((blocks, ci) => {
        const def = defs[ci]!;
        const start = index.get(left) ?? 0;
        const end = index.get(def.right) ?? start + 1;
        const span = Math.max(1, end - start);
        left = Math.max(left, def.right);
        const prev = row.cells[row.cells.length - 1];
        if (def.hmerge === 'cont' && prev) {
          prev.colSpan += span;
          for (let k = start; k < start + span; k++) owners[ri]![k] = prev;
          return;
        }
        const above = owners[ri - 1]?.[start];
        if (def.vmerge === 'cont' && above) {
          above.rowSpan++;
          for (let k = start; k < start + span; k++) owners[ri]![k] = above;
          return;
        }
        const rb = r.def.borders;
        const isLast = end >= edges.length - 1;
        const borders: Borders = {
          top: def.borders.top ?? (ri === 0 ? rb.top : rb.h ?? rb.top),
          bottom: def.borders.bottom ?? (ri === rows.length - 1 ? rb.bottom : rb.h ?? rb.bottom),
          left: def.borders.left ?? (start === 0 ? rb.left : rb.v ?? rb.left),
          right: def.borders.right ?? (isLast ? rb.right : rb.v ?? rb.right),
        };
        const cell: TableCell = { colSpan: span, rowSpan: 1, blocks, borders, vAlign: def.vAlign, padding };
        if (def.shading) cell.shading = this.colors[def.shading];
        row.cells.push(cell);
        for (let k = start; k < start + span; k++) owners[ri]![k] = cell;
      });
      return row;
    });
    const first = rows[0]!.def;
    return { type: 'table', columns: columns.length ? columns : [624], indent: px(first.left), rows: out, ...(first.align && first.align !== 'left' ? { align: first.align } : {}) };
  }

  // ----- stories, sections, notes -----

  private finishStory(story: Story, st: State) {
    const saved = this.story;
    this.story = story;
    if (story.inlines.length || story.marker) this.endParagraph({ ...st, para: { ...st.para, intbl: false } });
    this.closeTable(story);
    this.story = saved;
  }

  /** Read a group as a story of its own; returns its blocks. */
  private inStory(kind: Story['kind'], g: RtfGroup, parent: State): Block[] {
    this.flush();
    const saved = this.story;
    const story = new Story(kind);
    this.story = story;
    const st: State = { ...parent, para: DEFAULT_PARA };
    this.walkItems(g.items, st);
    this.finishStory(story, st);
    this.story = saved;
    return story.blocks;
  }

  private headerFooter(g: RtfGroup, parent: State, which: 'headers' | 'footers', slot: Slot) {
    const blocks = this.inStory('header', g, parent);
    this.section = { ...this.section, [which]: { ...this.section[which], [slot]: blocks } };
  }

  private endSection(last: boolean) {
    const blocks = this.story.blocks;
    if (last && !blocks.length && this.sections.length) return;
    this.sections.push({ page: pageFromTwips(this.sectPage), blocks, headers: this.section.headers, footers: this.section.footers, titlePage: this.section.titlePage, startsNewPage: this.section.startsNewPage });
    this.story.blocks = [];
  }

  /** `\chftn`: the automatic note number, in the text or at the start of the note itself. */
  private noteMark(st: State) {
    const style = { ...this.runStyle(st.chr), vertAlign: 'superscript' as const };
    if (this.story.kind === 'note') {
      if (this.currentNoteLabel) this.emitText({ ...st, chr: { ...st.chr, vert: 'superscript' } }, this.currentNoteLabel);
      return;
    }
    const ref: NoteRef = { type: 'noteRef', kind: 'footnote', label: '', style };
    this.pendingNoteRef = ref;
    this.emit(ref);
  }

  private footnote(g: RtfGroup, parent: State) {
    const kind = g.items.some((x) => x.k === 'w' && x.name === 'ftnalt') ? 'endnote' : 'footnote';
    const n = ++this.noteCount[kind];
    const label = kind === 'endnote' ? formatNumber(n, 'lowerRoman') : String(n);
    const ref = this.pendingNoteRef;
    this.pendingNoteRef = undefined;
    if (ref) Object.assign(ref, { kind, label });
    const savedLabel = this.currentNoteLabel;
    this.currentNoteLabel = ref ? label : undefined;
    const blocks = this.inStory('note', g, parent);
    this.currentNoteLabel = savedLabel;
    this.notes.push({ kind, label, blocks });
  }

  // ----- fields -----

  private field(g: RtfGroup, parent: State) {
    const inst = g.items.find((x): x is RtfGroup => x.k === 'g' && groupName(x) === 'fldinst');
    const rslt = g.items.find((x): x is RtfGroup => x.k === 'g' && groupName(x) === 'fldrslt');
    const st: State = { ...parent };
    // Formatting before the parts applies to the result.
    for (const x of g.items) if (x.k === 'w' && x.name !== '*' && x.name !== 'field') this.word(x.name, x.param, st);
    const code = inst ? this.plainText(inst.items).trim() : '';
    const kind = /^\s*([A-Za-z]+)/.exec(code)?.[1]?.toUpperCase();
    if (kind === 'PAGE' || kind === 'NUMPAGES') {
      const style = rslt ? this.firstStyle(rslt, st) : this.runStyle(st.chr);
      return this.emit({ type: 'field', field: kind === 'PAGE' ? 'page' : 'pages', style });
    }
    if (!rslt) return;
    const href = kind === 'HYPERLINK' ? hyperlinkTarget(code) : undefined;
    const story = this.story;
    const saved = story.link;
    if (href) story.link = { href, para: -1 };
    this.walkItems(rslt.items, { ...st });
    this.flush();
    story.link = saved;
    // Text after the link in the same paragraph needs a fresh link inline if the outer link resumes.
    if (saved) saved.inline = undefined;
  }

  /** The run style of the first text in a group (for page-number fields). */
  private firstStyle(g: RtfGroup, st: State): RunStyle {
    const s: State = { ...st };
    for (const x of g.items) {
      if (x.k === 'w') this.word(x.name, x.param, s);
      if (x.k === 'g') return this.firstStyle(x, s);
      if (x.k === 't') break;
    }
    return this.runStyle(s.chr);
  }

  /** Text of a group with formatting ignored (field codes, bookmark names, list marker text). */
  private plainText(items: RtfNode[], cp = this.cp): string {
    let out = '';
    let bytes: number[] = [];
    const flush = () => {
      if (bytes.length) out += this.decodeBytes(bytes, cp);
      bytes = [];
    };
    let skip = 0;
    let uc = 1;
    for (const x of items) {
      if (x.k === 't') {
        const s = skip ? x.s.slice(Math.min(skip, x.s.length)) : x.s;
        skip = Math.max(0, skip - x.s.length);
        for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
      } else if (x.k === 'x') {
        if (skip) skip--;
        else bytes.push(x.b);
      } else if (x.k === 'w') {
        flush();
        if (x.name === 'u') {
          const v = x.param ?? 0;
          out += String.fromCharCode(v < 0 ? v + 0x10000 : v);
          skip = uc;
        } else if (x.name === 'uc') uc = x.param ?? 1;
        else if (skip) skip--;
        else if (x.name === 'tab') out += '\t';
        else out += SPECIAL_CHARS.get(x.name) ?? '';
      } else if (x.k === 'g') {
        flush();
        skip = 0;
        if (!(x.items[0]?.k === 'w' && x.items[0].name === '*')) out += this.plainText(x.items, cp);
      }
    }
    flush();
    return out;
  }

  // ----- pictures -----

  private picture(g: RtfGroup) {
    let kind: string | undefined;
    let w = 0;
    let h = 0;
    let wGoal = 0;
    let hGoal = 0;
    let sx = 100;
    let sy = 100;
    let hex = '';
    let bin: Uint8Array | undefined;
    for (const x of g.items) {
      if (x.k === 'w') {
        switch (x.name) {
          case 'pngblip':
          case 'jpegblip':
          case 'emfblip':
          case 'wmetafile':
          case 'macpict':
          case 'dibitmap':
          case 'wbitmap':
          case 'pmmetafile':
            kind = x.name;
            break;
          case 'picw':
            w = x.param ?? 0;
            break;
          case 'pich':
            h = x.param ?? 0;
            break;
          case 'picwgoal':
            wGoal = x.param ?? 0;
            break;
          case 'pichgoal':
            hGoal = x.param ?? 0;
            break;
          case 'picscalex':
            sx = x.param ?? 100;
            break;
          case 'picscaley':
            sy = x.param ?? 100;
            break;
          default:
        }
      } else if (x.k === 't') hex += x.s;
      else if (x.k === 'b') bin = x.data;
    }
    const data = bin ?? hexBytes(hex);
    const metafile = kind === 'emfblip' || kind === 'wmetafile';
    // Goal sizes are twips; picw/pich are pixels for bitmaps and 0.01 mm for metafiles.
    const natural = (v: number) => (metafile ? (v / 100 / 25.4) * 96 : v);
    const width = ((wGoal ? px(wGoal) : natural(w)) * sx) / 100 || 96;
    const height = ((hGoal ? px(hGoal) : natural(h)) * sy) / 100 || 96;
    let mime = kind === 'pngblip' ? 'image/png' : kind === 'jpegblip' ? 'image/jpeg' : undefined;
    let bytes: Uint8Array | undefined = data;
    if (metafile && data.length) {
      bytes = metafileToSvgBytes(kind === 'wmetafile' ? withPlaceableHeader(data, w, h) : data);
      mime = bytes ? 'image/svg+xml' : undefined;
    }
    if (mime && bytes?.length) {
      const src = `rtf/image${++this.imageNo}.${mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'svg'}`;
      this.media.set(src, { bytes, mime });
      this.emit({ type: 'image', src, width, height, wrap: 'inline' });
    } else {
      this.unsupported.add('some pictures (bitmap and Mac PICT)');
      this.emit({ type: 'placeholder', label: 'Picture', width, height, wrap: 'inline' });
    }
  }

  // ----- tables of fonts, colours, styles and lists -----

  private readFonts(g: RtfGroup) {
    let cur: { id: number; charset?: number; cpg?: number; name: number[] } | undefined;
    const commit = () => {
      if (!cur) return;
      const cp = cur.cpg ? codepageLabel(cur.cpg) : cur.charset !== undefined ? (CHARSET_CP[cur.charset] ?? (cur.charset === 1 ? this.cp : 'windows-1252')) : this.cp;
      // macOS writes PostScript names (Times-Roman, Helvetica-Bold): keep the family.
      const name = this.decodeBytes(cur.name, cp === 'symbol' ? 'windows-1252' : cp)
        .trim()
        .replace(/-(Roman|Regular|Bold|Italic|Oblique|BoldItalic|BoldOblique|Light|Medium)$/, '');
      const symbol = cp === 'symbol' || /^(symbol|wingdings|webdings)/i.test(name);
      if (!this.fonts.has(cur.id)) this.fonts.set(cur.id, { name, cp: symbol ? 'symbol' : cp });
      cur = undefined;
    };
    const visit = (items: RtfNode[]) => {
      for (const x of items) {
        if (x.k === 'g') {
          if (!(x.items[0]?.k === 'w' && x.items[0].name === '*')) visit(x.items);
        } else if (x.k === 'w') {
          if (x.name === 'f') {
            commit();
            cur = { id: x.param ?? 0, name: [] };
          } else if (cur && x.name === 'fcharset') cur.charset = x.param;
          else if (cur && x.name === 'cpg') cur.cpg = x.param;
        } else if (cur && (x.k === 't' || x.k === 'x')) {
          const chars = x.k === 't' ? x.s : String.fromCharCode(x.b);
          for (const ch of chars) {
            if (ch === ';') commit();
            else cur?.name.push(ch.charCodeAt(0));
          }
        }
      }
      commit();
    };
    visit(g.items);
  }

  private readColors(g: RtfGroup) {
    let rgb: Array<number | undefined> = [];
    for (const x of g.items) {
      if (x.k === 'w') {
        const i = x.name === 'red' ? 0 : x.name === 'green' ? 1 : x.name === 'blue' ? 2 : -1;
        if (i >= 0) rgb[i] = Math.max(0, Math.min(255, x.param ?? 0));
      } else if (x.k === 't') {
        for (const ch of x.s) {
          if (ch !== ';') continue;
          this.colors.push(rgb.length ? `#${rgb.map((c) => (c ?? 0).toString(16).padStart(2, '0')).join('')}` : undefined);
          rgb = [];
        }
      }
    }
  }

  private readStyles(g: RtfGroup) {
    for (const x of g.items) {
      if (x.k !== 'g' || x.items[0]?.k === 'w' && x.items[0].name === '*') continue;
      let id: number | undefined = 0; // the default paragraph style has no \s
      let outline: number | undefined;
      for (const y of x.items) {
        if (y.k !== 'w') continue;
        if (y.name === 's') id = y.param ?? 0;
        else if (y.name === 'cs' || y.name === 'ds' || y.name === 'ts') id = undefined;
        else if (y.name === 'outlinelevel') outline = y.param;
      }
      if (id === undefined) continue;
      const name = this.plainText(x.items).replace(/;\s*$/, '').trim();
      const m = /^heading\s*(\d)$/i.exec(name);
      const heading = outline !== undefined && outline < 9 ? outline + 1 : m ? Number(m[1]) : undefined;
      this.styles.set(id, { name, ...(heading ? { heading } : {}) });
    }
  }

  private readLists(g: RtfGroup) {
    for (const list of g.items) {
      if (list.k !== 'g' || groupName(list) !== 'list') continue;
      let id: number | undefined;
      const levels: ListLevel[] = [];
      for (const x of list.items) {
        if (x.k === 'w' && x.name === 'listid') id = x.param;
        if (x.k === 'g' && groupName(x) === 'listlevel') levels.push(this.readLevel(x));
      }
      if (id !== undefined) this.lists.set(id, levels);
    }
  }

  private readLevel(g: RtfGroup): ListLevel {
    const level: ListLevel = { format: 'decimal', start: 1, text: '\u0000.', follow: 'tab' };
    let font: number | undefined;
    let textGroup: RtfGroup | undefined;
    for (const x of g.items) {
      if (x.k === 'w') {
        if (x.name === 'levelnfc' || x.name === 'levelnfcn') level.format = NFC[x.param ?? 0] ?? 'decimal';
        else if (x.name === 'levelstartat') level.start = x.param ?? 1;
        else if (x.name === 'levelfollow') level.follow = x.param === 1 ? 'space' : x.param === 2 ? 'nothing' : 'tab';
        else if (x.name === 'f') font = x.param;
      } else if (x.k === 'g' && groupName(x) === 'leveltext') textGroup = x;
    }
    if (textGroup) {
      // First char is the length; \'00–\'08 are level placeholders.
      let raw = '';
      let skip = 0;
      let uc = 1;
      const cp = this.fonts.get(font ?? -1)?.cp ?? this.cp;
      for (const x of textGroup.items) {
        if (x.k === 'x') {
          if (skip) skip--;
          else raw += x.b < 9 || !raw ? String.fromCharCode(x.b) : this.decodeBytes([x.b], cp);
        } else if (x.k === 't') {
          const s = skip ? x.s.slice(Math.min(skip, x.s.length)) : x.s;
          skip = Math.max(0, skip - x.s.length);
          raw += s;
        } else if (x.k === 'w' && x.name === 'u') {
          const v = x.param ?? 0;
          raw += String.fromCharCode(v < 0 ? v + 0x10000 : v);
          skip = uc;
        } else if (x.k === 'w' && x.name === 'uc') uc = x.param ?? 1;
      }
      const len = raw.charCodeAt(0);
      const body = raw.slice(1).replace(/;$/, '');
      level.text = mapSymbolChar(Number.isFinite(len) && len <= body.length ? body.slice(0, len) : body);
    }
    if (level.format === 'bullet' && !level.text.trim()) level.text = '•';
    return level;
  }

  private readOverrides(g: RtfGroup) {
    for (const x of g.items) {
      if (x.k !== 'g' || groupName(x) !== 'listoverride') continue;
      let listId: number | undefined;
      let ls: number | undefined;
      for (const y of x.items) {
        if (y.k === 'w' && y.name === 'listid') listId = y.param;
        if (y.k === 'w' && y.name === 'ls') ls = y.param;
      }
      if (listId !== undefined && ls !== undefined) this.overrides.set(ls, listId);
    }
  }

  private readPn(g: RtfGroup): PnDef {
    const pn: PnDef = { kind: 'body', level: 0, format: 'decimal', start: 1, before: '', after: '' };
    let font: number | undefined;
    const formats = table<string>({ pndec: 'decimal', pnucrm: 'upperRoman', pnlcrm: 'lowerRoman', pnucltr: 'upperLetter', pnlcltr: 'lowerLetter', pnord: 'ordinal', pncard: 'decimal', pnordt: 'ordinal' });
    for (const x of g.items) {
      if (x.k === 'w') {
        if (x.name === 'pnlvlblt') pn.kind = 'blt';
        else if (x.name === 'pnlvlbody') pn.kind = 'body';
        else if (x.name === 'pnlvlcont') pn.kind = 'cont';
        else if (x.name === 'pnlvl') Object.assign(pn, { kind: 'lvl', level: x.param ?? 1 });
        else if (x.name === 'pnstart') pn.start = x.param ?? 1;
        else if (x.name === 'pnf') font = x.param;
        else if (formats.has(x.name)) pn.format = formats.get(x.name)!;
      }
    }
    const cp = this.fonts.get(font ?? -1)?.cp ?? this.cp;
    for (const x of g.items) {
      if (x.k !== 'g') continue;
      const name = groupName(x);
      if (name === 'pntxtb') pn.before = this.plainText(x.items, cp);
      if (name === 'pntxta') pn.after = this.plainText(x.items, cp);
    }
    return pn;
  }
}

/** The destination word a group starts with (after `\*`). */
function groupName(g: RtfGroup): string | undefined {
  let first = g.items[0];
  if (first?.k === 'w' && first.name === '*') first = g.items[1];
  return first?.k === 'w' ? first.name : undefined;
}

/** `HYPERLINK "url" \l "anchor"` → a safe href. */
function hyperlinkTarget(code: string): string | undefined {
  const args = code.replace(/^\s*HYPERLINK\s*/i, '');
  const tokens = [...args.matchAll(/\\([a-z])|"([^"]*)"|(\S+)/gi)];
  let url = '';
  let anchor = '';
  for (let i = 0; i < tokens.length; i++) {
    const [, sw, quoted, bare] = tokens[i]!;
    if (sw) {
      const next = tokens[i + 1];
      const value = next ? (next[2] ?? next[3] ?? '') : '';
      if (sw.toLowerCase() === 'l') anchor = value;
      if (sw.toLowerCase() === 'l' || sw.toLowerCase() === 'o' || sw.toLowerCase() === 't') i++;
    } else if (!url) url = quoted ?? bare ?? '';
  }
  return safeHref(url + (anchor ? `#${anchor}` : ''));
}

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  let n = 0;
  let hi = -1;
  for (let i = 0; i < hex.length; i++) {
    const c = hex.charCodeAt(i);
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1;
    if (v < 0) continue;
    if (hi < 0) hi = v;
    else {
      out[n++] = hi * 16 + v;
      hi = -1;
    }
  }
  return out.subarray(0, n);
}

/** RTF stores WMF data without the 22-byte placeable header our converter reads the size from. */
function withPlaceableHeader(data: Uint8Array, w: number, h: number): Uint8Array {
  if (data[0] === 0xd7 && data[1] === 0xcd && data[2] === 0xc6 && data[3] === 0x9a) return data;
  const head = new Uint8Array(22);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x9ac6cdd7, true);
  // Bounds in 0.01 mm at 2540 units per inch.
  v.setInt16(10, Math.min(0x7fff, Math.round(w || 2540)), true);
  v.setInt16(12, Math.min(0x7fff, Math.round(h || 2540)), true);
  v.setUint16(14, 2540, true);
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= v.getUint16(i, true);
  v.setUint16(20, sum, true);
  const out = new Uint8Array(22 + data.length);
  out.set(head);
  out.set(data, 22);
  return out;
}

/** Is this an RTF file (`{\rtf`)? */
export function isRtf(bytes: Uint8Array): boolean {
  let i = 0;
  // Allow a UTF-8 BOM or leading whitespace.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0d || bytes[i] === 0x0a || bytes[i] === 0x09)) i++;
  return bytes[i] === 0x7b && bytes[i + 1] === 0x5c && bytes[i + 2] === 0x72 && bytes[i + 3] === 0x74 && bytes[i + 4] === 0x66;
}

/** Read an RTF document into the Word document model. */
export function parseRtf(bytes: Uint8Array): DocxDocument {
  if (!isRtf(bytes)) throw new Error('This is not an RTF document.');
  return new RtfReader().read(lexRtf(bytes));
}
