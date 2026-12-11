import { OpcPackage } from '../ooxml/package';
import { attr, boolAttr, element, elements, localName, numAttr, parseXml, textContent, relId, type XmlElement } from '../xml/parse';
import { safeHref } from '../links';
import { Numbering, mapSymbolChar } from './numbering';
import { parseChartPart } from '../chart/parse';
import { DEFAULT_CLR_MAP } from '../drawingml/color';
import { readShapeTree } from '../pptx/parse';
import { isMetafileMime, metafileToSvgBytes } from '../metafile';
import {
  colorFrom,
  emu,
  finalizeParagraph,
  mergeParaProps,
  mergeRunProps,
  readBorder,
  readBorders,
  readCellMargins,
  readParaProps,
  readRunProps,
  readStyleSheet,
  readTheme,
  styleChain,
  type ParaProps,
  type StyleSheet,
  type TableStyleParts,
} from './props';
import type {
  Block,
  BorderLine,
  Borders,
  DocxComment,
  DocxDocument,
  DocxNote,
  DocxRevision,
  DocxSection,
  Floating,
  HeaderFooterSet,
  Inline,
  PageSetup,
  Paragraph,
  RunStyle,
  Table,
  TableCell,
  TableRow,
} from './types';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
  tif: 'image/tiff', tiff: 'image/tiff', svg: 'image/svg+xml', emf: 'image/emf', wmf: 'image/wmf', avif: 'image/avif',
};
const BROWSER_IMAGE = /^image\/(png|jpeg|gif|bmp|webp|svg\+xml|avif)$/;

/** First descendant with this local name (depth-first). */
function findDeep(el: XmlElement | undefined, local: string): XmlElement | undefined {
  if (!el) return undefined;
  for (const c of el.children) {
    if (typeof c === 'string') continue;
    if (localName(c.name) === local) return c;
    const hit = findDeep(c, local);
    if (hit) return hit;
  }
  return undefined;
}

type FormerRun = NonNullable<import('./types').TextInline['former']>;

interface OpenField {
  instr: string;
  phase: 'instr' | 'result';
  result: Inline[];
}

/** Formatting a table contributes to the paragraphs inside a cell. */
interface CellContext {
  pPr: ParaProps;
  rPr: Partial<RunStyle>;
}

/** Word itself won't nest tables much deeper than this. */
const MAX_TABLE_DEPTH = 32;

const DEFAULT_PAGE: PageSetup = {
  width: 816, // 8.5in
  height: 1056, // 11in
  marginTop: 96,
  marginRight: 96,
  marginBottom: 96,
  marginLeft: 96,
  headerDistance: 48,
  footerDistance: 48,
  columns: 1,
  columnGap: 48,
  columnSeparator: false,
};

export interface ParseDocxOptions {
  /** Stop after this many top-level blocks (protects the main thread on very long documents). */
  maxBlocks?: number;
  /**
   * For editing: record where each editable paragraph is in `word/document.xml` (`Paragraph.source`)
   * and which run each piece of text, tab and line break came from (`run`).
   */
  sources?: boolean;
  /**
   * Read tracked changes (`DocxDocument.revisions`): deleted and moved-away text is kept, and every
   * changed piece names its change. Show it with `revisionView`. Without it the document reads as
   * if every change were accepted.
   */
  revisions?: boolean;
}

/** Elements holding inserted, deleted or moved content (`w:ins`, `w:del`, `w:moveFrom`, `w:moveTo`). */
const REVISION_KINDS = new Set(['ins', 'del', 'moveFrom', 'moveTo']);

/** Children a paragraph may have and still be edited as text (E4a): runs and harmless markers. */
const EDITABLE_PARAGRAPH = new Set(['pPr', 'r', 'bookmarkStart', 'bookmarkEnd', 'proofErr']);
/** What an editable run may hold: formatting, text, tabs, line breaks (not page or column breaks). */
const EDITABLE_RUN = new Set(['rPr', 't', 'tab', 'br', 'lastRenderedPageBreak']);

function editableParagraph(p: XmlElement): boolean {
  for (const c of elements(p)) {
    const name = localName(c.name);
    if (!EDITABLE_PARAGRAPH.has(name)) return false;
    if (name !== 'r') continue;
    for (const rc of elements(c)) {
      const rn = localName(rc.name);
      if (!EDITABLE_RUN.has(rn)) return false;
      if (rn === 'br' && (attr(rc, 'type') ?? 'textWrapping') !== 'textWrapping') return false;
    }
  }
  return true;
}

export function parseDocx(bytes: Uint8Array, options: ParseDocxOptions = {}): DocxDocument {
  return new DocxParser(bytes, options).parse();
}

class DocxParser {
  private readonly pkg: OpcPackage;
  private readonly main: string;
  private readonly sheet: StyleSheet;
  private readonly numbering: Numbering;
  private readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();
  private readonly unsupported = new Set<string>();
  private readonly notes: DocxNote[] = [];
  private readonly comments = new Map<string, DocxComment>();
  /** Comments whose range is open at the current point of the body. */
  private readonly activeComments = new Set<string>();
  /** Paragraph segments that start after a column break (the rest start after a page break). */
  private readonly columnSegments = new WeakSet<Inline[]>();
  private readonly noteLabels = new Map<string, string>();
  private readonly hfCache = new Map<string, Block[]>();
  private fields: OpenField[] = [];
  /** Current table nesting depth; deeper tables are flattened (see MAX_TABLE_DEPTH). */
  private tableDepth = 0;
  /** Label printed by <w:footnoteRef/> while parsing a note body. */
  private currentNoteLabel?: string;
  /** While reading an editable paragraph (sources mode): the run being read, and whether it stays editable. */
  private sourceRuns?: { next: number; current?: number; ok: boolean };
  /** Tracked changes (with `revisions`), and the one whose content is being read. */
  private readonly revisions: DocxRevision[] = [];
  private activeRev?: number;
  /** Name of the move range being read (`w:moveFromRangeStart` / `w:moveToRangeStart`). */
  private moveRange?: string;
  /** The last paragraph read had a tracked paragraph mark: the next one may join it, so is not edited as text. */
  private afterMarkRev = false;

  constructor(
    bytes: Uint8Array,
    private readonly options: ParseDocxOptions,
  ) {
    this.pkg = new OpcPackage(bytes);
    this.main = this.pkg.mainPart() ?? 'word/document.xml';
    const themeRel = this.pkg.relOfType(this.main, 'theme');
    const theme = readTheme(themeRel ? this.pkg.xml(themeRel.target) : undefined);
    const stylesRel = this.pkg.relOfType(this.main, 'styles');
    this.sheet = readStyleSheet(stylesRel ? this.pkg.xml(stylesRel.target) : undefined, theme);
    const numberingRel = this.pkg.relOfType(this.main, 'numbering');
    this.numbering = new Numbering(numberingRel ? this.pkg.xml(numberingRel.target) : undefined, theme);
  }

  parse(): DocxDocument {
    // Editing needs to know where things are in the source text.
    const doc = this.options.sources ? parseXml(this.pkg.text(this.main) ?? '', { positions: true }) : this.pkg.xml(this.main);
    const body = element(doc, 'body');
    if (!body) throw new Error('This file has no document body; it may not be a Word document.');

    const settingsRel = this.pkg.relOfType(this.main, 'settings');
    const settings = settingsRel ? this.pkg.xml(settingsRel.target) : undefined;
    const tabStop = numAttr(element(settings, 'defaultTabStop'), 'val') ?? 720;
    this.readComments();

    const sections: DocxSection[] = [];
    let blocks: Block[] = [];
    let count = 0;
    const max = this.options.maxBlocks ?? Infinity;
    const closeSection = (sectPr: XmlElement | undefined) => {
      sections.push(this.readSection(sectPr, blocks, sections[sections.length - 1], sections.length === 0));
      blocks = [];
    };
    for (const child of elements(body)) {
      if (count >= max) {
        this.unsupported.add('the rest of this long document');
        break;
      }
      const name = localName(child.name);
      if (name === 'sectPr') continue;
      const produced = this.block(child, this.main, undefined);
      blocks.push(...produced);
      count += produced.length;
      if (name === 'p') {
        const sectPr = element(element(child, 'pPr'), 'sectPr');
        if (sectPr) closeSection(sectPr);
      }
    }
    closeSection(element(body, 'sectPr'));

    for (const s of sections) applyContextualSpacing(s.blocks);
    return {
      sections,
      notes: this.notes,
      comments: [...this.comments.values()],
      revisions: this.revisions,
      media: this.media,
      defaultTabStop: tabStop / 15,
      background: colorFrom(element(doc, 'background'), this.sheet.theme, 'color'),
      unsupported: [...this.unsupported],
    };
  }

  // ---------- sections ----------

  private readSection(sectPr: XmlElement | undefined, blocks: Block[], prev: DocxSection | undefined, first: boolean): DocxSection {
    const pgSz = element(sectPr, 'pgSz');
    const pgMar = element(sectPr, 'pgMar');
    const px = (el: XmlElement | undefined, name: string, fallback: number) => {
      const v = numAttr(el, name);
      return v === undefined ? fallback : Math.abs(v) / 15;
    };
    const base = prev?.page ?? DEFAULT_PAGE;
    // Columns: equal ones from num/space, or explicit widths when equalWidth="0".
    const cols = element(sectPr, 'cols');
    const colEls = elements(cols, 'col');
    const unequal = colEls.length > 1 && !boolAttr(cols, 'equalWidth', true);
    const columns = unequal ? colEls.length : Math.max(1, Math.min(numAttr(cols, 'num') ?? 1, 45));
    const page: PageSetup = {
      width: px(pgSz, 'w', base.width),
      height: px(pgSz, 'h', base.height),
      marginTop: px(pgMar, 'top', base.marginTop),
      marginRight: px(pgMar, 'right', base.marginRight),
      marginBottom: px(pgMar, 'bottom', base.marginBottom),
      marginLeft: px(pgMar, 'left', base.marginLeft) + px(pgMar, 'gutter', 0),
      headerDistance: px(pgMar, 'header', base.headerDistance),
      footerDistance: px(pgMar, 'footer', base.footerDistance),
      columns,
      columnGap: px(cols, 'space', 48),
      columnWidths: unequal ? colEls.map((c) => px(c, 'w', 0)) : undefined,
      columnGaps: unequal ? colEls.map((c) => px(c, 'space', 0)) : undefined,
      columnSeparator: boolAttr(cols, 'sep'),
    };
    // Headers and footers carry over from the previous section unless redefined.
    const headers: HeaderFooterSet = { ...prev?.headers };
    const footers: HeaderFooterSet = { ...prev?.footers };
    for (const [tag, set] of [['headerReference', headers], ['footerReference', footers]] as const) {
      for (const ref of elements(sectPr, tag)) {
        const type = (attr(ref, 'type') ?? 'default') as keyof HeaderFooterSet;
        const rel = this.pkg.rels(this.main).get(relId(ref) ?? '');
        if (rel) set[type] = this.headerFooter(rel.target);
      }
    }
    const type = attr(element(sectPr, 'type'), 'val') ?? 'nextPage';
    return {
      page,
      blocks,
      headers,
      footers,
      titlePage: !!element(sectPr, 'titlePg') && boolAttr(element(sectPr, 'titlePg'), 'val', true),
      startsNewPage: first || type !== 'continuous',
    };
  }

  private headerFooter(part: string): Block[] {
    let blocks = this.hfCache.get(part);
    if (!blocks) {
      const doc = this.pkg.xml(part);
      const saved = this.fields;
      this.fields = [];
      blocks = elements(doc).flatMap((c) => this.block(c, part, undefined));
      this.fields = saved;
      applyContextualSpacing(blocks);
      this.hfCache.set(part, blocks);
    }
    return blocks;
  }

  // ---------- blocks ----------

  private block(el: XmlElement, part: string, cell: CellContext | undefined): Block[] {
    switch (localName(el.name)) {
      case 'p':
        return this.paragraph(el, part, cell);
      case 'tbl': {
        if (this.tableDepth >= MAX_TABLE_DEPTH) return this.flattenTable(el, part, cell);
        this.tableDepth++;
        try {
          return [this.table(el, part)];
        } finally {
          this.tableDepth--;
        }
      }
      case 'sdt':
        return elements(element(el, 'sdtContent')).flatMap((c) => this.block(c, part, cell));
      case 'commentRangeStart':
      case 'commentRangeEnd':
        this.commentMark(el);
        return [];
      case 'customXml':
        return elements(el).flatMap((c) => this.block(c, part, cell));
      case 'ins':
      case 'moveTo':
      case 'del':
      case 'moveFrom': {
        const deleted = el.name.endsWith('del') || el.name.endsWith('moveFrom');
        if (!this.options.revisions) return deleted ? [] : elements(el).flatMap((c) => this.block(c, part, cell));
        return this.withRevision(el, part, () => elements(el).flatMap((c) => this.block(c, part, cell)));
      }
      case 'moveFromRangeStart':
      case 'moveToRangeStart':
      case 'moveFromRangeEnd':
      case 'moveToRangeEnd':
        this.moveMark(el);
        return [];
      case 'AlternateContent': {
        const chosen = chooseAlternate(el);
        return chosen ? elements(chosen).flatMap((c) => this.block(c, part, cell)) : [];
      }
      default:
        return [];
    }
  }

  /**
   * Pathologically nested tables (thousands deep in malformed or generated files) would overflow the
   * stack. Past MAX_TABLE_DEPTH, keep the text: collect the paragraphs with an explicit stack.
   */
  private flattenTable(tbl: XmlElement, part: string, cell: CellContext | undefined): Block[] {
    this.unsupported.add('tables nested more than 32 deep (shown as plain paragraphs)');
    const out: Block[] = [];
    const stack: XmlElement[] = [tbl];
    while (stack.length) {
      const el = stack.pop()!;
      if (localName(el.name) === 'p') {
        out.push(...this.paragraph(el, part, cell));
        continue;
      }
      const kids = elements(el);
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
    }
    return out;
  }

  private paragraph(p: XmlElement, part: string, cell: CellContext | undefined): Block[] {
    const pPr = element(p, 'pPr');
    const direct = readParaProps(pPr, this.sheet.theme);
    const styleId = direct.styleId ?? this.sheet.defaultParagraph;
    const chain = styleChain(this.sheet, styleId);
    const stylePPr = mergeParaProps(...chain.map((s) => s.pPr));
    const numId = direct.numId ?? stylePPr.numId;
    const ilvl = direct.numLevel ?? stylePPr.numLevel ?? 0;
    const level = numId && numId !== '0' ? this.numbering.level(numId, ilvl) : undefined;
    const merged = mergeParaProps(this.sheet.defaultPara, cell?.pPr, stylePPr, level?.pPr, direct);

    const baseRun = mergeRunProps(this.sheet.defaultRun, cell?.rPr, ...chain.map((s) => s.rPr));
    const markStyle = mergeRunProps(baseRun, readRunProps(element(pPr, 'rPr'), this.sheet.theme));

    let marker: Paragraph['marker'];
    if (numId && numId !== '0') {
      const next = this.numbering.next(numId, ilvl);
      if (next && (next.text || next.level.format === 'bullet')) {
        marker = { text: next.text, style: mergeRunProps(markStyle, next.level.rPr), suffix: next.level.suffix };
      }
    }

    let headingLevel = merged.outlineLevel !== undefined && merged.outlineLevel < 9 ? merged.outlineLevel + 1 : undefined;
    if (headingLevel === undefined) {
      const name = chain[chain.length - 1]?.name ?? '';
      const m = /^heading\s*(\d)$/i.exec(name);
      if (m) headingLevel = Number(m[1]);
    }

    const anchors: string[] = [];
    const segments: Inline[][] = [[]];
    // Tracked changes of the paragraph mark and of the paragraph's properties.
    const revsBefore = this.revisions.length;
    let markRev: number | undefined;
    let former: Paragraph['former'];
    if (this.options.revisions) {
      const markEl = elements(element(pPr, 'rPr')).find((c) => REVISION_KINDS.has(localName(c.name)));
      markRev = markEl ? this.newRevision(markEl, localName(markEl.name) as DocxRevision['kind'], 'mark', part) : this.activeRev;
      const change = element(pPr, 'pPrChange');
      if (change) {
        const old = readParaProps(element(change, 'pPr'), this.sheet.theme);
        const oldChain = styleChain(this.sheet, old.styleId ?? this.sheet.defaultParagraph);
        const oldMerged = mergeParaProps(this.sheet.defaultPara, cell?.pPr, mergeParaProps(...oldChain.map((s) => s.pPr)), level?.pPr, old);
        former = { rev: this.newRevision(change, 'format', 'paragraph', part), style: finalizeParagraph(oldMerged) };
      }
    }
    // Editing (sources mode): only paragraphs of plain runs in the main part, outside fields and
    // comment ranges, record where they are. Paragraphs with tracked changes (or after a tracked
    // paragraph mark, which may join them) are not edited as text.
    const tracked = this.options.sources && part === this.main && p.start !== undefined && !this.fields.length && !this.activeComments.size && !this.afterMarkRev && editableParagraph(p);
    this.sourceRuns = tracked ? { next: 0, ok: true } : undefined;
    this.inlines(elements(p), part, baseRun, segments, anchors);
    const source = tracked && this.sourceRuns!.ok && segments.length === 1 && !this.fields.length && this.revisions.length === revsBefore ? { start: p.start!, end: p.end! } : undefined;
    this.sourceRuns = undefined;
    if (part === this.main) this.afterMarkRev = markRev !== undefined;
    // A field (e.g. a table of contents) can span paragraphs: show its result where it falls.
    for (const f of this.fields) {
      if (f.phase === 'result' && f.result.length) {
        segments[segments.length - 1]!.push(...f.result);
        f.result = [];
      }
    }

    const style = finalizeParagraph(merged);
    const blocks: Block[] = [];
    segments.forEach((inlines, i) => {
      if (i > 0) blocks.push(this.columnSegments.has(inlines) ? { type: 'pageBreak', column: true } : { type: 'pageBreak' });
      // A paragraph that only holds a page break leaves nothing on the next page.
      if (i > 0 && !inlines.length && i === segments.length - 1) return;
      if (i === 0 && !inlines.length && segments.length > 1 && !marker) return;
      blocks.push({
        type: 'paragraph',
        styleId,
        style: i === 0 ? style : { ...style, spaceBefore: 0 },
        markStyle,
        inlines,
        marker: i === 0 ? marker : undefined,
        headingLevel,
        keepNext: merged.keepNext,
        pageBreakBefore: i === 0 ? merged.pageBreakBefore : undefined,
        anchors: i === 0 && anchors.length ? anchors : undefined,
        contextualSpacing: merged.contextualSpacing,
        source,
        sectionBreak: source && element(pPr, 'sectPr') ? true : undefined,
        // The mark ends the last piece only.
        markRev: i === segments.length - 1 ? markRev : undefined,
        former: former && (i === 0 ? former : { ...former, style: { ...former.style, spaceBefore: 0 } }),
      } as Paragraph);
    });
    return blocks;
  }

  // ---------- inline content ----------

  private emit(segments: Inline[][], inline: Inline) {
    if (inline.type === 'text' && this.activeComments.size) inline = { ...inline, comments: [...this.activeComments] };
    const run = this.sourceRuns?.current;
    if (run !== undefined && (inline.type === 'text' || inline.type === 'tab' || inline.type === 'break')) inline = { ...inline, run };
    if (this.activeRev !== undefined && inline.type !== 'commentRef' && inline.type !== 'link') inline = { ...inline, rev: this.activeRev };
    const top = this.fields[this.fields.length - 1];
    if (top) {
      if (top.phase === 'result') top.result.push(inline);
      return;
    }
    segments[segments.length - 1]!.push(inline);
  }

  private inlines(children: XmlElement[], part: string, base: RunStyle, segments: Inline[][], anchors: string[]) {
    for (const c of children) {
      switch (localName(c.name)) {
        case 'r':
          if (this.sourceRuns) this.sourceRuns.current = this.sourceRuns.next++;
          this.run(c, part, base, segments);
          break;
        case 'hyperlink': {
          const inner: Inline[][] = [[]];
          const saved = this.fields;
          this.fields = [];
          this.inlines(elements(c), part, base, inner, anchors);
          this.fields = saved;
          const rel = this.pkg.rels(part).get(relId(c) ?? '');
          const anchor = attr(c, 'anchor');
          const href = safeHref(rel?.external ? rel.target + (anchor ? `#${anchor}` : '') : anchor ? `#${anchor}` : undefined);
          const flat = inner.flat();
          if (href) this.emit(segments, { type: 'link', href, children: flat });
          else for (const i of flat) this.emit(segments, i);
          break;
        }
        case 'fldSimple': {
          this.fields.push({ instr: attr(c, 'instr') ?? '', phase: 'result', result: [] });
          this.inlines(elements(c), part, base, segments, anchors);
          this.closeField(segments, base);
          break;
        }
        case 'commentRangeStart':
        case 'commentRangeEnd':
          this.commentMark(c);
          break;
        case 'bookmarkStart': {
          const name = attr(c, 'name');
          if (name && name !== '_GoBack') anchors.push(name);
          break;
        }
        case 'sdt':
          this.inlines(elements(element(c, 'sdtContent')), part, base, segments, anchors);
          break;
        case 'smartTag':
        case 'customXml':
        case 'dir':
        case 'bdo':
          this.inlines(elements(c), part, base, segments, anchors);
          break;
        case 'ins':
        case 'moveTo':
          if (this.options.revisions) this.withRevision(c, part, () => this.inlines(elements(c), part, base, segments, anchors));
          else this.inlines(elements(c), part, base, segments, anchors);
          break;
        case 'del':
        case 'moveFrom':
          if (this.options.revisions) this.withRevision(c, part, () => this.inlines(elements(c), part, base, segments, anchors));
          else this.unsupported.add('tracked changes (showing the final version)');
          break;
        case 'moveFromRangeStart':
        case 'moveToRangeStart':
        case 'moveFromRangeEnd':
        case 'moveToRangeEnd':
          this.moveMark(c);
          break;
        case 'AlternateContent': {
          const chosen = chooseAlternate(c);
          if (chosen) this.inlines(elements(chosen), part, base, segments, anchors);
          break;
        }
        case 'oMath':
        case 'oMathPara':
          this.unsupported.add('equations (shown as plain text)');
          this.emit(segments, { type: 'text', text: textContent(c), style: { ...base, italic: true } });
          break;
        default:
          break;
      }
    }
  }

  private closeField(segments: Inline[][], style: RunStyle) {
    const f = this.fields.pop();
    if (!f) return;
    const instr = f.instr.trim();
    const code = instr.split(/\s+/)[0]?.toUpperCase();
    if (code === 'PAGE') this.emit(segments, { type: 'field', field: 'page', style: firstStyle(f.result) ?? style });
    else if (code === 'NUMPAGES' || code === 'SECTIONPAGES') this.emit(segments, { type: 'field', field: 'pages', style: firstStyle(f.result) ?? style });
    else if (code === 'HYPERLINK') {
      const url = /"([^"]+)"/.exec(instr)?.[1];
      const local = /\\l\s+"([^"]+)"/.exec(instr)?.[1];
      const href = safeHref(local ? `#${local}` : url);
      if (href) this.emit(segments, { type: 'link', href, children: f.result });
      else for (const i of f.result) this.emit(segments, i);
    } else for (const i of f.result) this.emit(segments, i);
  }

  private run(r: XmlElement, part: string, base: RunStyle, segments: Inline[][]) {
    const rPr = element(r, 'rPr');
    const charStyle = attr(element(rPr, 'rStyle'), 'val');
    const style = mergeRunProps(base, ...styleChain(this.sheet, charStyle).map((s) => s.rPr), readRunProps(rPr, this.sheet.theme));
    if (style.hidden) {
      // Hidden text is not shown, so a paragraph holding some cannot be edited as shown.
      if (this.sourceRuns) this.sourceRuns.ok = false;
      return;
    }
    // A tracked formatting change: the run's formatting before it.
    let former: FormerRun | undefined;
    const change = this.options.revisions ? element(rPr, 'rPrChange') : undefined;
    if (change) {
      const old = element(change, 'rPr');
      const oldStyle = attr(element(old, 'rStyle'), 'val');
      former = { rev: this.newRevision(change, 'format', 'text', part), style: mergeRunProps(base, ...styleChain(this.sheet, oldStyle).map((s) => s.rPr), readRunProps(old, this.sheet.theme)) };
    }

    let text = '';
    const flush = () => {
      if (text) this.emit(segments, former ? { type: 'text', text, style, former } : { type: 'text', text, style });
      text = '';
    };
    for (const c of elements(r)) {
      switch (localName(c.name)) {
        case 't':
        case 'delText':
          text += textContent(c);
          break;
        case 'instrText':
        case 'delInstrText': {
          const top = this.fields[this.fields.length - 1];
          if (top?.phase === 'instr') top.instr += textContent(c);
          break;
        }
        case 'fldChar': {
          flush();
          const t = attr(c, 'fldCharType');
          if (t === 'begin') this.fields.push({ instr: '', phase: 'instr', result: [] });
          else if (t === 'separate') {
            const top = this.fields[this.fields.length - 1];
            if (top) top.phase = 'result';
          } else if (t === 'end') this.closeField(segments, style);
          break;
        }
        case 'tab':
        case 'ptab':
          flush();
          this.emit(segments, { type: 'tab', style });
          break;
        case 'br':
        case 'cr': {
          flush();
          const kind = attr(c, 'type');
          if ((kind === 'page' || kind === 'column') && !this.fields.length) {
            const seg: Inline[] = [];
            if (kind === 'column') this.columnSegments.add(seg);
            segments.push(seg);
          } else this.emit(segments, { type: 'break' });
          break;
        }
        case 'noBreakHyphen':
          text += '‑';
          break;
        case 'softHyphen':
          text += '­';
          break;
        case 'sym': {
          let code = Number.parseInt(attr(c, 'char') ?? '', 16);
          if (Number.isFinite(code)) {
            if (code < 0xf000) code += 0xf000;
            text += mapSymbolChar(String.fromCharCode(code));
          }
          break;
        }
        case 'commentReference': {
          flush();
          const id = attr(c, 'id') ?? '';
          if (this.comments.has(id)) this.emit(segments, { type: 'commentRef', id });
          break;
        }
        case 'footnoteReference':
        case 'endnoteReference': {
          flush();
          const kind = localName(c.name) === 'footnoteReference' ? 'footnote' : 'endnote';
          const label = this.noteRef(kind, attr(c, 'id') ?? '');
          if (label) this.emit(segments, { type: 'noteRef', kind, label, style: { ...style, vertAlign: 'superscript' } });
          break;
        }
        case 'footnoteRef':
        case 'endnoteRef':
          flush();
          if (this.currentNoteLabel) this.emit(segments, { type: 'text', text: this.currentNoteLabel, style: { ...style, vertAlign: 'superscript' } });
          break;
        case 'drawing':
          flush();
          this.drawing(c, part, segments);
          break;
        case 'pict':
        case 'object':
          flush();
          this.vml(c, part, segments);
          break;
        case 'AlternateContent': {
          flush();
          const chosen = chooseAlternate(c);
          if (chosen) this.run({ ...r, children: [rPr ?? { name: 'w:rPr', attrs: {}, children: [] }, ...elements(chosen)] }, part, base, segments);
          break;
        }
        default:
          break;
      }
    }
    flush();
  }

  // ---------- notes ----------

  private noteRef(kind: 'footnote' | 'endnote', id: string): string | undefined {
    const key = `${kind}:${id}`;
    const existing = this.noteLabels.get(key);
    if (existing) return existing;
    const rel = this.pkg.relOfType(this.main, kind === 'footnote' ? 'footnotes' : 'endnotes');
    const doc = rel ? this.pkg.xml(rel.target) : undefined;
    const body = elements(doc, kind).find((n) => attr(n, 'id') === id);
    if (!body || !rel) return undefined;
    const count = this.notes.filter((n) => n.kind === kind).length + 1;
    const label = kind === 'footnote' ? String(count) : toLowerRoman(count);
    this.noteLabels.set(key, label);
    const savedFields = this.fields;
    const savedLabel = this.currentNoteLabel;
    this.fields = [];
    this.currentNoteLabel = label;
    const note: DocxNote = { kind, label, blocks: [] };
    this.notes.push(note);
    note.blocks = elements(body).flatMap((c) => this.block(c, rel.target, undefined));
    applyContextualSpacing(note.blocks);
    this.fields = savedFields;
    this.currentNoteLabel = savedLabel;
    return label;
  }

  // ---------- images, shapes, text boxes ----------

  private loadMedia(part: string, relId: string | undefined): string | undefined {
    const rel = relId ? this.pkg.rels(part).get(relId) : undefined;
    if (!rel || rel.external) return undefined;
    if (!this.media.has(rel.target)) {
      const bytes = this.pkg.bytes(rel.target);
      if (!bytes) return undefined;
      const ext = rel.target.split('.').pop()?.toLowerCase() ?? '';
      this.media.set(rel.target, { bytes, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream' });
    }
    return rel.target;
  }

  private drawing(d: XmlElement, part: string, segments: Inline[][]) {
    const container = element(d, 'inline') ?? element(d, 'anchor');
    if (!container) return;
    const extent = element(container, 'extent');
    const width = emu(numAttr(extent, 'cx')) ?? 100;
    const height = emu(numAttr(extent, 'cy')) ?? 100;
    const docPr = element(container, 'docPr');
    const alt = attr(docPr, 'descr') || attr(docPr, 'title') || attr(docPr, 'name');
    const wrap = this.wrapOf(container);
    const graphicData = element(element(container, 'graphic'), 'graphicData');
    const uri = attr(graphicData, 'uri') ?? '';

    if (uri.endsWith('/picture')) {
      this.image(part, attr(findDeep(graphicData, 'blip'), 'embed'), width, height, alt, wrap, segments);
    } else if (uri.endsWith('/wordprocessingShape') || uri.endsWith('/wordprocessingGroup')) {
      const txbx = findDeep(graphicData, 'txbxContent');
      const blip = findDeep(graphicData, 'blip');
      if (txbx) {
        const spPr = findDeep(graphicData, 'spPr');
        const fill = attr(element(element(spPr, 'solidFill'), 'srgbClr'), 'val');
        const ln = element(spPr, 'ln');
        const lnColor = attr(findDeep(ln, 'srgbClr'), 'val');
        this.emit(segments, {
          type: 'textbox',
          width,
          height,
          blocks: elements(txbx).flatMap((c) => this.block(c, part, undefined)),
          fill: fill ? `#${fill.toLowerCase()}` : undefined,
          border: lnColor && !element(ln, 'noFill') ? { style: 'solid', width: Math.max(1, (emu(numAttr(ln, 'w')) ?? 1)), color: `#${lnColor.toLowerCase()}` } : undefined,
          ...wrap,
        });
      } else if (blip) {
        this.image(part, attr(blip, 'embed'), width, height, alt, wrap, segments);
      } else {
        this.unsupported.add('shapes');
        this.emit(segments, { type: 'placeholder', label: 'Shape', width, height, ...wrap });
      }
    } else if (uri.endsWith('/chart')) {
      const rel = this.pkg.rels(part).get(relId(findDeep(graphicData, 'chart')) ?? '');
      try {
        if (!rel) throw new Error('missing chart part');
        const chart = parseChartPart(this.pkg, rel.target, { scheme: this.sheet.theme.colors, clrMap: DEFAULT_CLR_MAP });
        for (const u of chart.unsupported) this.unsupported.add(u);
        this.emit(segments, { type: 'chart', width, height, chart, ...wrap });
      } catch {
        this.unsupported.add('some charts');
        this.emit(segments, { type: 'placeholder', label: 'Chart', width, height, ...wrap });
      }
    } else if (uri.includes('chartex')) {
      this.unsupported.add('Office 2016 chart types (waterfall, treemap, ...)');
      this.emit(segments, { type: 'placeholder', label: 'Chart', width, height, ...wrap });
    } else if (uri.endsWith('/diagram')) {
      const drawn = this.smartArt(graphicData, part);
      if (drawn) this.emit(segments, { type: 'drawing', width, height, elements: drawn, ...wrap });
      else {
        this.unsupported.add('SmartArt without a stored drawing');
        this.emit(segments, { type: 'placeholder', label: 'SmartArt', width, height, ...wrap });
      }
    } else {
      this.emit(segments, { type: 'placeholder', label: 'Embedded object', width, height, ...wrap });
    }
  }

  /**
   * SmartArt: Word saves a pre-drawn copy of the diagram (a DrawingML shape tree) next to the data
   * model; the data part's dataModelExt names it. Its shapes are read with the PowerPoint shape code.
   */
  private smartArt(graphicData: XmlElement | undefined, part: string) {
    const relIds = findDeep(graphicData, 'relIds');
    const rels = this.pkg.rels(part);
    const dataRel = rels.get(attr(relIds, 'dm') ?? '');
    const dataDoc = dataRel ? this.pkg.xml(dataRel.target) : undefined;
    const ext = dataDoc ? findDeep(dataDoc, 'dataModelExt') : undefined;
    const drawingRel = rels.get(attr(ext, 'relId') ?? '');
    const tree = drawingRel ? element(this.pkg.xml(drawingRel.target), 'spTree') : undefined;
    if (!drawingRel || !tree) return undefined;
    const themePath = this.pkg.relOfType(this.main, 'theme')?.target;
    const out = readShapeTree(this.pkg, tree, drawingRel.target, themePath);
    for (const [path, m] of out.media) this.media.set(path, m);
    for (const u of out.unsupported) this.unsupported.add(u);
    return out.elements;
  }

  // ---------- tracked changes ----------

  /** Record a tracked change read from `el`; its position counts only in the main part (with sources). */
  private newRevision(el: XmlElement, kind: DocxRevision['kind'], target: DocxRevision['target'], part: string): number {
    const id = this.revisions.length;
    const rev: DocxRevision = { id, kind, target };
    const author = attr(el, 'author');
    const date = attr(el, 'date');
    if (author) rev.author = author;
    if (date) rev.date = date;
    if ((kind === 'moveFrom' || kind === 'moveTo') && this.moveRange) rev.move = this.moveRange;
    if (part === this.main && el.start !== undefined) rev.at = el.start;
    this.revisions.push(rev);
    return id;
  }

  /** Read the content of an insertion, deletion or move as part of that change. */
  private withRevision<T>(el: XmlElement, part: string, read: () => T): T {
    const saved = this.activeRev;
    this.activeRev = this.newRevision(el, localName(el.name) as DocxRevision['kind'], 'text', part);
    try {
      return read();
    } finally {
      this.activeRev = saved;
    }
  }

  private moveMark(el: XmlElement) {
    if (localName(el.name).endsWith('Start')) this.moveRange = attr(el, 'name');
    else this.moveRange = undefined;
  }

  // ---------- comments ----------

  private commentMark(el: XmlElement) {
    const id = attr(el, 'id');
    if (id === undefined || !this.comments.has(id)) return;
    if (localName(el.name) === 'commentRangeStart') this.activeComments.add(id);
    else this.activeComments.delete(id);
  }

  /** comments.xml, with reply threads and "resolved" from commentsExtended.xml (Word 2013+). */
  private readComments() {
    const rel = this.pkg.relOfType(this.main, 'comments');
    const doc = rel ? this.pkg.xml(rel.target) : undefined;
    if (!rel || !doc) return;
    const byParaId = new Map<string, DocxComment>();
    for (const c of elements(doc, 'comment')) {
      const id = attr(c, 'id');
      if (id === undefined) continue;
      const paras = elements(c, 'p');
      const comment: DocxComment = {
        id,
        author: attr(c, 'author') || undefined,
        initials: attr(c, 'initials') || undefined,
        date: attr(c, 'date') || undefined,
        blocks: elements(c).flatMap((child) => this.block(child, rel.target, undefined)),
      };
      this.comments.set(id, comment);
      // The last paragraph's paraId identifies the comment in commentsExtended.
      const paraId = attr(paras[paras.length - 1], 'paraId');
      if (paraId) byParaId.set(paraId, comment);
    }
    const extRel = [...this.pkg.rels(this.main).values()].find((r) => r.type.endsWith('/commentsExtended'));
    const ext = extRel ? this.pkg.xml(extRel.target) : undefined;
    for (const ex of elements(ext, 'commentEx')) {
      const comment = byParaId.get(attr(ex, 'paraId') ?? '');
      if (!comment) continue;
      const parent = byParaId.get(attr(ex, 'paraIdParent') ?? '');
      if (parent && parent !== comment) comment.parentId = parent.id;
      if (attr(ex, 'done') === '1') comment.done = true;
    }
  }

  private image(part: string, relId: string | undefined, width: number, height: number, alt: string | undefined, wrap: Floating, segments: Inline[][]) {
    let src = this.loadMedia(part, relId);
    let mime = src ? this.media.get(src)?.mime : undefined;
    // EMF / WMF: drawn as SVG converted from the metafile.
    if (src && isMetafileMime(mime)) {
      const svgPath = `${src}#svg`;
      if (!this.media.has(svgPath)) {
        const svg = metafileToSvgBytes(this.media.get(src)!.bytes);
        if (svg) this.media.set(svgPath, { bytes: svg, mime: 'image/svg+xml' });
      }
      if (this.media.has(svgPath)) {
        src = svgPath;
        mime = 'image/svg+xml';
      }
    }
    if (src && mime && BROWSER_IMAGE.test(mime)) {
      this.emit(segments, { type: 'image', src, width, height, alt, ...wrap });
    } else {
      const label = mime === 'image/emf' || mime === 'image/wmf' ? `${mime.slice(6).toUpperCase()} image` : 'Image';
      if (mime === 'image/emf' || mime === 'image/wmf') this.unsupported.add('some EMF/WMF images (EMF+ only)');
      this.emit(segments, { type: 'placeholder', label, width, height, ...wrap });
    }
  }

  private wrapOf(container: XmlElement): Floating {
    if (localName(container.name) === 'inline') return { wrap: 'inline' };
    if (element(container, 'wrapTopAndBottom') || element(container, 'wrapNone')) return { wrap: 'block' };
    const posH = element(container, 'positionH');
    const align = textContent(element(posH, 'align'));
    if (align === 'right' || align === 'outside') return { wrap: 'right' };
    if (align === 'center') return { wrap: 'block' };
    const offset = emu(Number(textContent(element(posH, 'posOffset')) || 0)) ?? 0;
    return { wrap: offset > 250 ? 'right' : 'left' };
  }

  /** Legacy VML pictures and text boxes (w:pict / w:object). */
  private vml(el: XmlElement, part: string, segments: Inline[][]) {
    const shape = findDeep(el, 'shape') ?? findDeep(el, 'rect');
    const css = Object.fromEntries(
      (attr(shape, 'style') ?? '').split(';').map((kv) => kv.split(':').map((s) => s.trim()) as [string, string]).filter(([k]) => k),
    );
    const len = (v: string | undefined) => {
      if (!v) return undefined;
      const n = Number.parseFloat(v);
      if (v.endsWith('pt')) return (n * 4) / 3;
      if (v.endsWith('in')) return n * 96;
      if (v.endsWith('cm')) return (n * 96) / 2.54;
      if (v.endsWith('mm')) return (n * 96) / 25.4;
      return n;
    };
    const width = len(css.width) ?? 100;
    const height = len(css.height) ?? 100;
    const imagedata = findDeep(el, 'imagedata');
    const txbx = findDeep(el, 'txbxContent');
    if (imagedata) this.image(part, relId(imagedata), width, height, attr(imagedata, 'title'), { wrap: 'inline' }, segments);
    else if (txbx) this.emit(segments, { type: 'textbox', width, height, blocks: elements(txbx).flatMap((c) => this.block(c, part, undefined)), wrap: 'inline' });
  }

  // ---------- tables ----------

  private table(tbl: XmlElement, part: string): Table {
    const tblPr = element(tbl, 'tblPr');
    const theme = this.sheet.theme;
    const styleId = attr(element(tblPr, 'tblStyle'), 'val') ?? this.sheet.defaultTable;
    const chain = styleChain(this.sheet, styleId);

    const tableBorders = Object.assign({}, ...chain.map((s) => strip(s.tblBorders)), strip(readBorders(element(tblPr, 'tblBorders'), theme)));
    const margins = { top: 0, right: 7.2, bottom: 0, left: 7.2, ...Object.assign({}, ...chain.map((s) => s.cellMargin ?? {})), ...readCellMargins(element(tblPr, 'tblCellMar')) };
    const conditional: Record<string, TableStyleParts[]> = {};
    for (const s of chain) for (const [k, v] of Object.entries(s.conditional ?? {})) (conditional[k] ??= []).push(v);
    const bandSize = chain.reduce((b, s) => s.rowBandSize ?? b, 1) || 1;

    const look = element(tblPr, 'tblLook');
    const lookVal = Number.parseInt(attr(look, 'val') ?? '0', 16) || 0;
    const flag = (name: string, bit: number, fallback: boolean) => {
      const a = attr(look, name);
      if (a !== undefined) return a === '1' || a === 'true';
      if (attr(look, 'val') !== undefined) return (lookVal & bit) !== 0;
      return fallback;
    };
    const lk = {
      firstRow: flag('firstRow', 0x20, true),
      lastRow: flag('lastRow', 0x40, false),
      firstCol: flag('firstColumn', 0x80, true),
      lastCol: flag('lastColumn', 0x100, false),
      noHBand: flag('noHBand', 0x200, false),
      noVBand: flag('noVBand', 0x400, true),
    };

    const columns = elements(element(tbl, 'tblGrid'), 'gridCol').map((g) => (numAttr(g, 'w') ?? 0) / 15);
    const jc = attr(element(tblPr, 'jc'), 'val');
    const rowsXml = elements(tbl, 'tr');
    const rows: TableRow[] = [];
    // Cell anchoring each grid position, for vertical merges.
    const owners: Array<Array<TableCell | undefined>> = [];

    rowsXml.forEach((tr, r) => {
      const trPr = element(tr, 'trPr');
      const trH = element(trPr, 'trHeight');
      const hVal = numAttr(trH, 'val');
      const row: TableRow = {
        height: hVal ? { px: hVal / 15, rule: attr(trH, 'hRule') === 'exact' ? 'exact' : 'atLeast' } : undefined,
        header: !!element(trPr, 'tblHeader'),
        cells: [],
      };
      const cantSplit = element(trPr, 'cantSplit');
      if (cantSplit && boolAttr(cantSplit, 'val', true)) row.cantSplit = true;
      if (this.options.revisions) {
        const revEl = element(trPr, 'ins') ?? element(trPr, 'del');
        if (revEl) row.rev = this.newRevision(revEl, localName(revEl.name) as DocxRevision['kind'], 'row', part);
      }
      owners[r] = [];
      let gridCol = numAttr(element(trPr, 'gridBefore'), 'val') ?? 0;
      const tcs = elements(tr).flatMap((c) => (localName(c.name) === 'tc' ? [c] : localName(c.name) === 'sdt' ? elements(element(c, 'sdtContent'), 'tc') : []));
      for (const tc of tcs) {
        const tcPr = element(tc, 'tcPr');
        const span = numAttr(element(tcPr, 'gridSpan'), 'val') ?? 1;
        const vMerge = element(tcPr, 'vMerge');
        if (vMerge && (attr(vMerge, 'val') ?? 'continue') === 'continue') {
          const above = owners[r - 1]?.[gridCol];
          if (above) {
            above.rowSpan++;
            for (let k = 0; k < span; k++) owners[r]![gridCol + k] = above;
            gridCol += span;
            continue;
          }
        }

        // Which conditional formats apply to this cell, lowest priority first.
        const lastGrid = gridCol + span - 1;
        const isFirstRow = lk.firstRow && r === 0;
        const isLastRow = lk.lastRow && r === rowsXml.length - 1;
        const isFirstCol = lk.firstCol && gridCol === 0;
        const isLastCol = lk.lastCol && lastGrid >= columns.length - 1;
        const types = ['wholeTable'];
        if (!lk.noVBand) types.push(Math.floor((gridCol - (lk.firstCol ? 1 : 0)) / 1) % 2 === 0 ? 'band1Vert' : 'band2Vert');
        if (!lk.noHBand && !isFirstRow && !isLastRow) types.push(Math.floor((r - (lk.firstRow ? 1 : 0)) / bandSize) % 2 === 0 ? 'band1Horz' : 'band2Horz');
        if (isFirstCol) types.push('firstCol');
        if (isLastCol) types.push('lastCol');
        if (isFirstRow) types.push('firstRow');
        if (isLastRow) types.push('lastRow');
        if (isFirstRow && isFirstCol) types.push('nwCell');
        if (isFirstRow && isLastCol) types.push('neCell');
        if (isLastRow && isFirstCol) types.push('swCell');
        if (isLastRow && isLastCol) types.push('seCell');
        const parts = types.flatMap((t) => conditional[t] ?? []);

        const ctx: CellContext = {
          pPr: mergeParaProps(...parts.map((p) => p.pPr)),
          rPr: Object.assign({}, ...parts.map((p) => p.rPr)),
        };
        let shading: string | undefined;
        for (const p of parts) if (p.shading) shading = p.shading;
        const shd = element(tcPr, 'shd');
        const directShading = shd ? colorFrom(shd, theme, 'fill', 'themeFill') : undefined;
        if (directShading) shading = directShading;

        const edge = (outer: BorderLine | undefined, inner: BorderLine | undefined, isOuter: boolean) => (isOuter ? outer : inner);
        const borders: Borders = {
          top: edge(tableBorders.top, tableBorders.insideH, r === 0),
          bottom: edge(tableBorders.bottom, tableBorders.insideH, r === rowsXml.length - 1),
          left: edge(tableBorders.left, tableBorders.insideV, gridCol === 0),
          right: edge(tableBorders.right, tableBorders.insideV, lastGrid >= columns.length - 1),
        };
        for (const p of parts) if (p.borders) Object.assign(borders, strip({ top: p.borders.top, right: p.borders.right, bottom: p.borders.bottom, left: p.borders.left }));
        Object.assign(borders, strip(readBorders(element(tcPr, 'tcBorders'), theme)));

        const vAlign = attr(element(tcPr, 'vAlign'), 'val');
        const cellMargins = { ...margins, ...readCellMargins(element(tcPr, 'tcMar')) };
        const blocks = elements(tc).flatMap((c) => this.block(c, part, ctx));
        applyContextualSpacing(blocks);
        const cell: TableCell = {
          colSpan: span,
          rowSpan: 1,
          blocks,
          shading,
          borders,
          vAlign: vAlign === 'center' ? 'middle' : vAlign === 'bottom' ? 'bottom' : 'top',
          padding: cellMargins,
        };
        row.cells.push(cell);
        for (let k = 0; k < span; k++) owners[r]![gridCol + k] = cell;
        gridCol += span;
      }
      rows.push(row);
    });

    // Tables saved without a grid: derive equal columns from the widest row.
    if (!columns.length) {
      const n = Math.max(1, ...rows.map((r) => r.cells.reduce((a, c) => a + c.colSpan, 0)));
      for (let i = 0; i < n; i++) columns.push(624 / n);
    }

    return {
      type: 'table',
      columns,
      align: jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : undefined,
      indent: (numAttr(element(tblPr, 'tblInd'), 'w') ?? 0) / 15,
      rows,
    };
  }
}

function strip<T extends object | undefined>(o: T): Partial<NonNullable<T>> {
  const out: Record<string, unknown> = {};
  if (o) for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as Partial<NonNullable<T>>;
}

function firstStyle(inlines: Inline[]): RunStyle | undefined {
  for (const i of inlines) if (i.type === 'text') return i.style;
  return undefined;
}

function toLowerRoman(n: number): string {
  const table: Array<[number, string]> = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  let v = n;
  for (const [k, r] of table) while (v >= k) [s, v] = [s + r, v - k];
  return n > 39 ? String(n) : s;
}

/** Pick the branch of mc:AlternateContent we understand: modern shapes if offered, else the fallback. */
function chooseAlternate(el: XmlElement): XmlElement | undefined {
  for (const choice of elements(el, 'Choice')) {
    const req = attr(choice, 'Requires') ?? '';
    if (/\b(wps|wpg|wp14|w14|w15)\b/.test(req)) return choice;
  }
  return element(el, 'Fallback') ?? elements(el, 'Choice')[0];
}

/**
 * "Don't add space between paragraphs of the same style": drop the spacing between consecutive
 * paragraphs that share a style and ask for it.
 */
function applyContextualSpacing(blocks: Block[]) {
  for (let i = 1; i < blocks.length; i++) {
    const a = blocks[i - 1] as Paragraph & { contextualSpacing?: boolean };
    const b = blocks[i] as Paragraph & { contextualSpacing?: boolean };
    if (a.type !== 'paragraph' || b.type !== 'paragraph' || a.styleId !== b.styleId) continue;
    if (a.contextualSpacing) a.style = { ...a.style, spaceAfter: 0 };
    if (b.contextualSpacing) b.style = { ...b.style, spaceBefore: 0 };
  }
}

export { readBorder };
