/**
 * PowerPoint 97–2003 presentations (.ppt, MS-PPT with MS-ODRAW drawings) → our Presentation model,
 * so the slide renderer, slideshow, search and citations work as they do for .pptx.
 *
 * The "Current User" stream points at the newest UserEditAtom in the "PowerPoint Document" stream;
 * the chain of edits gives the persist directory (object id → offset), and through it the
 * document, its slides, masters and notes. Viewing only: nothing here writes the format.
 */
import { unzlibSync } from 'fflate';
import { readCfb, type Cfb } from '../cfb/reader';
import { isMetafileMime, metafileToSvgBytes } from '../metafile';
import { safeHref } from '../links';
import { presetGeometry } from '../drawingml/geometry';
import type { Box, GeometryPath, Line, LineEnd, PictureElement, Presentation, ShapeElement, ShapeFill, Slide, SlideElement, TextBody } from '../pptx/types';
import { checkLength, LegacyReadError, Problems } from '../legacy/reader';
import { child, childrenOf, childrenOfType, Cursor, isContainer, latin1, recordAt, strict, utf16, type Rec } from './records';
import { colorRef, fixed, flag, freeform, isWordArt, num, P, presetName, readProps, RT, signed, stringProp, type ColorEnv, type Props } from './escher';
import { buildParagraphs, readCharProps, readMasterStyle, readParaProps, readRuler, readStyleRuns, TextType, type LevelStyle, type TextEnv } from './text';
import { readTable } from './table';

/** Why a .ppt can't be shown: an older version or a password. */
export class PptUnsupportedError extends Error {
  override name = 'PptUnsupportedError';
  constructor(
    readonly reason: 'old-version' | 'encrypted',
    message: string,
  ) {
    super(message);
  }
}

const R = {
  document: 0x03e8,
  documentAtom: 0x03e9,
  slide: 0x03ee,
  slideAtom: 0x03ef,
  notes: 0x03f0,
  notesAtom: 0x03f1,
  environment: 0x03f2,
  slidePersistAtom: 0x03f3,
  mainMaster: 0x03f8,
  slideShowSlideInfo: 0x03f9,
  exObjList: 0x0409,
  drawingGroup: 0x040b,
  drawing: 0x040c,
  placeholderAtom: 0x0bc3,
  fontCollection: 0x07d5,
  colorScheme: 0x07f0,
  outlineTextRef: 0x0f9e,
  textHeader: 0x0f9f,
  textChars: 0x0fa0,
  styleTextProp: 0x0fa1,
  textMasterStyle: 0x0fa3,
  textCFException: 0x0fa4,
  textPFException: 0x0fa5,
  textRuler: 0x0fa6,
  textBytes: 0x0fa8,
  fontEntity: 0x0fb7,
  cString: 0x0fba,
  exHyperlinkAtom: 0x0fd3,
  exHyperlink: 0x0fd7,
  textInteractiveInfo: 0x0fdf,
  slideListWithText: 0x0ff0,
  interactiveInfo: 0x0ff2,
  interactiveInfoAtom: 0x0ff3,
  userEdit: 0x0ff5,
  currentUser: 0x0ff6,
  persistDirectory: 0x1772,
  cryptSession: 0x2f14,
} as const;

/** OEPlaceholderAtom placement ids (MS-PPT 2.13.21). */
const PH = { masterTitle: 1, masterBody: 2, masterCenterTitle: 3, masterSubTitle: 4, notesBody: 12, title: 13, body: 14, centerTitle: 15, subTitle: 16, verticalTitle: 17, verticalBody: 18 };
const TITLE_PH = new Set([PH.masterTitle, PH.masterCenterTitle, PH.title, PH.centerTitle, PH.verticalTitle]);

/** Where a slide's text came from: a TextHeaderAtom and the records after it. */
interface TextGroup {
  textType: number;
  records: Rec[];
}

interface ListEntry {
  persistId: number;
  slideId: number;
  texts: TextGroup[];
}

interface MasterInfo {
  rec: Rec;
  slideId: number;
  isMain: boolean;
  masterIdRef: number;
  flags: number;
  scheme: string[];
  texts: TextGroup[];
  styles: Map<number, LevelStyle[]>;
  /** Master placeholders' shape properties and anchors, by placement id. */
  placeholders: Map<number, { props: Props; anchor?: Rect }>;
}

interface Rect {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Slide-level context while walking one drawing. */
interface DrawContext {
  texts: TextGroup[];
  scheme: string[];
  env: TextEnv;
  /** Master placeholders whose properties slide placeholders take. */
  masterPh: Map<number, { props: Props; anchor?: Rect }>;
  /** Drawing a master: placeholders are templates, not drawn. */
  skipPlaceholders: boolean;
  inherited: boolean;
  /** Text of the title and notes placeholders, as they are met. */
  title?: string;
  notesText?: string[];
}

const DEFAULT_SCHEME = ['#ffffff', '#000000', '#808080', '#000000', '#bbe0e3', '#333399', '#009999', '#99cc00'];
const MAX_EDITS = 4096;

export function parsePpt(bytes: Uint8Array): Presentation {
  const cfb = readCfb(bytes);
  if (cfb.entries.some((e) => e.name === 'PP40')) throw new PptUnsupportedError('old-version', 'This is a PowerPoint 4 presentation; only PowerPoint 97 and later are supported.');
  const doc = cfb.stream('PowerPoint Document');
  if (!doc) throw new Error('This file has no PowerPoint Document stream.');
  return new PptReader(cfb, doc).read();
}

class PptReader {
  private readonly unsupported = new Set<string>();
  private readonly problems = new Problems();
  private readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();
  private persist = new Map<number, number>();
  private fonts: string[] = [];
  private defaultPara = {};
  private defaultChar = {};
  private defaultProps: Props = new Map();
  /** BStore entries: where each picture's blip is, 1-based by index. */
  private blips: Array<{ offset: number; type: number; embedded?: Rec } | undefined> = [];
  private blipCache = new Map<number, string | undefined>();
  private links = new Map<number, string>();
  private masters = new Map<number, MasterInfo>();
  private pictures: Uint8Array | undefined;

  constructor(
    private readonly cfb: Cfb,
    private readonly doc: Uint8Array,
  ) {}

  read(): Presentation {
    const docRec = this.loadPersistDirectory();
    const atom = child(docRec, R.documentAtom);
    const ac = atom ? Cursor.of(atom) : undefined;
    const width = ac ? ac.i32() / 6 : 960;
    const height = ac ? ac.i32() / 6 : 720;

    this.readEnvironment(child(docRec, R.environment));
    this.readDrawingGroup(child(docRec, R.drawingGroup));
    this.readLinks(child(docRec, R.exObjList));

    const lists = childrenOfType(docRec, R.slideListWithText);
    const listOf = (instance: number) => readSlideList(lists.find((l) => l.instance === instance));
    for (const m of listOf(1)) this.problems.guard('master', () => this.readMaster(m), undefined);

    const notesBySlide = new Map<number, string>();
    for (const n of listOf(2)) {
      const text = this.problems.guard('notes', () => this.readNotes(n), undefined);
      if (text) notesBySlide.set(text.slideIdRef, text.text);
    }

    const slides: Slide[] = [];
    for (const entry of listOf(0)) {
      const slide = this.problems.guard(`slide ${slides.length + 1}`, () => this.readSlide(entry, slides.length + 1, notesBySlide), undefined);
      if (slide) slides.push(slide);
    }
    if (this.problems.list.length) this.unsupported.add('parts of this file couldn’t be read');
    return { width: width > 0 ? width : 960, height: height > 0 ? height : 720, slides, media: this.media, unsupported: [...this.unsupported] };
  }

  // ---------- persist directory ----------

  private loadPersistDirectory(): Rec {
    const current = this.cfb.stream('Current User');
    let editOffset: number | undefined;
    if (current) {
      const r = recordAt(current, 0);
      if (r && r.type === R.currentUser && r.end - r.start >= 12) {
        const c = strict(r);
        const size = c.u32();
        const token = c.u32();
        editOffset = c.u32();
        if (token === 0xf3d1c4df) throw new PptUnsupportedError('encrypted', 'This presentation is password-protected; opening protected .ppt files isn’t supported yet.');
        if (size !== 0x14 || token !== 0xe391c05f) editOffset = undefined;
      }
    }
    // Without a usable Current User stream, take the last UserEditAtom in the document stream.
    if (editOffset === undefined || recordAt(this.doc, editOffset)?.type !== R.userEdit) editOffset = this.findLastUserEdit();
    if (editOffset === undefined) throw new PptUnsupportedError('old-version', 'This is a PowerPoint 95 (or older) presentation; only PowerPoint 97 and later are supported.');

    // Newest edit first; an id already set by a newer edit wins.
    let docPersistId: number | undefined;
    const seen = new Set<number>();
    for (let off = editOffset, n = 0; off > 0 || n === 0; n++) {
      if (seen.has(off) || n > MAX_EDITS) break;
      seen.add(off);
      const edit = recordAt(this.doc, off);
      if (!edit || edit.type !== R.userEdit || edit.end - edit.start < 28) {
        this.problems.add('edits', `No user edit record at ${off}`);
        break;
      }
      const c = strict(edit);
      c.skip(4); // lastSlideIdRef
      c.skip(4); // version, minor, major
      const lastEdit = c.u32();
      const dirOffset = c.u32();
      const docRef = c.u32();
      c.skip(8); // persistIdSeed, lastView, unused
      if (n === 0) {
        docPersistId = docRef;
        if (c.remaining >= 4 && c.u32() !== 0) throw new PptUnsupportedError('encrypted', 'This presentation is password-protected; opening protected .ppt files isn’t supported yet.');
      }
      this.problems.guard('persist directory', () => this.readPersistDirectory(dirOffset), undefined);
      if (lastEdit === 0 || lastEdit === off) break;
      off = lastEdit;
    }
    const docRec = docPersistId === undefined ? undefined : this.object(docPersistId, R.document);
    if (!docRec) throw new Error('The presentation’s document record is missing.');
    return docRec;
  }

  private findLastUserEdit(): number | undefined {
    let last: number | undefined;
    for (let off = 0; off + 8 <= this.doc.length;) {
      const r = recordAt(this.doc, off)!;
      if (r.type === R.userEdit) last = off;
      off = r.end;
    }
    return last;
  }

  private readPersistDirectory(offset: number): void {
    const dir = recordAt(this.doc, offset);
    if (!dir || dir.type !== R.persistDirectory) throw new LegacyReadError(`No persist directory at ${offset}`);
    readDirectory(dir, (id, at) => {
      if (!this.persist.has(id)) this.persist.set(id, at);
    });
  }

  private object(persistId: number, type?: number): Rec | undefined {
    const at = (map: Map<number, number>) => {
      const off = map.get(persistId);
      const r = off === undefined ? undefined : recordAt(this.doc, off);
      return r && (type === undefined || r.type === type) ? r : undefined;
    };
    return at(this.persist) ?? at(this.scannedPersist());
  }

  private scanned: Map<number, number> | undefined;

  /**
   * When the edit chain is damaged: every persist directory in the stream, in stream order, later
   * entries winning (saves append, so the last one written is the newest).
   */
  private scannedPersist(): Map<number, number> {
    if (this.scanned) return this.scanned;
    const map = new Map<number, number>();
    for (let off = 0; off + 8 <= this.doc.length;) {
      const r = recordAt(this.doc, off)!;
      if (r.type === R.persistDirectory) this.problems.guard('persist directory', () => readDirectory(r, (id, at) => map.set(id, at)), undefined);
      off = r.end;
    }
    this.scanned = map;
    return map;
  }

  // ---------- document-wide parts ----------

  private readEnvironment(env: Rec | undefined): void {
    for (const f of childrenOfType(child(env, R.fontCollection), R.fontEntity)) {
      const name = utf16(f.data.subarray(f.start, Math.min(f.end, f.start + 64)));
      this.fonts.push(name.split('\0')[0]!);
    }
    const cf = child(env, R.textCFException);
    if (cf) this.defaultChar = readCharProps(Cursor.of(cf));
    const pf = child(env, R.textPFException);
    if (pf) {
      const c = Cursor.of(pf);
      c.skip(2);
      this.defaultPara = readParaProps(c);
    }
  }

  private readDrawingGroup(group: Rec | undefined): void {
    const dgg = child(group, RT.dggContainer);
    const fopt = child(dgg, RT.fopt);
    if (fopt) readProps(fopt, this.defaultProps);
    for (const bse of childrenOfType(child(dgg, RT.bstoreContainer), RT.fbse)) this.problems.guard('picture store', () => this.readBse(bse), undefined);
  }

  /** OfficeArtFBSE (MS-ODRAW 2.2.32): where a picture's blip is. A broken entry keeps its place, so later indexes stay right. */
  private readBse(bse: Rec): void {
    this.blips.push(undefined);
    const c = strict(bse);
    const type = c.u8();
    c.skip(1 + 16 + 2 + 4 + 4); // btMacOS, uid, tag, size, cRef
    const offset = c.u32();
    c.skip(1);
    const nameLength = c.u8();
    c.skip(2 + nameLength);
    // A blip stored in the record itself rather than in the Pictures stream.
    const embedded = c.remaining >= 8 ? recordAt(bse.data, c.pos, bse.end) : undefined;
    this.blips[this.blips.length - 1] = { offset, type, embedded: embedded && embedded.type >= 0xf018 && embedded.type <= 0xf117 ? embedded : undefined };
  }

  private readLinks(list: Rec | undefined): void {
    for (const h of childrenOfType(list, R.exHyperlink)) {
      const atom = child(h, R.exHyperlinkAtom);
      if (!atom) continue;
      const id = Cursor.of(atom).u32();
      const str = (instance: number) => {
        const s = child(h, R.cString, instance);
        return s ? utf16(s.data.subarray(s.start, s.end)) : undefined;
      };
      const target = safeHref(str(1) ?? '');
      if (target) this.links.set(id, target);
    }
  }

  // ---------- masters, slides, notes ----------

  private readMaster(entry: ListEntry): void {
    const rec = this.object(entry.persistId);
    if (!rec || (rec.type !== R.mainMaster && rec.type !== R.slide)) return;
    const atom = child(rec, R.slideAtom);
    const ac = atom ? Cursor.of(atom) : undefined;
    ac?.skip(12);
    const masterIdRef = ac?.u32() ?? 0;
    ac?.skip(4);
    const flags = ac?.u16() ?? 0;
    const styles = new Map<number, LevelStyle[]>();
    for (const s of childrenOfType(rec, R.textMasterStyle)) styles.set(s.instance, readMasterStyle(s));
    const info: MasterInfo = {
      rec,
      slideId: entry.slideId,
      isMain: rec.type === R.mainMaster,
      masterIdRef,
      flags,
      scheme: readScheme(rec) ?? DEFAULT_SCHEME,
      texts: entry.texts,
      styles,
      placeholders: new Map(),
    };
    for (const sp of this.spContainers(rec)) {
      const ph = placeholderOf(sp);
      if (ph === undefined) continue;
      const props = this.shapeProps(sp);
      info.placeholders.set(ph, { props, anchor: anchorOf(sp) });
    }
    this.masters.set(entry.slideId, info);
  }

  /** The main master of a master (a title master points at one). */
  private mainOf(m: MasterInfo | undefined): MasterInfo | undefined {
    if (!m || m.isMain) return m;
    const main = this.masters.get(m.masterIdRef);
    return main?.isMain ? main : m;
  }

  private readNotes(entry: ListEntry): { slideIdRef: number; text: string } | undefined {
    const rec = this.object(entry.persistId, R.notes);
    if (!rec) return undefined;
    const atom = child(rec, R.notesAtom);
    if (!atom) return undefined;
    const slideIdRef = Cursor.of(atom).u32();
    const main = [...this.masters.values()].find((m) => m.isMain);
    const ctx: DrawContext = {
      texts: entry.texts,
      scheme: readScheme(rec) ?? main?.scheme ?? DEFAULT_SCHEME,
      env: this.textEnv(main?.scheme ?? DEFAULT_SCHEME, main?.styles ?? new Map(), 0),
      masterPh: new Map(),
      skipPlaceholders: false,
      inherited: false,
      notesText: [],
    };
    this.drawing(rec, ctx);
    const text = ctx.notesText!.join('\n').trim();
    return text ? { slideIdRef, text } : undefined;
  }

  private readSlide(entry: ListEntry, number: number, notesBySlide: Map<number, string>): Slide | undefined {
    const rec = this.object(entry.persistId, R.slide);
    if (!rec) {
      this.unsupported.add('some slides could not be read');
      return undefined;
    }
    const atom = child(rec, R.slideAtom);
    const ac = atom ? Cursor.of(atom) : undefined;
    ac?.skip(12);
    const masterIdRef = ac?.u32() ?? 0;
    ac?.skip(4);
    const flags = ac?.u16() ?? 0x7;
    const master = this.masters.get(masterIdRef) ?? [...this.masters.values()].find((m) => m.isMain);
    const main = this.mainOf(master);
    const scheme = (flags & 2 ? undefined : readScheme(rec)) ?? master?.scheme ?? DEFAULT_SCHEME;

    const info = child(rec, R.slideShowSlideInfo);
    let hidden = false;
    if (info) {
      const c = Cursor.of(info);
      c.skip(10);
      hidden = (c.u16() & 4) !== 0;
    }

    const env = this.textEnv(scheme, mergeStyles(main?.styles, master?.styles), number);
    const elements: SlideElement[] = [];
    // Master decorations first: the title master's, and the main master's if it shows them.
    const masterChain: MasterInfo[] = [];
    if (flags & 1 && master) {
      masterChain.push(master);
      if (!master.isMain && master.flags & 1 && main && main !== master) masterChain.unshift(main);
    }
    for (const m of masterChain) {
      const mctx: DrawContext = { texts: m.texts, scheme, env, masterPh: new Map(), skipPlaceholders: true, inherited: true };
      elements.push(...this.drawing(m.rec, mctx).elements);
    }
    const ctx: DrawContext = {
      texts: entry.texts,
      scheme,
      env,
      masterPh: new Map([...(main?.placeholders ?? []), ...(master?.placeholders ?? [])]),
      skipPlaceholders: false,
      inherited: false,
    };
    const own = this.drawing(rec, ctx);
    elements.push(...own.elements);

    // Background: the slide's own, or its master's.
    let background = flags & 4 ? undefined : own.background;
    for (const m of [master, main]) {
      if (background || !m) continue;
      background = this.drawing(m.rec, { ...ctx, scheme, skipPlaceholders: true, inherited: true }, true).background;
    }

    return {
      number,
      hidden,
      background: background ?? { type: 'solid', color: scheme[0] ?? '#ffffff' },
      elements,
      notes: notesBySlide.get(entry.slideId),
      title: ctx.title,
    };
  }

  private textEnv(scheme: string[], masterStyles: Map<number, LevelStyle[]>, slideNumber: number): TextEnv {
    return { scheme, fonts: this.fonts, masterStyles, defaultPara: this.defaultPara, defaultChar: this.defaultChar, slideNumber };
  }

  // ---------- drawings and shapes ----------

  private spContainers(rec: Rec): Rec[] {
    const dg = child(child(rec, R.drawing), RT.dgContainer);
    const out: Rec[] = [];
    const walk = (grp: Rec | undefined, depth: number) => {
      if (!grp || depth > 16) return;
      for (const r of childrenOf(grp)) {
        if (r.type === RT.spContainer) out.push(r);
        else if (r.type === RT.spgrContainer) walk(r, depth + 1);
      }
    };
    walk(child(dg, RT.spgrContainer), 0);
    return out;
  }

  /** Shapes of a slide, master or notes page; `backgroundOnly` reads just the background shape. */
  private drawing(rec: Rec, ctx: DrawContext, backgroundOnly = false): { elements: SlideElement[]; background?: ShapeFill } {
    const dg = child(child(rec, R.drawing), RT.dgContainer);
    if (!dg) return { elements: [] };
    let background: ShapeFill | undefined;
    const bg = childrenOfType(dg, RT.spContainer)[0];
    if (bg) {
      const props = this.shapeProps(bg);
      background = this.fill(props, { scheme: ctx.scheme });
      if (background.type === 'none') background = undefined;
    }
    if (backgroundOnly) return { elements: [], background };
    const spgr = child(dg, RT.spgrContainer);
    const elements = spgr ? this.group(spgr, ctx, undefined, 0) : [];
    return { elements, background };
  }

  /** The shapes of a group container; its first shape is the group itself. */
  private group(spgr: Rec, ctx: DrawContext, space: { rect: Rect; box: Box } | undefined, depth: number): SlideElement[] {
    if (depth > 16) return [];
    const out: SlideElement[] = [];
    const kids = childrenOf(spgr);
    for (let i = 1; i < kids.length; i++) {
      const k = kids[i]!;
      const el = this.problems.guard(
        'shape',
        () => (k.type === RT.spContainer ? this.shape(k, ctx, space) : k.type === RT.spgrContainer ? this.groupShape(k, ctx, space, depth) : undefined),
        undefined,
      );
      if (el) out.push(el);
    }
    return out;
  }

  private groupShape(spgr: Rec, ctx: DrawContext, space: { rect: Rect; box: Box } | undefined, depth: number): SlideElement | undefined {
    const head = childrenOf(spgr)[0];
    if (!head || head.type !== RT.spContainer) return undefined;
    const props = this.shapeProps(head);
    if (flag(props, P.groupBools, 1, false)) return undefined;
    const fsp = readFsp(head);
    const box = this.box(head, props, fsp, space);
    const fspgr = child(head, RT.fspgr);
    if (!box || !fspgr) return undefined;
    const c = Cursor.of(fspgr);
    const rect = { l: c.i32(), t: c.i32(), r: c.i32(), b: c.i32() };
    const inner = { rect, box: { ...box, x: 0, y: 0 } };
    const table = readTable(this.group(spgr, { ...ctx }, inner, depth + 1), props, box);
    if (table) return { ...table, ...ids(props, fsp) };
    const children = this.group(spgr, ctx, inner, depth + 1);
    return { type: 'group', ...box, ...ids(props, fsp), inherited: ctx.inherited || undefined, children };
  }

  /** Shape properties: the defaults, the document's defaults, then the shape's own tables. */
  private shapeProps(sp: Rec, base: Props = this.defaultProps): Props {
    const props: Props = new Map(base);
    for (const r of childrenOf(sp)) if (r.type === RT.fopt || r.type === RT.secondaryFopt || r.type === RT.tertiaryFopt) readProps(r, props);
    return props;
  }

  private box(sp: Rec, props: Props, fsp: { flags: number }, space: { rect: Rect; box: Box } | undefined, fallback?: Rect): Box | undefined {
    let rect: Rect | undefined;
    let px: (r: Rect) => { x: number; y: number; w: number; h: number };
    if (space) {
      const a = child(sp, RT.childAnchor);
      if (a) {
        const c = Cursor.of(a);
        rect = { l: c.i32(), t: c.i32(), r: c.i32(), b: c.i32() };
      }
      const sx = space.box.w / Math.max(1, space.rect.r - space.rect.l);
      const sy = space.box.h / Math.max(1, space.rect.b - space.rect.t);
      px = (r) => ({ x: (r.l - space.rect.l) * sx, y: (r.t - space.rect.t) * sy, w: (r.r - r.l) * sx, h: (r.b - r.t) * sy });
    } else {
      rect = anchorOf(sp);
      px = (r) => ({ x: r.l / 6, y: r.t / 6, w: (r.r - r.l) / 6, h: (r.b - r.t) / 6 });
    }
    rect ??= fallback;
    if (!rect) return undefined;
    let { x, y, w, h } = px(rect);
    const rotation = (((fixed(props, P.rotation) ?? 0) % 360) + 360) % 360;
    // From 45° to 135° and 225° to 315°, the anchor is the box turned a quarter, about its centre.
    if ((rotation >= 45 && rotation < 135) || (rotation >= 225 && rotation < 315)) {
      const cx = x + w / 2;
      const cy = y + h / 2;
      [w, h] = [h, w];
      x = cx - w / 2;
      y = cy - h / 2;
    }
    return { x, y, w: Math.max(0, w), h: Math.max(0, h), rotation, flipH: (fsp.flags & 0x40) !== 0, flipV: (fsp.flags & 0x80) !== 0 };
  }

  private shape(sp: Rec, ctx: DrawContext, space: { rect: Rect; box: Box } | undefined): SlideElement | undefined {
    const fsp = readFsp(sp);
    if (fsp.flags & 0x8 || fsp.flags & 0x400) return undefined; // deleted, background
    const ph = placeholderOf(sp);
    if (ph !== undefined && ctx.skipPlaceholders) return undefined;
    const masterPh = ph !== undefined ? ctx.masterPh.get(masterPlaceholderFor(ph, ctx.masterPh)) : undefined;
    // A slide placeholder takes what it doesn't set from its master placeholder.
    const props = this.shapeProps(sp, masterPh?.props);
    if (flag(props, P.groupBools, 1, false)) return undefined;
    const box = this.box(sp, props, fsp, space, masterPh?.anchor);
    if (!box) return undefined;
    const base = { ...box, ...ids(props, fsp), inherited: ctx.inherited || undefined };

    const text = this.text(sp, props, ctx, box);
    if (text && ph !== undefined) {
      const plain = text.body.paragraphs
        .map((p) => p.runs.map((r) => (r.isBreak ? '\n' : r.text)).join(''))
        .join('\n')
        .trim();
      if (TITLE_PH.has(ph) || text.textType === TextType.title || text.textType === TextType.centerTitle) ctx.title ??= plain || undefined;
      if (ph === PH.notesBody || text.textType === TextType.notes) ctx.notesText?.push(plain);
    } else if (text?.textType === TextType.notes) {
      ctx.notesText?.push(text.body.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n'));
    }

    const colors: ColorEnv = { scheme: ctx.scheme };
    // Pictures (and OLE objects, drawn as their preview picture).
    const pib = num(props, P.pib);
    if (pib && (fsp.type === 75 || fsp.type === 1 || fsp.type === 0 || fsp.flags & 0x10)) {
      const src = this.blip(pib);
      if (src) {
        const crop = (id: number) => Math.max(0, Math.min(0.99, fixed(props, id) ?? 0));
        const pic: PictureElement = {
          type: 'picture',
          ...base,
          src,
          alt: stringProp(props, P.description),
          crop: { l: crop(P.cropLeft), t: crop(P.cropTop), r: crop(P.cropRight), b: crop(P.cropBottom) },
          line: flag(props, P.lineBools, 3, false) && props.has(P.lineColor) ? this.line(props, colors) : undefined,
        };
        return pic;
      }
      if (fsp.flags & 0x10) return { type: 'placeholder', ...base, label: 'Embedded object' };
    }

    const fill = isWordArt(fsp.type) ? { type: 'none' as const } : this.fill(props, colors);
    colors.fill = fill.type === 'solid' ? fill.color : undefined;
    const line = isWordArt(fsp.type) ? undefined : this.line(props, colors);
    const path = this.geometry(fsp.type, props, box.w, box.h);
    const shadowOn = flag(props, P.shadowBools, 1, false);
    const el: ShapeElement = {
      type: 'shape',
      ...base,
      path,
      fill,
      line,
      shadow: shadowOn
        ? { color: colorRef(num(props, P.shadowColor), colors) ?? '#808080', blur: 0, dx: (signed(props, P.shadowOffsetX) ?? 25400) / 9525, dy: (signed(props, P.shadowOffsetY) ?? 25400) / 9525 }
        : undefined,
      text: text?.body,
      link: this.shapeLink(sp),
    };
    return el;
  }

  private geometry(type: number, props: Props, w: number, h: number): GeometryPath[] {
    // 0 is a freeform; 0xFFF (no type) with vertices is one too.
    if (type === 0 || (type === 0xfff && props.has(P.vertices))) return freeform(props, w, h) ?? presetGeometry('rect', w, h)!;
    const name = presetName(type);
    if (name === 'line' || type === 32) return [{ d: `M0 0 L${w} ${h}`, fill: false, stroke: true }];
    if (name) {
      const g = presetGeometry(name, w, h, adjustments(name, props));
      if (g) return g;
    }
    if (type && !isWordArt(type) && type !== 202 && type !== 1) this.unsupported.add('some shape outlines (drawn as rectangles)');
    return presetGeometry('rect', w, h)!;
  }

  private fill(props: Props, colors: ColorEnv): ShapeFill {
    if (!flag(props, P.fillBools, 4, true)) return { type: 'none' };
    const color = colorRef(num(props, P.fillColor) ?? 0xffffff, colors) ?? '#ffffff';
    const type = num(props, P.fillType) ?? 0;
    switch (type) {
      case 2:
      case 3: {
        const src = this.blip(num(props, P.fillBlip) ?? 0);
        if (src) return { type: 'image', src, mode: type === 2 ? 'tile' : 'stretch' };
        return { type: 'solid', color };
      }
      case 4:
      case 5:
      case 6:
      case 7:
      case 8: {
        const back = colorRef(num(props, P.fillBackColor) ?? 0xffffff, { ...colors, fill: color }) ?? '#ffffff';
        let stops = shadeColors(props, { ...colors, fill: color, fillBack: back });
        if (!stops) {
          const focus = signed(props, P.fillFocus) ?? 0;
          stops =
            Math.abs(focus) === 50
              ? [
                  { pos: 0, color: focus > 0 ? color : back },
                  { pos: 0.5, color: focus > 0 ? back : color },
                  { pos: 1, color: focus > 0 ? color : back },
                ]
              : focus === 100 || focus === -100
                ? [
                    { pos: 0, color: back },
                    { pos: 1, color },
                  ]
                : [
                    { pos: 0, color },
                    { pos: 1, color: back },
                  ];
        }
        const angle = fixed(props, P.fillAngle) ?? 0;
        return { type: 'gradient', stops, angle: (((180 - angle) % 360) + 360) % 360, radial: type === 5 || type === 6 };
      }
      case 9:
        return { type: 'none' };
      default:
        return { type: 'solid', color };
    }
  }

  private line(props: Props, colors: ColorEnv): Line | undefined {
    if (!flag(props, P.lineBools, 3, true)) return undefined;
    const color = colorRef(num(props, P.lineColor) ?? 0, colors) ?? '#000000';
    const width = Math.max(0.5, (num(props, P.lineWidth) ?? 9525) / 9525);
    const dash = DASHES[num(props, P.lineDashing) ?? 0]?.map((d) => d * width);
    const end = (id: number, widthId: number): LineEnd | undefined => {
      const kind = ARROWS[num(props, id) ?? 0];
      return kind ? { type: kind, size: 1 + (num(props, widthId) ?? 1) } : undefined;
    };
    const cap = num(props, P.lineCap);
    return { color, width, dash, cap: cap === 0 ? 'round' : cap === 1 ? 'square' : undefined, head: end(P.lineStartArrow, P.lineStartWidth), tail: end(P.lineEndArrow, P.lineEndWidth) };
  }

  private text(sp: Rec, props: Props, ctx: DrawContext, box: Box): { body: TextBody; textType: number } | undefined {
    const tb = child(sp, RT.clientTextbox);
    if (!tb) return undefined;
    let records = childrenOf(tb);
    const ref = records.find((r) => r.type === R.outlineTextRef);
    let textType: number = TextType.other;
    if (ref) {
      const group = ctx.texts[Cursor.of(ref).i32()];
      if (!group) return undefined;
      textType = group.textType;
      records = [...group.records, ...records.filter((r) => r.type === R.textRuler)];
    } else {
      const header = records.find((r) => r.type === R.textHeader);
      if (header) textType = Cursor.of(header).u32();
    }
    const chars = records.find((r) => r.type === R.textChars);
    const bytesAtom = records.find((r) => r.type === R.textBytes);
    const text = chars ? utf16(chars.data.subarray(chars.start, chars.end)) : bytesAtom ? latin1(bytesAtom.data.subarray(bytesAtom.start, bytesAtom.end)) : '';
    const runs = readStyleRuns(
      records.find((r) => r.type === R.styleTextProp),
      text.length,
    );
    const paragraphs = buildParagraphs(text, runs, textType, ctx.env, readRuler(records.find((r) => r.type === R.textRuler)));
    this.applyTextLinks(records, paragraphs, text);
    const emu = (id: number, d: number) => (signed(props, id) ?? d) / 9525;
    const anchor = num(props, P.anchorText) ?? 0;
    const flow = num(props, P.textFlow) ?? 0;
    const body: TextBody = {
      insets: { l: emu(P.textLeft, 91440), t: emu(P.textTop, 45720), r: emu(P.textRight, 91440), b: emu(P.textBottom, 45720) },
      anchor: anchor % 3 === 1 || anchor === 7 ? 'middle' : anchor % 3 === 2 || anchor === 8 ? 'bottom' : 'top',
      anchorCenter: anchor >= 3 && anchor <= 5,
      wrap: (num(props, P.wrapText) ?? 0) !== 2,
      vertical: flow === 1 || flow === 3 ? 'vert' : flow === 2 ? 'vert270' : flow === 5 ? 'stacked' : undefined,
      fontScale: 1,
      lineReduction: 0,
      columns: 1,
      paragraphs,
    };
    void box;
    return { body, textType };
  }

  /** Hyperlinks on text: an InteractiveInfo container followed by the character range it covers. */
  private applyTextLinks(records: Rec[], paragraphs: TextBody['paragraphs'], text: string): void {
    const ranges: Array<{ from: number; to: number; href: string }> = [];
    let pending: string | undefined;
    for (const r of records) {
      if (r.type === R.interactiveInfo) pending = this.linkOf(r);
      else if (r.type === R.textInteractiveInfo && pending) {
        const c = Cursor.of(r);
        ranges.push({ from: c.i32(), to: c.i32(), href: pending });
        pending = undefined;
      }
    }
    if (!ranges.length) return;
    // Paragraph runs are split per character run; find each run's offset by walking the text.
    let offset = 0;
    for (const p of paragraphs) {
      for (const run of p.runs) {
        if (run.isBreak) {
          offset++;
          continue;
        }
        const hit = ranges.find((g) => offset < g.to && offset + run.text.length > g.from);
        if (hit) run.link = hit.href;
        offset += run.text.length;
      }
      offset++;
    }
    void text;
  }

  private shapeLink(sp: Rec): string | undefined {
    const info = child(child(sp, RT.clientData), R.interactiveInfo);
    return info ? this.linkOf(info) : undefined;
  }

  private linkOf(info: Rec): string | undefined {
    const atom = child(info, R.interactiveInfoAtom);
    if (!atom) return undefined;
    const c = Cursor.of(atom);
    c.skip(4);
    const id = c.u32();
    const action = c.u8();
    // 4 = hyperlink.
    return action === 4 ? this.links.get(id) : undefined;
  }

  // ---------- pictures ----------

  /** The media path for a BStore picture (1-based), reading it from the Pictures stream once. */
  private blip(index: number): string | undefined {
    if (this.blipCache.has(index)) return this.blipCache.get(index);
    let src: string | undefined;
    try {
      src = this.loadBlip(index);
    } catch {
      src = undefined;
    }
    if (!src) this.unsupported.add('some pictures');
    this.blipCache.set(index, src);
    return src;
  }

  private loadBlip(index: number): string | undefined {
    const entry = this.blips[index - 1];
    if (!entry) return undefined;
    let rec = entry.embedded;
    if (!rec) {
      this.pictures ??= this.cfb.stream('Pictures') ?? new Uint8Array(0);
      rec = recordAt(this.pictures, entry.offset);
    }
    if (!rec) return undefined;
    const decoded = decodeBlip(rec);
    if (!decoded) return undefined;
    const ext = decoded.mime.split('/')[1]!.replace('x-', '');
    const path = `ppt/pictures/image${index}.${ext}`;
    this.media.set(path, decoded);
    if (isMetafileMime(decoded.mime)) {
      const svg = metafileToSvgBytes(decoded.bytes);
      if (!svg) return undefined;
      const svgPath = `${path}#svg`;
      this.media.set(svgPath, { bytes: svg, mime: 'image/svg+xml' });
      return svgPath;
    }
    return path;
  }
}

/** A blip record (MS-ODRAW 2.2.23–2.2.31) → image bytes a browser (or our metafile converter) reads. */
export function decodeBlip(rec: Rec): { bytes: Uint8Array; mime: string } | undefined {
  const twoUids = (instance: number, single: number) => (instance === single + 1 ? 32 : 16);
  const body = (skip: number) => rec.data.subarray(Math.min(rec.end, rec.start + skip), rec.end);
  switch (rec.type) {
    case 0xf01a: // EMF
    case 0xf01b: {
      // WMF: a metafile header and (usually) deflated data.
      const single = rec.type === 0xf01a ? 0x3d4 : 0x216;
      const c = new Cursor(rec.data, rec.start + twoUids(rec.instance, single), rec.end);
      const size = c.u32();
      c.skip(16 + 8);
      const saved = c.u32();
      const compression = c.u8();
      c.skip(1);
      const data = c.bytes(saved);
      // Claimed sizes far beyond the stream's are refused before allocating.
      // A claimed size far beyond what the stream could inflate to is refused before allocating.
      checkLength(size, Math.min(64 * 1024 * 1024, rec.data.length * 50), 'picture size');
      const bytes = compression === 0 ? unzlibSync(data, { out: new Uint8Array(size) }) : data.slice();
      if (rec.type === 0xf01a) return { bytes, mime: 'image/emf' };
      return { bytes: withPlaceableHeader(bytes, rec, twoUids(rec.instance, single)), mime: 'image/wmf' };
    }
    case 0xf01c:
      return undefined; // PICT (Mac)
    case 0xf01d:
    case 0xf02a:
      return { bytes: body(twoUids(rec.instance, rec.instance === 0x6e2 || rec.instance === 0x6e3 ? 0x6e2 : 0x46a) + 1).slice(), mime: 'image/jpeg' };
    case 0xf01e:
      return { bytes: body(twoUids(rec.instance, 0x6e0) + 1).slice(), mime: 'image/png' };
    case 0xf029:
      return { bytes: body(twoUids(rec.instance, 0x6e4) + 1).slice(), mime: 'image/tiff' };
    case 0xf01f: {
      const dib = body(twoUids(rec.instance, 0x7a8) + 1);
      return { bytes: dibToBmp(dib), mime: 'image/bmp' };
    }
    default:
      return undefined;
  }
}

/** WMF blips are stored without the placeable header; add one from the blip's bounds so the size is known. */
function withPlaceableHeader(wmf: Uint8Array, rec: Rec, uidBytes: number): Uint8Array {
  if (wmf.length >= 4 && wmf[0] === 0xd7 && wmf[1] === 0xcd && wmf[2] === 0xc6 && wmf[3] === 0x9a) return wmf;
  const c = new Cursor(rec.data, rec.start + uidBytes + 4, rec.end);
  const [l, t, r, b] = [c.i32(), c.i32(), c.i32(), c.i32()];
  const head = new Uint8Array(22);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x9ac6cdd7, true);
  v.setInt16(6, l, true);
  v.setInt16(8, t, true);
  v.setInt16(10, r, true);
  v.setInt16(12, b, true);
  v.setUint16(14, 1440, true);
  let sum = 0;
  for (let i = 0; i < 20; i += 2) sum ^= v.getUint16(i, true);
  v.setUint16(20, sum, true);
  const out = new Uint8Array(22 + wmf.length);
  out.set(head);
  out.set(wmf, 22);
  return out;
}

/** A device-independent bitmap → a .bmp file (adds the 14-byte file header). */
function dibToBmp(dib: Uint8Array): Uint8Array {
  const v = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = dib.length >= 4 ? v.getUint32(0, true) : 40;
  const bitCount = dib.length >= 16 ? v.getUint16(14, true) : 24;
  const clrUsed = dib.length >= 36 ? v.getUint32(32, true) : 0;
  const compression = dib.length >= 20 ? v.getUint32(16, true) : 0;
  const colors = clrUsed || (bitCount <= 8 ? 1 << bitCount : 0);
  const masks = compression === 3 && headerSize === 40 ? 12 : 0;
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + headerSize + masks + colors * 4, true);
  out.set(dib, 14);
  return out;
}

/** PersistDirectoryAtom (MS-PPT 2.3.6): runs of a 20-bit first id and a 12-bit count, then that many offsets. */
function readDirectory(dir: Rec, set: (id: number, offset: number) => void): void {
  const c = strict(dir);
  while (c.remaining >= 4) {
    const head = c.u32();
    const first = head & 0xfffff;
    const count = checkLength(head >>> 20, c.remaining / 4, 'persist directory entries');
    for (let i = 0; i < count; i++) set(first + i, c.u32());
  }
}

function readFsp(sp: Rec): { type: number; id: number; flags: number } {
  const r = child(sp, RT.fsp);
  if (!r) return { type: 0, id: 0, flags: 0 };
  const c = Cursor.of(r);
  return { type: r.instance, id: c.u32(), flags: c.u32() };
}

function ids(props: Props, fsp: { id: number }): Pick<Box, 'shapeId' | 'shapeName'> {
  return { shapeId: fsp.id ? String(fsp.id) : undefined, shapeName: stringProp(props, P.name) };
}

function anchorOf(sp: Rec): Rect | undefined {
  const a = child(sp, RT.clientAnchor);
  if (!a) return undefined;
  const c = Cursor.of(a);
  if (a.end - a.start >= 16) {
    const [t, l, r, b] = [c.i32(), c.i32(), c.i32(), c.i32()];
    return { l, t, r, b };
  }
  const [t, l, r, b] = [c.i16(), c.i16(), c.i16(), c.i16()];
  return { l, t, r, b };
}

function placeholderOf(sp: Rec): number | undefined {
  const atom = child(child(sp, RT.clientData), R.placeholderAtom);
  if (!atom) return undefined;
  const c = Cursor.of(atom);
  c.skip(4);
  return c.u8() || undefined;
}

/** The master placeholder a slide placeholder takes its look from. */
function masterPlaceholderFor(ph: number, masterPh: Map<number, unknown>): number {
  if (ph === PH.centerTitle && masterPh.has(PH.masterCenterTitle)) return PH.masterCenterTitle;
  if (ph === PH.subTitle && masterPh.has(PH.masterSubTitle)) return PH.masterSubTitle;
  if (TITLE_PH.has(ph)) return masterPh.has(PH.masterTitle) ? PH.masterTitle : PH.masterCenterTitle;
  if (ph >= PH.body && ph <= 26) return masterPh.has(PH.masterBody) ? PH.masterBody : PH.masterSubTitle;
  return ph;
}

/** The slide's current colour scheme (SlideSchemeColorSchemeAtom). */
function readScheme(rec: Rec): string[] | undefined {
  const atom = child(rec, R.colorScheme, 1);
  if (!atom) return undefined;
  const c = Cursor.of(atom);
  const out: string[] = [];
  for (let i = 0; i < 8 && c.has(4); i++) {
    const [r, g, b] = [c.u8(), c.u8(), c.u8()];
    c.skip(1);
    out.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  }
  return out.length === 8 ? out : undefined;
}

function mergeStyles(main: Map<number, LevelStyle[]> | undefined, own: Map<number, LevelStyle[]> | undefined): Map<number, LevelStyle[]> {
  const out = new Map(main ?? []);
  for (const [k, v] of own ?? []) if (v.length) out.set(k, v);
  return out;
}

/** SlideListWithTextContainer: each SlidePersistAtom and the text records that follow it. */
function readSlideList(list: Rec | undefined): ListEntry[] {
  const out: ListEntry[] = [];
  if (!list || !isContainer(list)) return out;
  let current: ListEntry | undefined;
  let group: TextGroup | undefined;
  for (const r of childrenOf(list)) {
    if (r.type === R.slidePersistAtom) {
      const c = Cursor.of(r);
      const persistId = c.u32();
      c.skip(8);
      const slideId = c.u32();
      current = { persistId, slideId, texts: [] };
      group = undefined;
      out.push(current);
    } else if (current && r.type === R.textHeader) {
      group = { textType: Cursor.of(r).u32(), records: [] };
      current.texts.push(group);
    } else if (group) {
      group.records.push(r);
    }
  }
  return out;
}

/** fillShadeColors: (colour, position) pairs. */
function shadeColors(props: Props, colors: ColorEnv): Array<{ pos: number; color: string }> | undefined {
  const b = props.get(P.fillShadeColors)?.complex;
  if (!b || b.length < 6) return undefined;
  const c = new Cursor(b, 0, b.length);
  const n = c.u16();
  c.skip(4);
  const out: Array<{ pos: number; color: string }> = [];
  for (let i = 0; i < n && c.has(8); i++) {
    const color = colorRef(c.u32(), colors);
    const pos = c.i32() / 65536;
    if (color) out.push({ pos: Math.max(0, Math.min(1, pos)), color });
  }
  return out.length >= 2 ? out : undefined;
}

const DASHES: Record<number, number[] | undefined> = {
  1: [4, 3],
  2: [1, 1],
  3: [4, 3, 1, 3],
  4: [4, 3, 1, 3, 1, 3],
  5: [1, 1],
  6: [3, 1],
  7: [8, 3],
  8: [8, 3, 1, 3],
  9: [8, 3, 1, 3, 1, 3],
  10: [3, 1, 1, 1],
};
const ARROWS: Record<number, LineEnd['type'] | undefined> = { 1: 'triangle', 2: 'stealth', 3: 'diamond', 4: 'oval', 5: 'arrow' };

/** The shape's first adjust value, in DrawingML's units, for the presets whose meaning matches. */
function adjustments(name: string, props: Props) {
  const v = signed(props, P.adjust);
  if (v === undefined) return undefined;
  let val: number | undefined;
  if (name === 'roundRect') val = Math.round((v / 21600) * 100000);
  else if (name === 'can' || name === 'cube' || name === 'bevel' || name === 'foldedCorner' || name === 'plaque' || name === 'frame') val = Math.round((v / 21600) * 100000);
  else if (name === 'hexagon' || name === 'octagon' || name === 'parallelogram' || name === 'trapezoid') val = Math.round((v / 21600) * 100000);
  if (val === undefined) return undefined;
  return { name: 'avLst', attrs: {}, children: [{ name: 'gd', attrs: { name: 'adj', fmla: `val ${val}` }, children: [] }] };
}
