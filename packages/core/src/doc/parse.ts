/**
 * Word 97–2003 (.doc, MS-DOC) read into the Word document model (`DocxDocument`), so the Word
 * renderer, pagination, search, `extractText` and citations work as they do for .docx.
 *
 * The text comes through the piece table, so fast-saved files read in their current state. Each
 * part (styles, lists, sections, notes, comments, pictures…) is read on its own: one that can't be
 * read is left out and named in `unsupported`, and the rest still shows (spec L-3).
 */
import { readCfb } from '../cfb/reader';
import type { Block, BorderLine, Borders, DocxComment, DocxDocument, DocxNote, DocxSection, HeaderFooterSet, Inline, PageSetup, Paragraph, RunStyle, Table, TableCell, TableRow } from '../docx/types';
import { mapSymbolChar } from '../docx/numbering';
import { inspectWord } from '../legacy/inspect';
import { ByteReader, LegacyReadError, Problems } from '../legacy/reader';
import { decodeCp1252, decodeUtf16le } from '../legacy/strings';
import { FC, readFib, readPlc, tablePart, type Fib } from './fib';
import { Lists } from './lists';
import { displayable, readDrawing, readInlinePicture, type Blip, type Drawing } from './pictures';
import { applyChp, applyPap, applySep, defaultSep, paragraphStyle, px, readBrc, readBrc80, readShd, readShd80, runStyle, type ChpState, type PapState, type SepState } from './props';
import { op16, op8, opI16, sprms } from './sprm';
import { readFonts, readStyleSheet, type StyleSheet } from './styles';
import { fcOf, pieceAt, readClx, readFkpRuns, runAt, type PieceTable, type Run } from './text';

/** Thrown for .doc files this parser doesn't open: older versions and encrypted files. */
export class DocNotSupportedError extends Error {
  constructor(
    message: string,
    readonly reason: 'version' | 'encrypted',
  ) {
    super(message);
    this.name = 'DocNotSupportedError';
  }
}

export function parseDoc(bytes: Uint8Array): DocxDocument {
  const cfb = readCfb(bytes);
  const word = cfb.streamAt('WordDocument');
  if (!word) throw new Error('This file has no WordDocument stream, so it is not a Word document.');
  const info = inspectWord(word);
  if (info.unsupportedVersion) throw new DocNotSupportedError(`This is a ${info.unsupportedVersion} document; only Word 97 and later are supported.`, 'version');
  if (info.encrypted) throw new DocNotSupportedError("This document is password-protected; opening protected .doc files isn't supported yet.", 'encrypted');
  const fib = readFib(word);
  const table = cfb.streamAt(fib.fWhichTblStm ? '1Table' : '0Table');
  if (!table) throw new Error(`The document's table stream (${fib.fWhichTblStm ? '1Table' : '0Table'}) is missing.`);
  return new DocReader(word, table, cfb.streamAt('Data') ?? new Uint8Array(0), fib).read();
}

// Special characters (MS-DOC 2.8.25 and the character list in 2.4.x).
const PARA = 0x0d;
const CELL = 0x07;
const SECTION = 0x0c;
const FIELD_BEGIN = 0x13;
const FIELD_SEP = 0x14;
const FIELD_END = 0x15;

/** One paragraph's worth of characters, ending in its mark. */
interface Unit {
  cpStart: number;
  /** Exclusive; the last character is the mark. */
  cpEnd: number;
  mark: number;
  pap: PapState;
  markChp: ChpState;
}

interface Seg {
  cpStart: number;
  cpEnd: number;
  chp: ChpState;
}

interface OpenField {
  instr: string;
  phase: 'instr' | 'result';
  kind?: 'link' | 'page' | 'pages' | 'hidden';
  href?: string;
  /** The link's inlines so far (in the current paragraph). */
  children?: Inline[];
}

type StoryKind = 'main' | 'footnote' | 'endnote' | 'header' | 'comment';

class DocReader {
  private readonly problems = new Problems();
  private readonly unsupported = new Set<string>();
  private readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();
  private readonly blipPaths = new Map<Blip, string>();
  private pt!: PieceTable;
  private styles!: StyleSheet;
  private fonts: string[] = [];
  private lists = new Lists(undefined, undefined);
  private chpRuns: Run[] = [];
  private papRuns: Run[] = [];
  private drawing: Drawing = { blip: () => undefined, shapePicture: () => undefined };
  private text = '';
  private readonly chpCache = new Map<string, ChpState>();
  private readonly anchorsAt = new Map<number, string[]>();
  private readonly noteLabels = new Map<number, { kind: 'footnote' | 'endnote'; label: string }>();
  private readonly commentAt = new Map<number, string>();
  private readonly spas = new Map<number, { spid: number; width: number; height: number; wrap: number; left: number }>();
  private readonly notes: DocxNote[] = [];
  private readonly comments: DocxComment[] = [];
  private fields: OpenField[] = [];
  /** Paragraphs that drop their spacing next to others of the same style. */
  private readonly contextual = new WeakSet<Paragraph>();
  /** The label of the note being read, printed by its own reference mark. */
  private noteLabel?: string;
  private facingPages = false;
  private defaultTab = 48;
  /** Section end CPs, so a section mark ends its paragraph. */
  private sectionEnds = new Set<number>();

  constructor(
    private readonly word: Uint8Array,
    private readonly table: Uint8Array,
    private readonly data: Uint8Array,
    private readonly fib: Fib,
  ) {}

  private part<T>(name: string, run: () => T, fallback: T): T {
    return this.problems.guard(name, run, fallback);
  }

  private tablePart(index: number) {
    return tablePart(this.table, this.fib, index);
  }

  read(): DocxDocument {
    const clx = this.tablePart(FC.clx);
    if (!clx) throw new LegacyReadError('The document has no piece table.');
    this.pt = readClx(clx);
    const f = this.fib;
    const total = f.ccpText + f.ccpFtn + f.ccpHdd + f.ccpMcr + f.ccpAtn + f.ccpEdn + f.ccpTxbx + f.ccpHdrTxbx;
    const end = Math.max(total + (total > f.ccpText ? 1 : 0), this.pt.pieces.at(-1)?.cpEnd ?? 0);
    this.text = this.chars(0, Math.min(end, 64 << 20));

    this.fonts = this.part('font table', () => readFonts(this.tablePart(FC.sttbfFfn)), []);
    this.styles = this.part(
      'styles',
      () => readStyleSheet(this.tablePart(FC.stshf), (ftcs) => ftcs[0] ?? 0),
      readStyleSheet(undefined, () => 0),
    );
    this.lists = this.part('lists', () => this.readLists(), this.lists);
    this.chpRuns = this.part('character properties', () => readFkpRuns(this.word, this.tablePart(FC.plcfBteChpx), 'chpx'), []);
    this.papRuns = this.part('paragraph properties', () => readFkpRuns(this.word, this.tablePart(FC.plcfBtePapx), 'papx'), []);
    this.drawing = this.part('drawings', () => readDrawing(this.tablePart(FC.dggInfo), this.word), this.drawing);
    this.part('document settings', () => this.readDop(), undefined);
    this.part('bookmarks', () => this.readBookmarks(), undefined);
    this.part('floating pictures', () => this.readSpas(), undefined);
    if (f.ccpTxbx > 0) this.unsupported.add('text boxes');

    const sections = this.part('sections', () => this.readSections(), [] as Array<{ cpStart: number; cpEnd: number; sep: SepState }>);
    const ranges = sections.length ? sections : [{ cpStart: 0, cpEnd: f.ccpText, sep: defaultSep() }];
    for (const s of ranges) this.sectionEnds.add(s.cpEnd);

    // Notes and comments first, so their references in the text know their labels.
    this.part('footnotes', () => this.readNotes('footnote'), undefined);
    this.part('endnotes', () => this.readNotes('endnote'), undefined);
    this.part('comments', () => this.readComments(), undefined);
    const headers = this.part('headers and footers', () => this.readHeaders(ranges.length), [] as Array<{ headers: HeaderFooterSet; footers: HeaderFooterSet }>);

    const units = this.units(0, f.ccpText, 'main');
    const out: DocxSection[] = ranges.map((s, i) => ({
      page: this.pageSetup(s.sep),
      blocks: this.blocks(
        units.filter((u) => u.cpStart >= s.cpStart && u.cpStart < s.cpEnd),
        'main',
      ),
      headers: headers[i]?.headers ?? {},
      footers: headers[i]?.footers ?? {},
      titlePage: s.sep.titlePage,
      startsNewPage: i === 0 || s.sep.bkc !== 0,
    }));
    if (!out.some((s) => s.blocks.length)) out[0]!.blocks.push(this.emptyParagraph());

    const unread = this.problems.list.map((p) => p.part);
    if (unread.length) this.unsupported.add(`parts of this file that couldn't be read (${[...new Set(unread)].join(', ')})`);
    return { sections: out, notes: this.notes, comments: this.comments, media: this.media, defaultTabStop: this.defaultTab, unsupported: [...this.unsupported] };
  }

  /** The characters of a CP range, one per CP (missing ones are NUL). */
  private chars(cpStart: number, cpEnd: number): string {
    const parts: string[] = [];
    let cp = cpStart;
    for (const p of this.pt.pieces) {
      const a = Math.max(cpStart, p.cpStart);
      const b = Math.min(cpEnd, p.cpEnd);
      if (a >= b) continue;
      if (a > cp) parts.push('\0'.repeat(a - cp));
      const width = p.compressed ? 1 : 2;
      const from = fcOf(p, a);
      const to = Math.min(this.word.length, p.fc + (b - p.cpStart) * width);
      const bytes = from < to ? this.word.subarray(from, to) : new Uint8Array(0);
      let s = p.compressed ? decodeCp1252(bytes) : decodeUtf16le(bytes);
      if (s.length < b - a) s += '\0'.repeat(b - a - s.length);
      parts.push(s);
      cp = b;
    }
    if (cp < cpEnd) parts.push('\0'.repeat(cpEnd - cp));
    return parts.join('');
  }

  private code(cp: number): number {
    return this.text.charCodeAt(cp) || 0;
  }

  // ---- settings, bookmarks, anchors ----

  /** The list definitions are followed by their levels, past the PlfLst's own length. */
  private readLists(): Lists {
    const lst = this.fib.pair(FC.plfLst);
    const lstReader = lst.lcb && lst.fc < this.table.length ? new ByteReader(this.table, lst.fc, this.table.length) : undefined;
    return new Lists(lstReader, this.tablePart(FC.plfLfo));
  }

  private readDop() {
    const r = this.tablePart(FC.dop);
    if (!r || r.remaining < 12) return;
    this.facingPages = (r.u8At(r.start) & 1) === 1;
    const dxaTab = r.u16At(r.start + 10);
    if (dxaTab > 0 && dxaTab < 14400) this.defaultTab = px(dxaTab);
  }

  private readBookmarks() {
    const names = this.sttb(this.tablePart(FC.sttbfBkmk));
    const bkf = this.tablePart(FC.plcfBkf);
    if (!bkf || !names.length) return;
    const plc = readPlc(bkf, 4);
    plc.cps.slice(0, -1).forEach((cp, i) => {
      // Hidden bookmarks (_Toc…, _Ref…) too: table-of-contents links point at them.
      const name = names[i];
      if (!name) return;
      const list = this.anchorsAt.get(cp) ?? [];
      list.push(name);
      this.anchorsAt.set(cp, list);
    });
  }

  /** An STTB of UTF-16 strings (extended form). */
  private sttb(r: ByteReader | undefined): string[] {
    const out: string[] = [];
    if (!r || r.remaining < 6) return out;
    const ext = r.u16() === 0xffff;
    const count = ext ? r.u16() : r.u16At(r.start);
    if (!ext) r.seek(r.start + 2);
    const cbExtra = r.u16();
    for (let i = 0; i < count && r.remaining >= 2; i++) {
      const cch = ext ? r.u16() : r.u8();
      out.push(ext ? decodeUtf16le(r.read(cch * 2)) : decodeCp1252(r.read(cch)));
      r.skip(cbExtra);
    }
    return out;
  }

  private readSpas() {
    const r = this.tablePart(FC.plcSpaMom);
    if (!r) return;
    const plc = readPlc(r, 26);
    plc.cps.slice(0, -1).forEach((cp, i) => {
      const d = plc.data(i);
      const at = d.start;
      const left = d.i32At(at + 4);
      const top = d.i32At(at + 8);
      const right = d.i32At(at + 12);
      const bottom = d.i32At(at + 16);
      const flags = d.u16At(at + 20);
      this.spas.set(cp, { spid: d.i32At(at), width: Math.max(0, right - left), height: Math.max(0, bottom - top), wrap: (flags >> 5) & 0xf, left });
    });
  }

  // ---- sections ----

  private readSections(): Array<{ cpStart: number; cpEnd: number; sep: SepState }> {
    const r = this.tablePart(FC.plcfSed);
    if (!r) return [];
    const plc = readPlc(r, 12);
    const out: Array<{ cpStart: number; cpEnd: number; sep: SepState }> = [];
    for (let i = 0; i + 1 < plc.cps.length; i++) {
      const d = plc.data(i);
      const fcSepx = d.u32At(d.start + 2);
      const sep = defaultSep();
      if (fcSepx !== 0xffffffff && fcSepx + 2 <= this.word.length) {
        const w = new ByteReader(this.word);
        const cb = w.i16At(fcSepx);
        if (cb > 0) applySep(sep, this.word, fcSepx + 2, Math.min(this.word.length, fcSepx + 2 + cb));
      }
      const cpStart = Math.max(0, plc.cps[i]!);
      const cpEnd = Math.min(this.fib.ccpText, plc.cps[i + 1]!);
      if (cpEnd > cpStart) out.push({ cpStart, cpEnd, sep });
    }
    return out;
  }

  private pageSetup(s: SepState): PageSetup {
    let width = s.xaPage;
    let height = s.yaPage;
    if (s.landscape && width < height) [width, height] = [height, width];
    const columns = s.ccolM1 + 1;
    const page: PageSetup = {
      width: px(width),
      height: px(height),
      marginTop: px(s.dyaTop),
      marginRight: px(s.dxaRight),
      marginBottom: px(s.dyaBottom),
      marginLeft: px(s.dxaLeft),
      headerDistance: px(s.dyaHdrTop),
      footerDistance: px(s.dyaHdrBottom),
      columns,
      columnGap: px(s.dxaColumns),
      columnSeparator: s.lineBetween,
    };
    if (columns > 1 && !s.evenlySpaced && s.colWidths.length >= columns) {
      page.columnWidths = s.colWidths.slice(0, columns).map((w) => px(w ?? 0));
      page.columnGaps = s.colSpacings.slice(0, columns).map((g) => px(g ?? s.dxaColumns));
    }
    return page;
  }

  // ---- subdocuments ----

  private readNotes(kind: 'footnote' | 'endnote') {
    const f = this.fib;
    const ref = this.tablePart(kind === 'footnote' ? FC.plcffndRef : FC.plcfendRef);
    const txt = this.tablePart(kind === 'footnote' ? FC.plcffndTxt : FC.plcfendTxt);
    if (!ref || !txt) return;
    const refs = readPlc(ref, 2);
    const texts = readPlc(txt, 0);
    const base = kind === 'footnote' ? f.ccpText : f.ccpText + f.ccpFtn + f.ccpHdd + f.ccpMcr + f.ccpAtn;
    const limit = kind === 'footnote' ? f.ccpFtn : f.ccpEdn;
    let auto = 0;
    for (let i = 0; i + 1 < refs.cps.length; i++) {
      const cp = refs.cps[i]!;
      const nAuto = refs.data(i).i16At(refs.data(i).start);
      const label = nAuto > 0 ? (kind === 'footnote' ? String(++auto) : toRoman(++auto)) : this.text[cp] || '*';
      this.noteLabels.set(cp, { kind, label });
      const a = texts.cps[i];
      const b = texts.cps[i + 1];
      this.noteLabel = label;
      const blocks = a !== undefined && b !== undefined && b > a && b <= limit ? this.blocks(this.units(base + a, base + b, kind), kind) : [];
      this.noteLabel = undefined;
      this.notes.push({ kind, label, blocks });
    }
  }

  private readComments() {
    const f = this.fib;
    const ref = this.tablePart(FC.plcfandRef);
    const txt = this.tablePart(FC.plcfandTxt);
    if (!ref || !txt) return;
    const refs = readPlc(ref, 30);
    const texts = readPlc(txt, 0);
    const owners = this.part('comment authors', () => this.xsts(this.tablePart(FC.grpXstAtnOwners)), [] as string[]);
    const base = f.ccpText + f.ccpFtn + f.ccpHdd + f.ccpMcr;
    for (let i = 0; i + 1 < refs.cps.length; i++) {
      const d = refs.data(i);
      const cch = Math.min(d.u16At(d.start), 9);
      const initials = decodeUtf16le(d.bytesAt(d.start + 2, cch * 2));
      const ibst = d.i16At(d.start + 20);
      const id = String(i);
      this.commentAt.set(refs.cps[i]!, id);
      const a = texts.cps[i];
      const b = texts.cps[i + 1];
      const blocks = a !== undefined && b !== undefined && b > a && b <= f.ccpAtn ? this.blocks(this.units(base + a, base + b, 'comment'), 'comment') : [];
      this.comments.push({ id, author: owners[ibst], initials: initials || undefined, blocks });
    }
  }

  /** A run of Xst strings (16-bit count, UTF-16). */
  private xsts(r: ByteReader | undefined): string[] {
    const out: string[] = [];
    while (r && r.remaining >= 2) {
      const cch = r.u16();
      out.push(decodeUtf16le(r.read(cch * 2)));
    }
    return out;
  }

  private readHeaders(sectionCount: number): Array<{ headers: HeaderFooterSet; footers: HeaderFooterSet }> {
    const f = this.fib;
    const r = this.tablePart(FC.plcfHdd);
    if (!r || !f.ccpHdd) return [];
    const cps = readPlc(r, 0).cps;
    const base = f.ccpText + f.ccpFtn;
    const story = (i: number): Block[] | undefined => {
      const a = cps[i];
      const b = cps[i + 1];
      if (a === undefined || b === undefined || b <= a || b > f.ccpHdd) return undefined;
      // Each story ends with a paragraph mark of its own; a story that is only that mark is empty.
      if (b - a === 1 && this.code(base + a) === PARA) return [];
      return this.blocks(this.units(base + a, base + b, 'header'), 'header');
    };
    const out: Array<{ headers: HeaderFooterSet; footers: HeaderFooterSet }> = [];
    // Six stories per section after the six note separators: even/odd header, even/odd footer, first header/footer.
    let prev: Array<Block[] | undefined> = [];
    for (let s = 0; s < sectionCount; s++) {
      const own = [0, 1, 2, 3, 4, 5].map((k) => story(6 + s * 6 + k));
      // An empty story means "the same as the previous section".
      const cur = own.map((v, k) => (v === undefined ? prev[k] : v));
      prev = cur;
      const pick = (blocks: Block[] | undefined) => (blocks?.length ? blocks : undefined);
      out.push({
        headers: { default: pick(cur[1]), first: pick(cur[4]), even: this.facingPages ? pick(cur[0]) : undefined },
        footers: { default: pick(cur[3]), first: pick(cur[5]), even: this.facingPages ? pick(cur[2]) : undefined },
      });
    }
    return out;
  }

  // ---- paragraphs ----

  /** Split a CP range into paragraphs and resolve their properties. */
  private units(cpStart: number, cpEnd: number, kind: StoryKind): Unit[] {
    const out: Unit[] = [];
    let start = cpStart;
    for (let cp = cpStart; cp < cpEnd; cp++) {
      const c = this.code(cp);
      const isEnd = c === PARA || c === CELL || (kind === 'main' && c === SECTION && this.sectionEnds.has(cp + 1));
      if (!isEnd && cp + 1 < cpEnd) continue;
      out.push(this.unit(start, cp + 1));
      start = cp + 1;
    }
    return out;
  }

  private unit(cpStart: number, cpEnd: number): Unit {
    const markCp = cpEnd - 1;
    const pap = this.part('paragraph properties', () => this.papAt(markCp), this.styles.pap(0));
    return { cpStart, cpEnd, mark: this.code(markCp), pap, markChp: this.chpAt(markCp, pap.istd) };
  }

  private papAt(cp: number): PapState {
    const piece = pieceAt(this.pt.pieces, cp);
    const run = piece ? runAt(this.papRuns, fcOf(piece, cp)) : undefined;
    const direct = (p: PapState) => {
      if (run && run.end > run.start) {
        applyPap(p, this.word, run.start, run.end);
        // sprmPHugePapx: the rest of the properties (often a table row's) are in the Data stream.
        for (const s of sprms(this.word, run.start, run.end)) {
          if (s.op !== 0x6646 || s.len < 4) continue;
          const at = new ByteReader(this.word).u32At(s.at);
          if (at + 2 > this.data.length) continue;
          const cb = this.data[at]! | (this.data[at + 1]! << 8);
          applyPap(p, this.data, at + 2, Math.min(this.data.length, at + 2 + cb));
        }
      }
      const g = piece && piece.prm & 1 ? this.pt.grpprls[piece.prm >> 1] : undefined;
      if (g) applyPap(p, this.pt.table, g.start, g.end);
      return p;
    };
    const istd = run?.istd ?? 0;
    let pap = direct(this.styles.pap(istd));
    pap.istd = istd;
    if (pap.ilfo > 0 && pap.ilfo < 2047) {
      // List level indents go under the paragraph's own properties.
      const level = this.lists.level(pap.ilfo, pap.ilvl);
      if (level && level.papx.end > level.papx.start) {
        const fresh = this.styles.pap(istd);
        applyPap(fresh, this.table, level.papx.start, level.papx.end);
        pap = direct(fresh);
        pap.istd = istd;
      }
    }
    return pap;
  }

  private chpAt(cp: number, paraIstd: number): ChpState {
    const piece = pieceAt(this.pt.pieces, cp);
    const run = piece ? runAt(this.chpRuns, fcOf(piece, cp)) : undefined;
    return this.chpFor(paraIstd, run, piece?.prm ?? 0);
  }

  private chpFor(paraIstd: number, run: Run | undefined, prm: number): ChpState {
    const key = `${paraIstd}:${run?.start ?? -1}:${run?.end ?? -1}:${prm}`;
    let chp = this.chpCache.get(key);
    if (!chp) {
      const base = this.styles.chp(paraIstd);
      chp = { ...base };
      const charStyle = (istd: number) => this.styles.charOn(paraIstd, istd);
      if (run && run.end > run.start) applyChp(chp, this.word, run.start, run.end, base, charStyle);
      const g = prm & 1 ? this.pt.grpprls[prm >> 1] : undefined;
      if (g) applyChp(chp, this.pt.table, g.start, g.end, base, charStyle);
      this.chpCache.set(key, chp);
    }
    return chp;
  }

  /** The character runs of a paragraph: CP ranges that share their properties. */
  private segments(u: Unit): Seg[] {
    const out: Seg[] = [];
    let cp = u.cpStart;
    while (cp < u.cpEnd) {
      const piece = pieceAt(this.pt.pieces, cp);
      if (!piece) {
        out.push({ cpStart: cp, cpEnd: cp + 1, chp: u.markChp });
        cp++;
        continue;
      }
      const fc = fcOf(piece, cp);
      const run = runAt(this.chpRuns, fc);
      const width = piece.compressed ? 1 : 2;
      const runChars = run ? Math.max(1, Math.ceil((run.fcEnd - fc) / width)) : 1;
      const end = Math.min(u.cpEnd, piece.cpEnd, cp + runChars);
      out.push({ cpStart: cp, cpEnd: end, chp: this.chpFor(u.pap.istd, run, piece.prm) });
      cp = end;
    }
    return out;
  }

  private style(chp: ChpState): RunStyle {
    return runStyle(chp, (ftc) => this.fonts[ftc]);
  }

  private emptyParagraph(): Paragraph {
    return { type: 'paragraph', style: paragraphStyle(this.styles.pap(0)), markStyle: this.style(this.styles.chp(0)), inlines: [] };
  }

  /** A paragraph's blocks: usually one paragraph, split where it holds page or column breaks. */
  private paragraphBlocks(u: Unit, kind: StoryKind): Block[] {
    const pap = u.pap;
    const style = paragraphStyle(pap);
    const markStyle = this.style(u.markChp);
    const sti = this.styles.sti(pap.istd);
    const heading = sti !== undefined && sti >= 1 && sti <= 9 ? sti : pap.outLvl < 9 ? pap.outLvl + 1 : undefined;
    const make = (): Paragraph => {
      const p: Paragraph = { type: 'paragraph', styleId: this.styles.name(pap.istd), style: { ...style }, markStyle, inlines: [] };
      if (heading) p.headingLevel = heading;
      if (pap.keepFollow) p.keepNext = true;
      if (pap.contextual) this.contextual.add(p);
      return p;
    };
    const blocks: Block[] = [];
    let para = make();
    if (pap.pageBreakBefore) para.pageBreakBefore = true;
    if (pap.ilfo > 0 && pap.ilfo < 2047) {
      const n = this.lists.next(pap.ilfo, pap.ilvl);
      if (n) {
        const chp = { ...u.markChp };
        if (n.level.chpx.end > n.level.chpx.start) applyChp(chp, this.table, n.level.chpx.start, n.level.chpx.end, u.markChp);
        para.marker = { text: n.text, style: this.style(chp), suffix: n.follow === 1 ? 'space' : n.follow === 2 ? 'nothing' : 'tab' };
      }
    }
    const anchors: string[] = [];
    for (let cp = u.cpStart; cp < u.cpEnd; cp++) {
      const names = this.anchorsAt.get(cp);
      if (names) anchors.push(...names);
    }
    if (anchors.length) para.anchors = anchors;

    const target = () => {
      const link = [...this.fields].reverse().find((f) => f.kind === 'link' && f.phase === 'result');
      return link?.children ?? para.inlines;
    };
    const pushText = (text: string, style: RunStyle) => {
      const list = target();
      const last = list.at(-1);
      if (last?.type === 'text' && last.style === style) last.text += text;
      else list.push({ type: 'text', text, style });
    };
    const flushLinks = () => {
      // A link still open at the end of a paragraph: show what it has in this paragraph.
      for (const f of this.fields) {
        if (f.kind === 'link' && f.children?.length) {
          para.inlines.push({ type: 'link', href: f.href ?? '', children: f.children });
          f.children = [];
        }
      }
    };

    for (const seg of this.segments(u)) {
      const chp = seg.chp;
      const style = this.style(chp);
      for (let cp = seg.cpStart; cp < seg.cpEnd; cp++) {
        const c = this.code(cp);
        if (cp === u.cpEnd - 1 && (c === PARA || c === CELL || c === SECTION)) break;
        if (c === FIELD_BEGIN) {
          this.fields.push({ instr: '', phase: 'instr' });
          continue;
        }
        if (c === FIELD_SEP) {
          const f = this.fields.at(-1);
          if (f) this.startResult(f);
          continue;
        }
        if (c === FIELD_END) {
          const f = this.fields.at(-1);
          if (f && f.phase === 'instr') this.startResult(f);
          this.fields.pop();
          if (f) this.endField(f, style, target);
          continue;
        }
        const field = this.fields.at(-1);
        if (field?.phase === 'instr') {
          field.instr += String.fromCharCode(c);
          continue;
        }
        if (this.fields.some((f) => f.kind === 'hidden' || f.kind === 'page' || f.kind === 'pages')) continue;
        if (chp.deleted) continue;
        if (chp.fSpec) {
          this.special(c, cp, chp, style, kind, target());
          continue;
        }
        switch (c) {
          case 0x09:
            target().push({ type: 'tab', style });
            break;
          case 0x0b:
            target().push({ type: 'break' });
            break;
          case SECTION:
          case 0x0e: {
            flushLinks();
            if (para.inlines.length) blocks.push(para);
            blocks.push(c === 0x0e ? { type: 'pageBreak', column: true } : { type: 'pageBreak' });
            para = make();
            break;
          }
          case 0x1e:
            pushText('‑', style);
            break;
          case 0x1f:
            pushText('­', style);
            break;
          default:
            if (c >= 0x20) pushText(chp.symbol ? mapSymbolChar(String.fromCharCode(chp.symbol.xchar)) : String.fromCharCode(c), style);
        }
      }
    }
    flushLinks();
    blocks.push(para);
    return blocks;
  }

  private startResult(f: OpenField) {
    f.phase = 'result';
    const instr = f.instr.trim();
    const name = /^\s*(\S+)/.exec(instr)?.[1]?.toUpperCase();
    if (name === 'HYPERLINK') {
      const local = /\\l\s+"([^"]*)"/.exec(instr)?.[1];
      const url = /HYPERLINK\s+"([^"]*)"/i.exec(instr)?.[1] ?? /HYPERLINK\s+(\S+)/i.exec(instr)?.[1];
      f.kind = 'link';
      f.href = local !== undefined ? `#${local}` : (url ?? '').replace(/\\\\/g, '\\');
      f.children = [];
    } else if (name === 'PAGE') f.kind = 'page';
    else if (name === 'NUMPAGES' || name === 'SECTIONPAGES') f.kind = 'pages';
  }

  private endField(f: OpenField, style: RunStyle, target: () => Inline[]) {
    if (f.kind === 'link') {
      if (f.children?.length) target().push({ type: 'link', href: f.href ?? '', children: f.children });
    } else if (f.kind === 'page' || f.kind === 'pages') {
      target().push({ type: 'field', field: f.kind, style });
    }
  }

  /** A special character (fSpec): picture, note or comment reference, drawn object, symbol. */
  private special(c: number, cp: number, chp: ChpState, style: RunStyle, kind: StoryKind, out: Inline[]) {
    switch (c) {
      case 0x01: {
        if (chp.fData || chp.picLocation === undefined) return;
        const pic = this.part('pictures', () => readInlinePicture(this.data, chp.picLocation!, this.drawing, this.word), undefined);
        if (pic) this.picture(pic.blip, pic.width, pic.height, 'inline', out);
        return;
      }
      case 0x08: {
        const spa = kind === 'main' ? this.spas.get(cp) : undefined;
        if (!spa) return;
        const blip = this.drawing.shapePicture(spa.spid);
        if (!blip) {
          this.unsupported.add('drawn shapes');
          return;
        }
        // wr: 1 top and bottom, 3 in front of or behind the text; others wrap around it.
        const wrap = spa.wrap === 1 || spa.wrap === 3 ? 'block' : spa.left > 4000 ? 'right' : 'left';
        this.picture(blip, spa.width, spa.height, wrap, out);
        return;
      }
      case 0x02: {
        if ((kind === 'footnote' || kind === 'endnote') && this.noteLabel) {
          // The note's own number at the start of its text.
          out.push({ type: 'text', text: this.noteLabel, style: { ...style, vertAlign: 'superscript' } });
          return;
        }
        const note = kind === 'main' ? this.noteLabels.get(cp) : undefined;
        if (note) out.push({ type: 'noteRef', kind: note.kind, label: note.label, style: { ...style, vertAlign: 'superscript' } });
        return;
      }
      case 0x05: {
        const id = kind === 'main' ? this.commentAt.get(cp) : undefined;
        if (id !== undefined) out.push({ type: 'commentRef', id });
        return;
      }
      case 0x28:
        if (chp.symbol) out.push({ type: 'text', text: mapSymbolChar(String.fromCharCode(chp.symbol.xchar)), style });
        return;
      default:
    }
  }

  private picture(blip: Blip | undefined, widthTw: number, heightTw: number, wrap: 'inline' | 'left' | 'right' | 'block', out: Inline[]) {
    const width = Math.max(1, px(widthTw));
    const height = Math.max(1, px(heightTw));
    const shown = blip && displayable(blip);
    if (!shown) {
      out.push({ type: 'placeholder', label: blip ? `${blip.mime.slice(6).toUpperCase()} image` : 'Picture', width, height, wrap });
      if (blip) this.unsupported.add(`some ${blip.mime.slice(6).toUpperCase()} images`);
      return;
    }
    let src = blip && this.blipPaths.get(blip);
    if (!src) {
      const ext = shown.mime === 'image/svg+xml' ? 'svg' : shown.mime.slice(6);
      src = `doc/media/image${this.media.size + 1}.${ext}`;
      this.media.set(src, shown);
      if (blip) this.blipPaths.set(blip, src);
    }
    out.push({ type: 'image', src, width, height, wrap });
  }

  // ---- blocks and tables ----

  private level(u: Unit): number {
    return u.pap.inTable || u.pap.itap > 0 ? Math.max(1, u.pap.itap) : 0;
  }

  private blocks(units: Unit[], kind: StoryKind, from = 0, to = units.length, depth = 0): Block[] {
    const out: Block[] = [];
    for (let i = from; i < to;) {
      if (this.level(units[i]!) > depth && depth < 16) {
        let j = i;
        while (j < to && this.level(units[j]!) > depth) j++;
        out.push(...this.tableBlocks(units, kind, i, j, depth + 1));
        i = j;
      } else {
        out.push(...this.paragraphBlocks(units[i]!, kind));
        i++;
      }
    }
    // A story's final paragraph closes any field left open.
    if (depth === 0) this.fields = [];
    for (let i = 1; i < out.length; i++) {
      const a = out[i - 1]!;
      const b = out[i]!;
      if (a.type !== 'paragraph' || b.type !== 'paragraph' || a.styleId !== b.styleId) continue;
      if (this.contextual.has(a)) a.style = { ...a.style, spaceAfter: 0 };
      if (this.contextual.has(b)) b.style = { ...b.style, spaceBefore: 0 };
    }
    return out;
  }

  private tableBlocks(units: Unit[], kind: StoryKind, from: number, to: number, level: number): Block[] {
    const rows: Array<{ cells: Block[][]; tap?: PapState['tap'] }> = [];
    let cells: Block[][] = [];
    let cellStart = from;
    for (let k = from; k < to; k++) {
      const u = units[k]!;
      if (this.level(u) !== level) continue;
      const rowEnd = level === 1 ? u.pap.ttp : u.pap.innerTtp;
      const cellEnd = !rowEnd && (level === 1 ? u.mark === CELL : u.pap.innerCell);
      if (cellEnd) {
        cells.push(this.blocks(units, kind, cellStart, k + 1, level));
        cellStart = k + 1;
      } else if (rowEnd) {
        rows.push({ cells, tap: u.pap.tap });
        cells = [];
        cellStart = k + 1;
      }
    }
    if (cellStart < to) cells.push(this.blocks(units, kind, cellStart, to, level));
    if (cells.length) rows.push({ cells });
    if (!rows.length) return [];
    return [this.part('tables', () => buildTable(rows), { type: 'table', columns: [], indent: 0, rows: [] } as Table)];
  }
}

const toRoman = (n: number) => {
  const t: Array<[number, string]> = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let s = '';
  for (const [v, r] of t) while (n >= v) [s, n] = [s + r, n - v];
  return s;
};

// ---- TAP: table row properties ----

interface CellDef {
  merge: number;
  vMerge: number;
  vAlign: number;
  borders: Array<BorderLine | undefined | null>;
  shading?: string;
  padding?: Partial<Record<'top' | 'left' | 'bottom' | 'right', number>>;
}

interface Tap {
  centers: number[];
  cells: CellDef[];
  jc: number;
  gapHalf: number;
  height?: number;
  header: boolean;
  cantSplit: boolean;
  /** Table borders: top, left, bottom, right, inside horizontal, inside vertical. */
  borders: Array<BorderLine | undefined | null>;
  padding: Record<'top' | 'left' | 'bottom' | 'right', number | undefined>;
}

function readTap(tap: PapState['tap']): Tap {
  const t: Tap = { centers: [], cells: [], jc: 0, gapHalf: 108, header: false, cantSplit: false, borders: [], padding: { top: undefined, left: undefined, bottom: undefined, right: undefined } };
  if (!tap) return t;
  const b = tap.bytes;
  const range = (s: { at: number; len: number }) => {
    const first = b[s.at]!;
    const lim = b[s.at + 1]!;
    return [first, Math.max(first, lim)] as const;
  };
  for (const s of sprms(b, tap.start, tap.end)) {
    if (((s.op >> 10) & 7) !== 5) continue;
    switch (s.op) {
      case 0xd608:
      case 0xd606: {
        const n = b[s.at]!;
        const end = s.at + s.len;
        let p = s.at + 1;
        t.centers = [];
        for (let i = 0; i <= n && p + 2 <= end; i++, p += 2) t.centers.push(((b[p]! | (b[p + 1]! << 8)) << 16) >> 16);
        t.cells = [];
        for (let i = 0; i < n; i++) {
          const cell: CellDef = { merge: 0, vMerge: 0, vAlign: 0, borders: [] };
          if (p + 20 <= end) {
            const grf = b[p]! | (b[p + 1]! << 8);
            cell.merge = grf & 3;
            cell.vMerge = (grf >> 5) & 3;
            cell.vAlign = (grf >> 7) & 3;
            cell.borders = [readBrc80(b, p + 4), readBrc80(b, p + 8), readBrc80(b, p + 12), readBrc80(b, p + 16)];
            p += 20;
          }
          t.cells.push(cell);
        }
        break;
      }
      case 0x5400:
      case 0x548a:
        t.jc = op16(b, s);
        break;
      case 0x9602:
        t.gapHalf = opI16(b, s);
        break;
      case 0x9407:
        t.height = opI16(b, s);
        break;
      case 0x3404:
        t.header = op8(b, s) !== 0;
        break;
      case 0x3403:
      case 0x3644:
        t.cantSplit = op8(b, s) !== 0;
        break;
      case 0xd605:
        for (let i = 0; i < 6 && i * 4 + 4 <= s.len; i++) t.borders[i] = readBrc80(b, s.at + i * 4);
        break;
      case 0xd613:
        for (let i = 0; i < 6 && i * 8 + 8 <= s.len; i++) t.borders[i] = readBrc(b, s.at + i * 8);
        break;
      case 0xd609:
        for (let i = 0; i * 2 + 2 <= s.len; i++) if (t.cells[i]) t.cells[i]!.shading = readShd80(b, s.at + i * 2);
        break;
      case 0xd612:
        for (let i = 0; i * 10 + 10 <= s.len; i++) if (t.cells[i]) t.cells[i]!.shading = readShd(b, s.at + i * 10);
        break;
      case 0xd62b: {
        const cell = t.cells[b[s.at]!];
        if (cell) cell.vMerge = b[s.at + 1]!;
        break;
      }
      case 0xd62c: {
        const [first, lim] = range(s);
        for (let i = first; i < lim; i++) if (t.cells[i]) t.cells[i]!.vAlign = b[s.at + 2]!;
        break;
      }
      case 0xd620:
      case 0xd62f: {
        // sprmTSetBrc(80): itcFirst, itcLim, which sides (1 top, 2 left, 4 bottom, 8 right), then the border.
        const [first, lim] = range(s);
        const sides = b[s.at + 2]!;
        const line = s.op === 0xd620 ? readBrc80(b, s.at + 3) : readBrc(b, s.at + 3);
        for (let i = first; i < lim; i++) {
          const cell = t.cells[i];
          if (!cell) continue;
          [1, 2, 4, 8].forEach((bit, side) => {
            if (sides & bit) cell.borders[side] = line;
          });
        }
        break;
      }
      case 0xd634:
      case 0xd632: {
        // sprmTCellPadding (cells) / sprmTCellPaddingDefault (table): itcFirst, itcLim, sides, fts, width.
        if (s.len < 6) break;
        const [first, lim] = range(s);
        const sides = b[s.at + 2]!;
        const fts = b[s.at + 3]!;
        const w = px(b[s.at + 4]! | (b[s.at + 5]! << 8));
        if (fts !== 3) break;
        const names = ['top', 'left', 'bottom', 'right'] as const;
        if (s.op === 0xd632) names.forEach((n, side) => (sides & (1 << side) ? (t.padding[n] = w) : undefined));
        else
          for (let i = first; i < lim; i++) {
            const cell = t.cells[i];
            if (cell) names.forEach((n, side) => (sides & (1 << side) ? ((cell.padding ??= {})[n] = w) : undefined));
          }
        break;
      }
    }
  }
  return t;
}

const VALIGN = ['top', 'middle', 'bottom'] as const;

function buildTable(rows: Array<{ cells: Block[][]; tap?: PapState['tap'] }>): Table {
  const taps = rows.map((r) => readTap(r.tap));
  // The grid: every cell boundary of every row.
  const edges = [...new Set(taps.flatMap((t) => t.centers))].sort((a, b) => a - b);
  const hasGrid = edges.length >= 2;
  const maxCells = Math.max(...rows.map((r) => r.cells.length));
  const grid = hasGrid ? edges : Array.from({ length: maxCells + 1 }, (_, i) => i * 1440);
  const columns = grid.slice(1).map((e, i) => Math.max(1, px(e - grid[i]!)));
  const col = (x: number) => {
    let best = 0;
    for (let i = 0; i < grid.length; i++) if (Math.abs(grid[i]! - x) < Math.abs(grid[best]! - x)) best = i;
    return best;
  };
  const first = taps[0]!;
  const out: TableRow[] = [];
  /** The cell that owns each grid column in the row above (for vertical merges). */
  let above: Array<TableCell | undefined> = [];
  rows.forEach((row, ri) => {
    const tap = taps[ri]!;
    const cells: TableCell[] = [];
    const owners: Array<TableCell | undefined> = [];
    let gridAt = 0;
    row.cells.forEach((blocks, ci) => {
      const def = tap.cells[ci];
      const startCol = hasGrid && tap.centers[ci] !== undefined ? col(tap.centers[ci]!) : gridAt;
      const endCol = hasGrid && tap.centers[ci + 1] !== undefined ? col(tap.centers[ci + 1]!) : startCol + 1;
      const span = Math.max(1, endCol - startCol);
      gridAt = startCol + span;
      if (def && def.merge >= 2 && cells.length) {
        // Merged with the cell before (old-style horizontal merge).
        const prev = cells.at(-1)!;
        prev.colSpan += span;
        for (let c = startCol; c < startCol + span; c++) owners[c] = prev;
        return;
      }
      if (def?.vMerge === 1 && above[startCol]) {
        // Continues the cell above.
        const top = above[startCol]!;
        top.rowSpan += 1;
        for (let c = startCol; c < startCol + span; c++) owners[c] = top;
        return;
      }
      const isTop = ri === 0;
      const isBottom = ri === rows.length - 1;
      const isLeft = ci === 0;
      const isRight = ci === row.cells.length - 1;
      const side = (i: number, outer: boolean, tableIndex: number, insideIndex: number): BorderLine | undefined => {
        const own = def?.borders[i];
        if (own === null) return undefined;
        if (own) return own;
        return (outer ? tap.borders[tableIndex] : tap.borders[insideIndex]) ?? undefined;
      };
      const borders: Borders = {};
      const top = side(0, isTop, 0, 4);
      const left = side(1, isLeft, 1, 5);
      const bottom = side(2, isBottom, 2, 4);
      const right = side(3, isRight, 3, 5);
      if (top) borders.top = top;
      if (left) borders.left = left;
      if (bottom) borders.bottom = bottom;
      if (right) borders.right = right;
      const gap = px(Math.max(0, tap.gapHalf));
      const cell: TableCell = {
        colSpan: span,
        rowSpan: 1,
        blocks: blocks.length ? blocks : [],
        borders,
        vAlign: VALIGN[def?.vAlign ?? 0] ?? 'top',
        padding: {
          top: def?.padding?.top ?? tap.padding.top ?? 0,
          right: def?.padding?.right ?? tap.padding.right ?? gap,
          bottom: def?.padding?.bottom ?? tap.padding.bottom ?? 0,
          left: def?.padding?.left ?? tap.padding.left ?? gap,
        },
      };
      if (def?.shading) cell.shading = def.shading;
      cells.push(cell);
      for (let c = startCol; c < startCol + span; c++) owners[c] = cell;
    });
    above = owners;
    const tr: TableRow = { header: tap.header, cells };
    if (tap.height) tr.height = tap.height < 0 ? { px: px(-tap.height), rule: 'exact' } : { px: px(tap.height), rule: 'atLeast' };
    if (tap.cantSplit) tr.cantSplit = true;
    out.push(tr);
  });
  const t: Table = { type: 'table', columns, indent: hasGrid ? px(grid[0]! + Math.max(0, first.gapHalf)) : 0, rows: out };
  if (first.jc === 1) t.align = 'center';
  else if (first.jc === 2) t.align = 'right';
  return t;
}
