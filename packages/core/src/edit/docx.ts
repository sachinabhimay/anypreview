/**
 * Word (DOCX) text editing: text inside paragraphs of plain runs (E4a), splitting and joining
 * paragraphs, and bold, italic and underline (E4b), saved by patching word/document.xml (ADR-0004).
 *
 * Each editable paragraph of the file becomes a list of parts: one normally, several after splits,
 * none once it has been joined into the paragraph before it. A part is a list of runs; each run
 * names the run of the file it takes its element and formatting from, its new content, and any bold,
 * italic or underline set on it. Only edited paragraphs are rewritten: every run keeps its own
 * element and `<w:rPr>` (with just the switched properties changed), every part keeps the
 * paragraph's properties, and every other paragraph and part of the package is kept byte for byte.
 *
 * Which paragraphs can be edited, and where they are, comes from `parseDocx(bytes, { sources: true })`
 * (`Paragraph.source`, and `run` on each piece of text, tab and line break).
 */
import { OpcPackage } from '../ooxml/package';
import { elements, localName, parseXml, type XmlElement } from '../xml/parse';
import { escapeXmlText } from '../xml/escape';
import { readZip } from '../zip/archive';
import { patchZip } from '../zip/patch';
import type { BaseOp, FormatDriver } from './session';
import type { Paragraph } from '../docx/types';
import { resolveRevisions, type RevisionDecision } from './docx-revisions';
import { firstXmlElement } from '../xml/elements';

/** Content of a run. */
export type DocxRunItem = { t: 'text'; v: string } | { t: 'tab' } | { t: 'br' };

/** A run after editing: which run of the file it is (or was cut from), its content, and switched formatting. */
export interface DocxRun {
  /** `source.start` of the paragraph the run comes from. */
  at: number;
  /** Index of the run (`<w:r>`) in that paragraph; -1 for text with no run of its own. */
  k: number;
  items: DocxRunItem[];
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

/** One paragraph after editing (an original paragraph has one, more after splits, none once joined away). */
export interface DocxPart {
  runs: DocxRun[];
}

/** Edited paragraphs by their position in document.xml (`Paragraph.source.start`), and decided tracked changes. */
export interface DocxModel {
  readonly paragraphs: ReadonlyMap<number, ReadonlyArray<DocxPart>>;
  /** Tracked changes accepted or rejected, by `DocxRevision.at`. */
  readonly revisions: ReadonlyMap<number, RevisionDecision>;
}

export type DocxOp = BaseOp &
  (
    | {
        type: 'docx.setParagraph';
        /** `Paragraph.source.start`. */
        at: number;
        /** What the paragraph becomes; `null` restores it as in the file, `[]` removes it (joined into another). */
        parts: DocxPart[] | null;
      }
    | {
        /** Accept or reject a tracked change (E4C). */
        type: 'docx.resolveRevision';
        /** `DocxRevision.at`. */
        at: number;
        /** `null` leaves it undecided again. */
        decision: RevisionDecision | null;
      }
  );

export interface DocxFile {
  model: DocxModel;
  driver: FormatDriver<DocxModel, DocxOp>;
}

const clone = (parts: ReadonlyArray<DocxPart>): DocxPart[] => parts.map((p) => ({ runs: p.runs.map((r) => ({ ...r, items: r.items.slice() })) }));

function runContent(prefix: string, items: ReadonlyArray<DocxRunItem>): string {
  let out = '';
  let text = '';
  const flush = () => {
    if (text) out += `<${prefix}t xml:space="preserve">${escapeXmlText(text)}</${prefix}t>`;
    text = '';
  };
  for (const item of items) {
    if (item.t === 'text') text += item.v;
    else {
      flush();
      out += item.t === 'tab' ? `<${prefix}tab/>` : `<${prefix}br/>`;
    }
  }
  flush();
  return out;
}

/** The opening tag of an element, as written in the source (a self-closing one opened). */
const openTag = (xml: string, el: XmlElement) => {
  const end = xml.indexOf('>', el.start!);
  const tag = xml.slice(el.start!, end + 1);
  return tag.endsWith('/>') ? `${tag.slice(0, -2).trimEnd()}>` : tag;
};

/** Child order of <w:rPr> (CT_RPr): Word is strict about it. */
const RPR_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath'];

/** A run's <w:rPr> with bold, italic and underline switched as asked (other properties untouched). */
export function setRunFormat(rPrXml: string, prefix: string, format: Pick<DocxRun, 'bold' | 'italic' | 'underline'>): string {
  const changes: Array<[string, string | undefined]> = [];
  if (format.bold !== undefined) changes.push(['b', format.bold ? `<${prefix}b/>` : `<${prefix}b ${prefix}val="0"/>`]);
  if (format.italic !== undefined) changes.push(['i', format.italic ? `<${prefix}i/>` : `<${prefix}i ${prefix}val="0"/>`]);
  if (format.underline !== undefined) changes.push(['u', `<${prefix}u ${prefix}val="${format.underline ? 'single' : 'none'}"/>`]);
  if (!changes.length) return rPrXml;
  const root = rPrXml ? parseXml(rPrXml, { positions: true }) : undefined;
  const kids = root ? elements(root).map((el) => ({ name: localName(el.name), xml: rPrXml.slice(el.start, el.end) })) : [];
  for (const [name, xml] of changes) {
    const i = kids.findIndex((k) => k.name === name);
    if (i >= 0) kids.splice(i, 1);
    if (xml) {
      const order = RPR_ORDER.indexOf(name);
      const at = kids.findIndex((k) => RPR_ORDER.indexOf(k.name) > order);
      kids.splice(at < 0 ? kids.length : at, 0, { name, xml });
    }
  }
  const open = root ? openTag(rPrXml, root) : `<${prefix}rPr>`;
  return `${open}${kids.map((k) => k.xml).join('')}</${prefix}rPr>`;
}

export interface SourceParagraph {
  xml: string;
  el: XmlElement;
  prefix: string;
  /** Each run's opening tag and <w:rPr>. */
  runs: Array<{ open: string; rPr: string; name: string }>;
  /** Bookmarks and proofing marks, with how many runs come before each. */
  markers: Array<{ xml: string; before: number }>;
}

/** A paragraph's XML, read for writing its parts (runs' elements and formatting). */
export function readParagraphXml(xml: string): SourceParagraph {
  // parseXml returns the root element: here, the paragraph.
  const el = parseXml(xml, { positions: true });
  if (localName(el.name) !== 'p') throw new Error('Not a paragraph.');
  const prefix = el.name.includes(':') ? `${el.name.slice(0, el.name.indexOf(':'))}:` : '';
  const runs: SourceParagraph['runs'] = [];
  const markers: SourceParagraph['markers'] = [];
  for (const c of elements(el)) {
    const name = localName(c.name);
    if (name === 'pPr') continue;
    if (name !== 'r') {
      markers.push({ xml: xml.slice(c.start, c.end), before: runs.length });
      continue;
    }
    const rPr = elements(c).find((x) => localName(x.name) === 'rPr');
    runs.push({ open: openTag(xml, c), rPr: rPr ? xml.slice(rPr.start, rPr.end) : '', name: c.name });
  }
  return { xml, el, prefix, runs, markers };
}

/**
 * Write the parts of one paragraph. `lookup` gives any paragraph of the document by `source.start`
 * (runs may come from a paragraph joined into this one). `removed` says whether a paragraph was
 * joined away entirely: its bookmarks then move with its text.
 *
 * Bookmarks and proofing marks stay where they were among the runs: each is written just before
 * the run it preceded (or after the last part's runs, if it followed them all).
 */
export function writeParagraphParts(at: number, parts: ReadonlyArray<DocxPart>, lookup: (at: number) => SourceParagraph, removed: (at: number) => boolean = () => false): string {
  const src = lookup(at);
  const { el, xml, prefix } = src;
  const kids = elements(el);
  const pPr = kids.find((c) => localName(c.name) === 'pPr');
  const pPrXml = pPr ? xml.slice(pPr.start, pPr.end) : '';
  // A section break stays with the last part only.
  const sect = firstXmlElement(pPrXml, 'sectPr');
  const pPrNoSection = sect ? pPrXml.slice(0, sect.start) + pPrXml.slice(sect.end) : pPrXml;
  // Markers still to write, by paragraph: this one's, and those of paragraphs joined away into it.
  const pending = new Map<number, SourceParagraph['markers']>([[at, src.markers.slice()]]);
  const markersBefore = (from: number, k: number) => {
    let list = pending.get(from);
    if (!list) {
      if (from === at || !removed(from)) return '';
      pending.set(from, (list = lookup(from).markers.slice()));
    }
    let out = '';
    while (list.length && list[0]!.before <= k) out += list.shift()!.xml;
    return out;
  };
  const open = openTag(xml, el);
  // Word's paragraph ids must stay unique: copies go without them.
  const openCopy = open.replace(/\s[\w.-]+:(?:paraId|textId)="[^"]*"/g, '');
  return parts
    .map((part, j) => {
      let out = `${j === 0 ? open : openCopy}${j === parts.length - 1 ? pPrXml : pPrNoSection}`;
      if (j === 0) out += markersBefore(at, 0);
      let lastRPr = '';
      let lastOpen = `<${prefix}r>`;
      let lastName = `${prefix}r`;
      for (const run of part.runs) {
        if (run.k >= 0) out += markersBefore(run.at, run.k);
        if (!run.items.length) continue;
        const from = run.k >= 0 ? lookup(run.at).runs[run.k] : undefined;
        const rPrBase = from ? from.rPr : lastRPr;
        const runOpen = from ? from.open : lastOpen;
        const runName = from ? from.name : lastName;
        const rPr = setRunFormat(rPrBase, prefix, run);
        out += `${runOpen}${rPr}${runContent(prefix, run.items)}</${runName}>`;
        lastRPr = rPrBase;
        lastOpen = runOpen;
        lastName = runName;
      }
      if (j === parts.length - 1) for (const from of pending.keys()) out += markersBefore(from, Infinity);
      return `${out}</${el.name}>`;
    })
    .join('');
}

/** Where the paragraph starting at `at` ends in document.xml. */
function paragraphEnd(xml: string, at: number): number {
  const tagEnd = xml.indexOf('>', at);
  if (xml[tagEnd - 1] === '/') return tagEnd + 1;
  const name = /^<([\w:.-]+)/.exec(xml.slice(at, at + 64))![1]!;
  const close = xml.indexOf(`</${name}>`, tagEnd);
  if (close < 0) throw new Error('Damaged document: a paragraph is not closed.');
  return close + name.length + 3;
}

/** Open a DOCX package for editing text. */
export function openDocxForEditing(bytes: Uint8Array): DocxFile {
  const pkg = new OpcPackage(bytes);
  const main = pkg.mainPart() ?? 'word/document.xml';
  const archive = readZip(bytes);
  const entry = archive.entries.find((e) => e.path.toLowerCase() === main.toLowerCase())?.path ?? main;

  const driver: FormatDriver<DocxModel, DocxOp> = {
    format: 'docx',
    apply(model, op) {
      if (op.type === 'docx.resolveRevision') {
        const revisions = new Map(model.revisions);
        const previous = revisions.get(op.at) ?? null;
        if (op.decision) revisions.set(op.at, op.decision);
        else revisions.delete(op.at);
        return { model: { ...model, revisions }, inverse: { type: 'docx.resolveRevision', at: op.at, decision: previous } };
      }
      const paragraphs = new Map(model.paragraphs);
      const previous = paragraphs.get(op.at);
      if (op.parts) paragraphs.set(op.at, clone(op.parts));
      else paragraphs.delete(op.at);
      return { model: { ...model, paragraphs }, inverse: { type: 'docx.setParagraph', at: op.at, parts: previous ? clone(previous) : null } };
    },
    serialize(original, model) {
      if (!model.paragraphs.size && !model.revisions.size) return original;
      const source = pkg.text(main) ?? '';
      const cache = new Map<number, SourceParagraph>();
      const lookup = (at: number) => {
        let p = cache.get(at);
        if (!p) {
          if (!source.startsWith('<', at)) throw new Error('This document changed since it was opened.');
          cache.set(at, (p = readParagraphXml(source.slice(at, paragraphEnd(source, at)))));
        }
        return p;
      };
      const removed = (at: number) => model.paragraphs.get(at)?.length === 0;
      let xml = source;
      if (model.revisions.size) {
        // Changes decided: rewrite what holds them, with the edited paragraphs written in place.
        xml = resolveRevisions(source, model.revisions, {
          positions: model.paragraphs.keys(),
          has: (at) => model.paragraphs.has(at),
          write: (at) => writeParagraphParts(at, model.paragraphs.get(at)!, lookup, removed),
        });
      } else {
        // From the end, so earlier positions stay valid.
        for (const at of [...model.paragraphs.keys()].sort((a, b) => b - a)) {
          const end = paragraphEnd(source, at);
          xml = xml.slice(0, at) + writeParagraphParts(at, model.paragraphs.get(at)!, lookup, removed) + xml.slice(end);
        }
      }
      return patchZip(original, new Map([[entry, new TextEncoder().encode(xml)]]), { archive });
    },
    groupKey: (op) => (op.type === 'docx.setParagraph' ? `paragraph:${op.at}` : undefined),
  };
  return { model: { paragraphs: new Map(), revisions: new Map() }, driver };
}

/** A paragraph's content as one part, from `parseDocx(…, { sources: true })` (what an editor starts from). */
export function paragraphPart(p: Paragraph): DocxPart {
  const at = p.source!.start;
  const byRun: DocxRun[] = [];
  for (const inline of p.inlines) {
    if ((inline.type !== 'text' && inline.type !== 'tab' && inline.type !== 'break') || inline.run === undefined) continue;
    const run = (byRun[inline.run] ??= { at, k: inline.run, items: [] });
    run.items.push(inline.type === 'text' ? { t: 'text', v: inline.text } : { t: inline.type === 'tab' ? 'tab' : 'br' });
  }
  return { runs: byRun.filter(Boolean) };
}
