import { OpcPackage } from '../ooxml/package';
import { isMetafileMime, metafileToSvgBytes } from '../metafile';
import { safeHref } from '../links';
import { attr, element, elements, localName, numAttr, relId, type XmlElement } from '../xml/parse';
import { DEFAULT_CLR_MAP, readClrMap, readColorScheme, resolveColor, type ColorContext } from '../drawingml/color';
import { emuPx, fillElement, readFill, readLine, readShadow } from '../drawingml/fill';
import { customGeometry, presetGeometry } from '../drawingml/geometry';
import { plainText, readTextBody, type TextContext, type ThemeFonts } from './text';
import { parseChartPart } from '../chart/parse';
import type {
  Box,
  ShapeFill,
  GeometryPath,
  Line,
  Presentation,
  Slide,
  SlideElement,
  SlideTableCell,
  TableCellBorder,
  TableElement,
  TextBody,
  PictureElement,
} from './types';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
  svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/emf', wmf: 'image/wmf',
};
/** Media formats browsers can play (WMV / WMA / AVI are listed so they can be reported). */
const MEDIA_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac',
  wmv: 'video/x-ms-wmv', avi: 'video/x-msvideo', wma: 'audio/x-ms-wma', mpg: 'video/mpeg', mpeg: 'video/mpeg',
};
const PLAYABLE = /^(video\/(mp4|quicktime|webm|ogg)|audio\/(mpeg|mp4|wav|ogg|aac|flac))$/;
const BROWSER_IMAGE = /^image\/(png|jpeg|gif|bmp|webp|svg\+xml)$/;

interface Theme {
  scheme: Record<string, string>;
  fonts: ThemeFonts;
  fillStyles: XmlElement[];
  lineStyles: XmlElement[];
  effectStyles: XmlElement[];
  bgFillStyles: XmlElement[];
}

interface Placeholder {
  type: string;
  idx?: string;
  sp: XmlElement;
}

interface MasterPart {
  path: string;
  doc: XmlElement;
  theme: Theme;
  clrMap: Record<string, string>;
  placeholders: Placeholder[];
  txStyles: { title?: XmlElement; body?: XmlElement; other?: XmlElement };
}

interface LayoutPart {
  path: string;
  doc: XmlElement;
  master: MasterPart;
  clrMap: Record<string, string>;
  placeholders: Placeholder[];
}

/** Context while walking one slide's shape tree. */
interface WalkContext {
  part: string;
  slideNumber: number;
  layout: LayoutPart;
  master: MasterPart;
  color: ColorContext;
  /** "placeholders" = this part's placeholders are layout/master templates: skip them. */
  skipPlaceholders: boolean;
  slidePaths: string[];
}

/** Normalise placeholder types for master lookup (ECMA-376 ST_PlaceholderType). */
function masterType(type: string): string {
  if (type === 'ctrTitle') return 'title';
  if (type === 'subTitle' || type === 'obj' || type === 'body') return 'body';
  return type;
}

function placeholderOf(el: XmlElement): { type: string; idx?: string } | undefined {
  const nv = elements(el).find((c) => /^nv(Sp|Pic|GraphicFrame|CxnSp|GrpSp)Pr$/.test(localName(c.name)));
  const ph = element(element(nv, 'nvPr'), 'ph');
  if (!ph) return undefined;
  return { type: attr(ph, 'type') ?? 'obj', idx: attr(ph, 'idx') };
}

/**
 * The shape's id and name from its `cNvPr` (for citations of a shape), unless already set. A shape
 * of a SmartArt drawing (`dsp:sp`) takes its `modelId` (a GUID such as `{6A0C…}`) instead: its
 * `cNvPr` id is usually 0 and could clash with the slide's own ids (C3E). An empty name is none.
 */
function withShapeIds(produced: SlideElement, el: XmlElement): SlideElement {
  let src = el;
  // mc:AlternateContent: the branch that was read.
  if (localName(el.name) === 'AlternateContent') {
    const branch = elements(el, 'Choice').find((c) => /\b(p14|a14|p15)\b/.test(attr(c, 'Requires') ?? '')) ?? element(el, 'Fallback');
    src = elements(branch)[0] ?? el;
  }
  const nv = elements(src).find((c) => /^nv(Sp|Pic|GraphicFrame|CxnSp|GrpSp)Pr$/.test(localName(c.name)));
  const cNvPr = element(nv, 'cNvPr');
  const id = attr(src, 'modelId') || attr(cNvPr, 'id');
  const name = attr(cNvPr, 'name') || undefined;
  if ((id === undefined || produced.shapeId !== undefined) && (name === undefined || produced.shapeName !== undefined)) return produced;
  return { ...produced, shapeId: produced.shapeId ?? id, shapeName: produced.shapeName ?? name };
}

function collectPlaceholders(doc: XmlElement | undefined): Placeholder[] {
  const tree = element(element(doc, 'cSld'), 'spTree');
  const out: Placeholder[] = [];
  for (const sp of elements(tree)) {
    const ph = placeholderOf(sp);
    if (ph) out.push({ ...ph, sp });
  }
  return out;
}

/** Transitions we can play; PowerPoint 2010+ effects fall back to the classic one stored beside them. */
const KNOWN_TRANSITIONS = new Set(['fade', 'push', 'wipe', 'cover', 'pull', 'split', 'zoom', 'cut', 'dissolve', 'randomBar', 'blinds', 'checker', 'circle', 'diamond', 'plus', 'wedge', 'wheel', 'strips', 'newsflash', 'random']);

function readTransition(doc: XmlElement): Slide['transition'] {
  let el = element(doc, 'transition');
  const alt = element(doc, 'AlternateContent');
  if (!el && alt) {
    // Prefer the Choice if it is a transition we know, else the Fallback.
    const choice = element(element(alt, 'Choice'), 'transition');
    const fallback = element(element(alt, 'Fallback'), 'transition');
    const known = (t?: XmlElement) => t && elements(t).some((c) => KNOWN_TRANSITIONS.has(localName(c.name)));
    el = known(choice) ? choice : (fallback ?? choice);
  }
  if (!el) return undefined;
  const effect = elements(el).find((c) => !['sndAc', 'extLst'].includes(localName(c.name)));
  const spd = attr(el, 'spd');
  const dur = Number(attr(el, 'dur'));
  const durationMs = Number.isFinite(dur) && dur > 0 ? dur : spd === 'slow' ? 1000 : spd === 'fast' ? 500 : 750;
  if (!effect) return { type: 'fade', durationMs };
  return { type: localName(effect.name), dir: attr(effect, 'dir') ?? attr(effect, 'orient'), durationMs };
}

export function parsePptx(bytes: Uint8Array): Presentation {
  return new PptxParser(bytes).parse();
}

/**
 * Shapes from a DrawingML shape tree in another kind of package: the pre-drawn copy of a SmartArt
 * diagram in Word (`word/diagrams/drawing1.xml`), shapes on an Excel sheet. Coordinates are relative
 * to the tree's frame; images are returned in `media` by package path.
 */
export function readShapeTree(pkg: OpcPackage, spTree: XmlElement, part: string, themePath?: string) {
  return new PptxParser(pkg).shapeTree(spTree, part, themePath);
}

class PptxParser {
  private readonly pkg: OpcPackage;
  private readonly presPath: string;
  private readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();
  private readonly unsupported = new Set<string>();
  private readonly masters = new Map<string, MasterPart>();
  private readonly layouts = new Map<string, LayoutPart>();
  private readonly themes = new Map<string, Theme>();
  private tableStyles?: Map<string, XmlElement>;
  private defaultTextStyle?: XmlElement;

  constructor(source: Uint8Array | OpcPackage) {
    this.pkg = source instanceof OpcPackage ? source : new OpcPackage(source);
    this.presPath = this.pkg.mainPart() ?? 'ppt/presentation.xml';
  }

  /** Walk a DrawingML shape tree that lives outside a presentation (see `readShapeTree`). */
  shapeTree(spTree: XmlElement, part: string, themePath: string | undefined): { elements: SlideElement[]; media: Map<string, { bytes: Uint8Array; mime: string }>; unsupported: string[] } {
    const empty: XmlElement = { name: 'empty', attrs: {}, children: [] };
    const theme = this.theme(themePath);
    const master: MasterPart = { path: part, doc: empty, theme, clrMap: DEFAULT_CLR_MAP, placeholders: [], txStyles: {} };
    const layout: LayoutPart = { path: part, doc: empty, master, clrMap: DEFAULT_CLR_MAP, placeholders: [] };
    const ctx: WalkContext = { part, slideNumber: 0, layout, master, color: { scheme: theme.scheme, clrMap: DEFAULT_CLR_MAP }, skipPlaceholders: false, slidePaths: [] };
    return { elements: this.tree(spTree, ctx), media: this.media, unsupported: [...this.unsupported] };
  }

  parse(): Presentation {
    const pres = this.pkg.xml(this.presPath);
    if (!pres) throw new Error('This file has no presentation part; it may not be a PowerPoint file.');
    const sldSz = element(pres, 'sldSz');
    const width = emuPx(numAttr(sldSz, 'cx') ?? 12192000);
    const height = emuPx(numAttr(sldSz, 'cy') ?? 6858000);
    this.defaultTextStyle = element(pres, 'defaultTextStyle');

    const rels = this.pkg.rels(this.presPath);
    const slidePaths = elements(element(pres, 'sldIdLst'), 'sldId')
      .map((s) => rels.get(relId(s) ?? '')?.target)
      .filter((p): p is string => !!p);

    const slides: Slide[] = [];
    slidePaths.forEach((path, i) => {
      try {
        slides.push(this.slide(path, i + 1, slidePaths));
      } catch (err) {
        this.unsupported.add(`slide ${i + 1} could not be read (${err instanceof Error ? err.message : String(err)})`);
        slides.push({ number: i + 1, hidden: false, elements: [] });
      }
    });
    return { width, height, slides, media: this.media, unsupported: [...this.unsupported] };
  }

  // ---------- theme / master / layout ----------

  private theme(path: string | undefined): Theme {
    const key = path ?? '';
    let t = this.themes.get(key);
    if (!t) {
      const doc = path ? this.pkg.xml(path) : undefined;
      const te = element(doc, 'themeElements');
      const fs = element(element(te, 'fontScheme'), 'majorFont');
      const fm = element(element(te, 'fontScheme'), 'minorFont');
      const fmt = element(te, 'fmtScheme');
      t = {
        scheme: readColorScheme(doc),
        fonts: { major: attr(element(fs, 'latin'), 'typeface') || 'Calibri Light', minor: attr(element(fm, 'latin'), 'typeface') || 'Calibri' },
        fillStyles: elements(element(fmt, 'fillStyleLst')),
        lineStyles: elements(element(fmt, 'lnStyleLst')),
        effectStyles: elements(element(fmt, 'effectStyleLst')),
        bgFillStyles: elements(element(fmt, 'bgFillStyleLst')),
      };
      this.themes.set(key, t);
    }
    return t;
  }

  private master(path: string): MasterPart {
    let m = this.masters.get(path);
    if (!m) {
      const doc = this.pkg.xml(path);
      if (!doc) throw new Error(`missing slide master ${path}`);
      const tx = element(doc, 'txStyles');
      m = {
        path,
        doc,
        theme: this.theme(this.pkg.relOfType(path, 'theme')?.target),
        clrMap: readClrMap(element(doc, 'clrMap'), DEFAULT_CLR_MAP),
        placeholders: collectPlaceholders(doc),
        txStyles: { title: element(tx, 'titleStyle'), body: element(tx, 'bodyStyle'), other: element(tx, 'otherStyle') },
      };
      this.masters.set(path, m);
    }
    return m;
  }

  private layout(path: string): LayoutPart {
    let l = this.layouts.get(path);
    if (!l) {
      const doc = this.pkg.xml(path);
      if (!doc) throw new Error(`missing slide layout ${path}`);
      const masterPath = this.pkg.relOfType(path, 'slideMaster')?.target;
      if (!masterPath) throw new Error(`layout ${path} has no master`);
      const master = this.master(masterPath);
      l = {
        path,
        doc,
        master,
        clrMap: readClrMap(element(element(doc, 'clrMapOvr'), 'overrideClrMapping'), master.clrMap),
        placeholders: collectPlaceholders(doc),
      };
      this.layouts.set(path, l);
    }
    return l;
  }

  private findPlaceholders(ph: { type: string; idx?: string }, layout: LayoutPart): { layoutPh?: XmlElement; masterPh?: XmlElement } {
    const byIdx = ph.idx !== undefined ? layout.placeholders.find((p) => p.idx === ph.idx) : undefined;
    const byType = layout.placeholders.find((p) => p.type === ph.type) ?? layout.placeholders.find((p) => masterType(p.type) === masterType(ph.type));
    const layoutPh = byIdx ?? byType;
    const type = masterType(layoutPh ? (placeholderOf(layoutPh.sp)?.type ?? ph.type) : ph.type);
    const masterPh = layout.master.placeholders.find((p) => masterType(p.type) === type);
    return { layoutPh: layoutPh?.sp, masterPh: masterPh?.sp };
  }

  // ---------- slides ----------

  private slide(path: string, number: number, slidePaths: string[]): Slide {
    const doc = this.pkg.xml(path);
    if (!doc) throw new Error('missing slide part');
    const layoutPath = this.pkg.relOfType(path, 'slideLayout')?.target;
    if (!layoutPath) throw new Error('slide has no layout');
    const layout = this.layout(layoutPath);
    const master = layout.master;
    const clrMap = readClrMap(element(element(doc, 'clrMapOvr'), 'overrideClrMapping'), layout.clrMap);
    const color: ColorContext = { scheme: master.theme.scheme, clrMap };

    const ctx = (part: string, skipPlaceholders: boolean): WalkContext => ({ part, slideNumber: number, layout, master, color, skipPlaceholders, slidePaths });
    const elementsOut: SlideElement[] = [];
    const showMaster = (d: XmlElement) => attr(d, 'showMasterSp') !== '0';
    const inherited = (list: SlideElement[]) => list.map((e) => ({ ...e, inherited: true }));
    if (showMaster(doc) && showMaster(layout.doc)) elementsOut.push(...inherited(this.tree(element(element(master.doc, 'cSld'), 'spTree'), ctx(master.path, true))));
    if (showMaster(doc)) elementsOut.push(...inherited(this.tree(element(element(layout.doc, 'cSld'), 'spTree'), ctx(layout.path, true))));
    elementsOut.push(...this.tree(element(element(doc, 'cSld'), 'spTree'), ctx(path, false)));

    const background = this.background(doc, path, color) ?? this.background(layout.doc, layout.path, color) ?? this.background(master.doc, master.path, color);

    const notesPath = this.pkg.relOfType(path, 'notesSlide')?.target;
    let notes: string | undefined;
    if (notesPath) {
      const notesDoc = this.pkg.xml(notesPath);
      const body = collectPlaceholders(notesDoc).find((p) => p.type === 'body');
      notes = plainText(element(body?.sp, 'txBody')) || undefined;
    }
    // The title placeholder's text names the slide (outline, thumbnails, slideshow).
    const titlePh = collectPlaceholders(doc).find((p) => p.type === 'title' || p.type === 'ctrTitle');
    const title = plainText(element(titlePh?.sp, 'txBody')).replace(/\s+/g, ' ').trim() || undefined;
    return { number, hidden: attr(doc, 'show') === '0', background, elements: elementsOut, notes, title, transition: readTransition(doc) };
  }

  private background(doc: XmlElement, part: string, color: ColorContext): ShapeFill | undefined {
    const bg = element(element(doc, 'cSld'), 'bg');
    if (!bg) return undefined;
    const bgPr = element(bg, 'bgPr');
    if (bgPr) return readFill(fillElement(bgPr), color, (id) => this.image(part, id));
    const ref = element(bg, 'bgRef');
    if (ref) return this.styleFill(ref, color, part);
    return undefined;
  }

  /** ShapeFill from a theme style reference (fillRef / bgRef idx), with the reference colour as phClr. */
  private styleFill(ref: XmlElement, color: ColorContext, part: string): ShapeFill | undefined {
    const idx = numAttr(ref, 'idx') ?? 0;
    if (idx === 0) return undefined;
    const theme = this.theme(this.pkg.relOfType(this.findMasterPath(part), 'theme')?.target);
    const list = idx >= 1000 ? theme.bgFillStyles : theme.fillStyles;
    const style = list[(idx >= 1000 ? idx - 1001 : idx - 1)];
    const phClr = resolveColor(ref, color);
    return readFill(style, { ...color, phClr }, (id) => this.image(part, id));
  }

  private findMasterPath(part: string): string {
    if (this.masters.has(part)) return part;
    const layout = this.layouts.get(part);
    if (layout) return layout.master.path;
    const layoutPath = this.pkg.relOfType(part, 'slideLayout')?.target;
    return layoutPath ? this.layout(layoutPath).master.path : part;
  }

  private image(part: string, relId: string): string | undefined {
    const rel = this.pkg.rels(part).get(relId);
    if (!rel || rel.external) return undefined;
    if (!this.media.has(rel.target)) {
      const bytes = this.pkg.bytes(rel.target);
      if (!bytes) return undefined;
      const ext = rel.target.split('.').pop()?.toLowerCase() ?? '';
      this.media.set(rel.target, { bytes, mime: MIME_BY_EXT[ext] ?? 'application/octet-stream' });
    }
    const mime = this.media.get(rel.target)!.mime;
    // EMF / WMF: drawn as SVG converted from the metafile.
    if (isMetafileMime(mime)) {
      const svgPath = `${rel.target}#svg`;
      if (!this.media.has(svgPath)) {
        const svg = metafileToSvgBytes(this.media.get(rel.target)!.bytes);
        if (svg) this.media.set(svgPath, { bytes: svg, mime: 'image/svg+xml' });
      }
      if (this.media.has(svgPath)) return svgPath;
      this.unsupported.add('some EMF/WMF images (EMF+ only)');
      return undefined;
    }
    if (!BROWSER_IMAGE.test(mime)) {
      this.unsupported.add(`${mime} images`);
      return undefined;
    }
    return rel.target;
  }

  private link(part: string, relId: string, slidePaths: string[]): string | undefined {
    const rel = this.pkg.rels(part).get(relId);
    if (!rel) return undefined;
    if (rel.external) return safeHref(rel.target);
    const i = slidePaths.indexOf(rel.target);
    return i >= 0 ? `#slide-${i + 1}` : undefined;
  }

  // ---------- shape tree ----------

  private tree(spTree: XmlElement | undefined, ctx: WalkContext): SlideElement[] {
    const out: SlideElement[] = [];
    for (const el of elements(spTree)) {
      const produced = this.element(el, ctx);
      if (produced) out.push(withShapeIds(produced, el));
    }
    return out;
  }

  private element(el: XmlElement, ctx: WalkContext): SlideElement | undefined {
    const tag = localName(el.name);
    if (ctx.skipPlaceholders && placeholderOf(el)) return undefined;
    switch (tag) {
      case 'sp':
      case 'cxnSp':
        return this.shape(el, ctx);
      case 'pic':
        return this.picture(el, ctx);
      case 'grpSp':
        return this.group(el, ctx);
      case 'graphicFrame':
        return this.graphicFrame(el, ctx);
      case 'AlternateContent': {
        const choice = elements(el, 'Choice').find((c) => /\b(p14|a14|p15)\b/.test(attr(c, 'Requires') ?? ''));
        const branch = choice ?? element(el, 'Fallback');
        const inner = elements(branch)[0];
        return inner ? this.element(inner, ctx) : undefined;
      }
      default:
        return undefined;
    }
  }

  /** Position from an xfrm, falling back to inherited placeholders. */
  private box(xfrms: Array<XmlElement | undefined>): Box | undefined {
    const xfrm = xfrms.find((x) => x && element(x, 'off') && element(x, 'ext'));
    if (!xfrm) return undefined;
    const off = element(xfrm, 'off');
    const ext = element(xfrm, 'ext');
    return {
      x: emuPx(numAttr(off, 'x')),
      y: emuPx(numAttr(off, 'y')),
      w: emuPx(numAttr(ext, 'cx')),
      h: emuPx(numAttr(ext, 'cy')),
      rotation: (numAttr(xfrm, 'rot') ?? 0) / 60000,
      flipH: attr(xfrm, 'flipH') === '1',
      flipV: attr(xfrm, 'flipV') === '1',
    };
  }

  private geometry(spPrs: Array<XmlElement | undefined>, w: number, h: number): GeometryPath[] {
    for (const spPr of spPrs) {
      const prst = element(spPr, 'prstGeom');
      if (prst) {
        const name = attr(prst, 'prst') ?? 'rect';
        const g = presetGeometry(name, w, h, element(prst, 'avLst'));
        if (g) return g;
        this.unsupported.add(`some shape types (drawn as rectangles)`);
        return presetGeometry('rect', w, h)!;
      }
      const cust = element(spPr, 'custGeom');
      if (cust) return customGeometry(cust, w, h);
    }
    return presetGeometry('rect', w, h)!;
  }

  private shape(sp: XmlElement, ctx: WalkContext): SlideElement | undefined {
    const ph = placeholderOf(sp);
    const { layoutPh, masterPh } = ph && !ctx.skipPlaceholders ? this.findPlaceholders(ph, ctx.layout) : {};
    const spPr = element(sp, 'spPr');
    const lSpPr = element(layoutPh, 'spPr');
    const mSpPr = element(masterPh, 'spPr');
    const box = this.box([element(spPr, 'xfrm'), element(lSpPr, 'xfrm'), element(mSpPr, 'xfrm')]);
    if (!box) return undefined;

    const style = element(sp, 'style');
    const imageOf = (id: string) => this.image(ctx.part, id);

    // ShapeFill: shape, then inherited placeholder, then the style reference.
    let fill: ShapeFill | undefined;
    for (const pr of [spPr, lSpPr, mSpPr]) {
      const f = fillElement(pr);
      if (f) {
        fill = readFill(f, ctx.color, imageOf);
        break;
      }
    }
    if (!fill && style) {
      const ref = element(style, 'fillRef');
      if (ref) fill = this.styleFill(ref, ctx.color, ctx.part);
    }

    let line: Line | undefined;
    if (style) {
      const ref = element(style, 'lnRef');
      const idx = numAttr(ref, 'idx') ?? 0;
      if (ref && idx > 0) {
        const theme = ctx.master.theme;
        line = readLine(theme.lineStyles[idx - 1], { ...ctx.color, phClr: resolveColor(ref, ctx.color) });
      }
    }
    for (const pr of [mSpPr, lSpPr, spPr]) {
      const ln = element(pr, 'ln');
      if (ln) line = readLine(ln, ctx.color, line);
    }

    const shadow = readShadow(element(spPr, 'effectLst'), ctx.color);
    const path = this.geometry([spPr, lSpPr, mSpPr], box.w, box.h);

    // Text: inherit list styles and body properties along the placeholder chain.
    const fontRef = element(style, 'fontRef');
    const textCtx: TextContext = {
      color: ctx.color,
      fonts: ctx.master.theme.fonts,
      defaultColor: (fontRef && resolveColor(fontRef, ctx.color)) || resolveColor({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [] }, ctx.color),
      defaultFont: fontRef ? (attr(fontRef, 'idx') === 'major' ? ctx.master.theme.fonts.major : ctx.master.theme.fonts.minor) : undefined,
      slideNumber: ctx.slideNumber,
      link: (id) => this.link(ctx.part, id, ctx.slidePaths),
    };
    const kind = ph ? masterType(ph.type) : 'other';
    const txStyle = kind === 'title' ? ctx.master.txStyles.title : kind === 'body' ? ctx.master.txStyles.body : ctx.master.txStyles.other;
    let text: TextBody | undefined = readTextBody(
      element(sp, 'txBody'),
      {
        lstStyles: [this.defaultTextStyle, txStyle, element(element(masterPh, 'txBody'), 'lstStyle'), element(element(layoutPh, 'txBody'), 'lstStyle')],
        bodyPrs: [element(element(masterPh, 'txBody'), 'bodyPr'), element(element(layoutPh, 'txBody'), 'bodyPr')],
      },
      textCtx,
    );
    if (text && !text.paragraphs.some((p) => p.runs.some((r) => r.text))) text = undefined;

    const linkId = relId(element(element(elements(sp).find((c) => localName(c.name).startsWith('nv')), 'cNvPr'), 'hlinkClick'));
    return {
      type: 'shape',
      ...box,
      name: attr(element(elements(sp)[0], 'cNvPr'), 'name'),
      path,
      fill: fill ?? { type: 'none' },
      line,
      shadow,
      text,
      link: linkId ? this.link(ctx.part, linkId, ctx.slidePaths) : undefined,
    };
  }

  private picture(pic: XmlElement, ctx: WalkContext): SlideElement | undefined {
    const ph = placeholderOf(pic);
    const { layoutPh, masterPh } = ph && !ctx.skipPlaceholders ? this.findPlaceholders(ph, ctx.layout) : {};
    const spPr = element(pic, 'spPr');
    const box = this.box([element(spPr, 'xfrm'), element(element(layoutPh, 'spPr'), 'xfrm'), element(element(masterPh, 'spPr'), 'xfrm')]);
    if (!box) return undefined;
    const blipFill = element(pic, 'blipFill');
    const src = this.image(ctx.part, attr(element(blipFill, 'blip'), 'embed') ?? '');
    const nv = element(pic, 'nvPicPr');
    const alt = attr(element(nv, 'cNvPr'), 'descr') || attr(element(nv, 'cNvPr'), 'name');
    if (!src) return { type: 'placeholder', ...box, label: 'Picture' };
    const rect = element(blipFill, 'srcRect');
    const pct = (n: string) => (numAttr(rect, n) ?? 0) / 100000;
    const prst = attr(element(spPr, 'prstGeom'), 'prst');
    return {
      type: 'picture',
      ...box,
      src,
      alt,
      media: this.pictureMedia(element(nv, 'nvPr'), ctx.part),
      crop: { l: pct('l'), t: pct('t'), r: pct('r'), b: pct('b') },
      line: readLine(element(spPr, 'ln'), ctx.color),
      path: prst && prst !== 'rect' ? this.geometry([spPr], box.w, box.h) : undefined,
    };
  }

  /**
   * Video / audio behind a picture: the embedded copy (p14:media r:embed) is preferred over the
   * a:videoFile / a:audioFile link, which may point outside the file.
   */
  private pictureMedia(nvPr: XmlElement | undefined, part: string): PictureElement['media'] {
    const video = element(nvPr, 'videoFile');
    const audio = element(nvPr, 'audioFile');
    if (!video && !audio) return undefined;
    const kind = video ? 'video' : 'audio';
    let p14: XmlElement | undefined;
    for (const ext of elements(element(nvPr, 'extLst'), 'ext')) p14 ??= element(ext, 'media');
    const rels = this.pkg.rels(part);
    const rel = rels.get(attr(p14, 'embed') ?? '') ?? rels.get(attr(video ?? audio, 'link') ?? '');
    if (!rel) return undefined;
    if (rel.external) {
      const url = /^https?:\/\//i.test(rel.target) ? rel.target : undefined;
      if (!url) this.unsupported.add('linked media files outside the presentation');
      return url ? { kind, url } : undefined;
    }
    const ext = rel.target.split('.').pop()?.toLowerCase() ?? '';
    const mime = MEDIA_BY_EXT[ext] ?? 'application/octet-stream';
    if (!PLAYABLE.test(mime)) {
      this.unsupported.add(`${ext.toUpperCase() || 'some'} media (browsers can't play it; poster frame shown)`);
      return undefined;
    }
    if (!this.media.has(rel.target)) {
      const bytes = this.pkg.bytes(rel.target);
      if (!bytes) return undefined;
      this.media.set(rel.target, { bytes, mime });
    }
    return { kind, src: rel.target, mime };
  }

  private group(grp: XmlElement, ctx: WalkContext): SlideElement | undefined {
    const xfrm = element(element(grp, 'grpSpPr'), 'xfrm');
    const box = this.box([xfrm]);
    if (!box) return undefined;
    const chOff = element(xfrm, 'chOff');
    const chExt = element(xfrm, 'chExt');
    const cx = emuPx(numAttr(chOff, 'x'));
    const cy = emuPx(numAttr(chOff, 'y'));
    const sx = chExt && numAttr(chExt, 'cx') ? box.w / emuPx(numAttr(chExt, 'cx')) : 1;
    const sy = chExt && numAttr(chExt, 'cy') ? box.h / emuPx(numAttr(chExt, 'cy')) : 1;
    // Children are positioned in the group's own coordinate space, mapped to the group box.
    const children = this.tree(grp, ctx).map((c) => mapBox(c, (b) => ({ ...b, x: (b.x - cx) * sx, y: (b.y - cy) * sy, w: b.w * sx, h: b.h * sy })));
    return { type: 'group', ...box, children };
  }

  private graphicFrame(frame: XmlElement, ctx: WalkContext): SlideElement | undefined {
    const ph = placeholderOf(frame);
    const { layoutPh } = ph && !ctx.skipPlaceholders ? this.findPlaceholders(ph, ctx.layout) : {};
    const box = this.box([element(frame, 'xfrm'), element(element(layoutPh, 'spPr'), 'xfrm')]);
    if (!box) return undefined;
    const data = element(element(frame, 'graphic'), 'graphicData');
    const uri = attr(data, 'uri') ?? '';
    if (uri.endsWith('/table')) return this.table(element(data, 'tbl'), box, ctx);
    if (uri.endsWith('/diagram')) {
      const drawing = this.diagramDrawing(data, ctx);
      if (drawing) return drawing(box);
      this.unsupported.add('SmartArt');
      return { type: 'placeholder', ...box, label: 'SmartArt' };
    }
    if (uri.endsWith('/chart')) {
      const rel = this.pkg.rels(ctx.part).get(relId(findDeep(data, 'chart')) ?? '');
      if (rel) {
        try {
          const chart = parseChartPart(this.pkg, rel.target, ctx.color);
          for (const u of chart.unsupported) this.unsupported.add(u);
          return { type: 'chart', ...box, chart };
        } catch {
          // Fall through to the placeholder.
        }
      }
      this.unsupported.add('some charts');
      return { type: 'placeholder', ...box, label: 'Chart' };
    }
    if (uri.includes('chartex')) {
      this.unsupported.add('Office 2016 chart types (waterfall, treemap, ...)');
      return { type: 'placeholder', ...box, label: 'Chart' };
    }
    // OLE objects usually carry a preview picture.
    const pic = elements(data).flatMap((c) => [c, ...elements(c)]).find((c) => localName(c.name) === 'pic');
    if (pic) {
      const p = this.picture(pic, ctx);
      if (p) return { ...p, ...box };
    }
    this.unsupported.add('embedded objects');
    return { type: 'placeholder', ...box, label: 'Embedded object' };
  }

  /** SmartArt: PowerPoint stores a pre-drawn copy of the diagram as ordinary shapes. */
  private diagramDrawing(data: XmlElement | undefined, ctx: WalkContext): ((box: Box) => SlideElement) | undefined {
    const relIds = element(data, 'relIds');
    const dataRel = this.pkg.rels(ctx.part).get(attr(relIds, 'dm') ?? '');
    const dataDoc = dataRel ? this.pkg.xml(dataRel.target) : undefined;
    const ext = dataDoc ? findDeep(dataDoc, 'dataModelExt') : undefined;
    const drawingRel = this.pkg.rels(ctx.part).get(attr(ext, 'relId') ?? '');
    const drawing = drawingRel ? this.pkg.xml(drawingRel.target) : undefined;
    const tree = element(drawing, 'spTree');
    if (!tree) return undefined;
    const children = this.tree(tree, { ...ctx, part: drawingRel!.target, skipPlaceholders: false });
    return (box) => ({ type: 'group', ...box, children });
  }

  private table(tbl: XmlElement | undefined, box: Box, ctx: WalkContext): TableElement {
    const tblPr = element(tbl, 'tblPr');
    const flag = (n: string) => attr(tblPr, n) === '1';
    const styleId = textOf(element(tblPr, 'tableStyleId'));
    const style = this.tableStyle(styleId);
    const columns = elements(element(tbl, 'tblGrid'), 'gridCol').map((g) => emuPx(numAttr(g, 'w')));
    const rowsXml = elements(tbl, 'tr');
    const textCtx: TextContext = {
      color: ctx.color,
      fonts: ctx.master.theme.fonts,
      defaultColor: resolveColor({ name: 'a:schemeClr', attrs: { val: 'tx1' }, children: [] }, ctx.color),
      slideNumber: ctx.slideNumber,
      link: (id) => this.link(ctx.part, id, ctx.slidePaths),
    };

    const rows = rowsXml.map((tr, r) => {
      const cells = elements(tr, 'tc').map((tc, c): SlideTableCell | null => {
        if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') return null;
        const parts: XmlElement[] = [];
        const add = (name: string) => {
          const p = element(style, name);
          if (p) parts.push(p);
        };
        add('wholeTbl');
        if (flag('bandRow') && !(flag('firstRow') && r === 0) && !(flag('lastRow') && r === rowsXml.length - 1)) add(((r - (flag('firstRow') ? 1 : 0)) % 2 === 0) ? 'band1H' : 'band2H');
        if (flag('bandCol')) add(c % 2 === 0 ? 'band1V' : 'band2V');
        if (flag('firstCol') && c === 0) add('firstCol');
        if (flag('lastCol') && c === columns.length - 1) add('lastCol');
        if (flag('firstRow') && r === 0) add('firstRow');
        if (flag('lastRow') && r === rowsXml.length - 1) add('lastRow');

        let fill: ShapeFill | undefined;
        const borders: SlideTableCell['borders'] = {};
        let bold: boolean | undefined;
        let textColor: string | undefined;
        for (const part of parts) {
          const tcStyle = element(part, 'tcStyle');
          const f = element(tcStyle, 'fill');
          const fe = fillElement(f) ?? element(f, 'fillRef');
          if (fe) fill = localName(fe.name) === 'fillRef' ? this.styleFill(fe, ctx.color, ctx.part) : readFill(fe, ctx.color);
          const bdr = element(tcStyle, 'tcBdr');
          const edge = (name: string) => tableBorder(element(element(bdr, name), 'ln'), ctx.color);
          const isTop = r === 0;
          const isBottom = r === rowsXml.length - 1;
          const isLeft = c === 0;
          const isRight = c === columns.length - 1;
          borders.t = (isTop ? edge('top') : edge('insideH')) ?? borders.t;
          borders.b = (isBottom ? edge('bottom') : edge('insideH')) ?? borders.b;
          borders.l = (isLeft ? edge('left') : edge('insideV')) ?? borders.l;
          borders.r = (isRight ? edge('right') : edge('insideV')) ?? borders.r;
          const tx = element(part, 'tcTxStyle');
          if (tx) {
            if (attr(tx, 'b') !== undefined) bold = attr(tx, 'b') === 'on';
            textColor = resolveColor(tx, ctx.color) ?? resolveColor(element(tx, 'fontRef'), ctx.color) ?? textColor;
          }
        }
        const tcPr = element(tc, 'tcPr');
        const direct = fillElement(tcPr);
        if (direct) fill = readFill(direct, ctx.color);
        for (const [k, name] of [['l', 'lnL'], ['r', 'lnR'], ['t', 'lnT'], ['b', 'lnB']] as const) {
          const ln = element(tcPr, name);
          if (ln) borders[k] = tableBorder(ln, ctx.color);
        }
        const margin = (n: string, def: number) => (attr(tcPr, n) !== undefined ? emuPx(numAttr(tcPr, n)) : def);
        const anchor = attr(tcPr, 'anchor');
        const bodyPr: XmlElement = {
          name: 'a:bodyPr',
          attrs: {
            lIns: String(margin('marL', 9.6) * 9525),
            rIns: String(margin('marR', 9.6) * 9525),
            tIns: String(margin('marT', 4.8) * 9525),
            bIns: String(margin('marB', 4.8) * 9525),
            ...(anchor ? { anchor } : {}),
          },
          children: [],
        };
        // The table style's text formatting sits above the default text styles, below direct formatting.
        const styleLst = tableTextStyle(bold, textColor);
        const text =
          readTextBody(element(tc, 'txBody'), { lstStyles: [this.defaultTextStyle, ctx.master.txStyles.other, styleLst], bodyPrs: [bodyPr] }, textCtx) ??
          readTextBody({ name: 'a:txBody', attrs: {}, children: [] }, { lstStyles: [], bodyPrs: [bodyPr] }, textCtx)!;
        return {
          text,
          fill,
          borders,
          colSpan: numAttr(tc, 'gridSpan') ?? 1,
          rowSpan: numAttr(tc, 'rowSpan') ?? 1,
        };
      });
      return { height: emuPx(numAttr(tr, 'h')), cells };
    });
    return { type: 'table', ...box, columns, rows };
  }

  /** Table style by id from ppt/tableStyles.xml, or PowerPoint's default style. */
  private tableStyle(id: string | undefined): XmlElement | undefined {
    if (!this.tableStyles) {
      this.tableStyles = new Map();
      const rel = this.pkg.relOfType(this.presPath, 'tableStyles');
      const doc = rel ? this.pkg.xml(rel.target) : undefined;
      for (const s of elements(doc, 'tblStyle')) this.tableStyles.set(attr(s, 'styleId') ?? '', s);
    }
    return (id && this.tableStyles.get(id)) || (id === undefined ? undefined : DEFAULT_TABLE_STYLE);
  }
}

function textOf(el: XmlElement | undefined): string | undefined {
  if (!el) return undefined;
  return el.children.filter((c): c is string => typeof c === 'string').join('').trim() || undefined;
}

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

/** A synthetic a:lstStyle carrying a table style's bold / colour for every level. */
function tableTextStyle(bold: boolean | undefined, color: string | undefined): XmlElement | undefined {
  if (bold === undefined && !color) return undefined;
  const hex = color?.startsWith('#') ? color.slice(1) : undefined;
  const defRPr: XmlElement = {
    name: 'a:defRPr',
    attrs: bold === undefined ? {} : { b: bold ? '1' : '0' },
    children: hex ? [{ name: 'a:solidFill', attrs: {}, children: [{ name: 'a:srgbClr', attrs: { val: hex }, children: [] }] }] : [],
  };
  return { name: 'a:lstStyle', attrs: {}, children: Array.from({ length: 9 }, (_, i) => ({ name: `a:lvl${i + 1}pPr`, attrs: {}, children: [defRPr] })) };
}

function tableBorder(ln: XmlElement | undefined, color: ColorContext): TableCellBorder | undefined {
  if (!ln) return undefined;
  const l = readLine(ln, color);
  return l ? { color: l.color, width: l.width } : { color: 'transparent', width: 0 };
}

function mapBox<T extends SlideElement>(el: T, f: (b: Box) => Box): T {
  const b = f(el);
  if (el.type === 'shape') {
    // Geometry was computed for the unscaled size; scale the path to the new box.
    const sx = el.w ? b.w / el.w : 1;
    const sy = el.h ? b.h / el.h : 1;
    if (sx !== 1 || sy !== 1) {
      return { ...el, ...b, path: el.path.map((p) => ({ ...p, d: scalePath(p.d, sx, sy) })) };
    }
  }
  return { ...el, ...b };
}

/** Scale absolute SVG path data (M/L/C/Q/A/Z with absolute coordinates only, as we generate). */
function scalePath(d: string, sx: number, sy: number): string {
  return d.replace(/([MLCQA])([^MLCQAZ]*)/g, (_, cmd: string, args: string) => {
    const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (cmd === 'A') {
      const out: number[] = [];
      for (let i = 0; i + 6 < n.length + 1; i += 7) out.push(n[i]! * sx, n[i + 1]! * sy, n[i + 2]!, n[i + 3]!, n[i + 4]!, n[i + 5]! * sx, n[i + 6]! * sy);
      return `A${out.map((v) => Math.round(v * 100) / 100).join(' ')} `;
    }
    return `${cmd}${n.map((v, i) => Math.round((i % 2 === 0 ? v * sx : v * sy) * 100) / 100).join(' ')} `;
  });
}

/** PowerPoint's default table style (Medium Style 2 – Accent 1), used when tableStyles.xml lacks it. */
const DEFAULT_TABLE_STYLE: XmlElement = (() => {
  const el = (name: string, attrs: Record<string, string> = {}, children: XmlElement[] = []): XmlElement => ({ name, attrs, children });
  const solid = (val: string, mods: XmlElement[] = []) => el('a:solidFill', {}, [el('a:schemeClr', { val }, mods)]);
  const white = el('a:ln', { w: '12700' }, [solid('lt1')]);
  const bdr = el('a:tcBdr', {}, ['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((n) => el(`a:${n}`, {}, [white])));
  return el('a:tblStyle', { styleId: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' }, [
    el('a:wholeTbl', {}, [el('a:tcTxStyle', {}, [el('a:schemeClr', { val: 'dk1' })]), el('a:tcStyle', {}, [bdr, el('a:fill', {}, [solid('accent1', [el('a:tint', { val: '20000' })])])])]),
    el('a:band1H', {}, [el('a:tcStyle', {}, [el('a:fill', {}, [solid('accent1', [el('a:tint', { val: '40000' })])])])]),
    el('a:firstRow', {}, [el('a:tcTxStyle', { b: 'on' }, [el('a:schemeClr', { val: 'lt1' })]), el('a:tcStyle', {}, [el('a:fill', {}, [solid('accent1')])])]),
    el('a:lastRow', {}, [el('a:tcTxStyle', { b: 'on' }, [el('a:schemeClr', { val: 'lt1' })]), el('a:tcStyle', {}, [el('a:fill', {}, [solid('accent1')])])]),
    el('a:firstCol', {}, [el('a:tcTxStyle', { b: 'on' }, [el('a:schemeClr', { val: 'lt1' })]), el('a:tcStyle', {}, [el('a:fill', {}, [solid('accent1')])])]),
  ]);
})();
