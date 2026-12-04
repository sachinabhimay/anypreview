/**
 * Word (DOCX) text editing (E4a): text inside paragraphs of plain runs, saved by patching
 * word/document.xml (ADR-0004). Only edited paragraphs are rewritten, and in them only the runs'
 * content: each run keeps its own element and formatting (`<w:rPr>`) exactly, the paragraph keeps its
 * properties and markers (bookmarks, proofing marks). Every other part of the package, and every
 * other paragraph, is kept byte for byte.
 *
 * Which paragraphs can be edited, and where they are, comes from `parseDocx(bytes, { sources: true })`
 * (`Paragraph.source`, and `run` on each piece of text, tab and line break).
 */
import { OpcPackage } from '../ooxml/package';
import { elements, localName, parseXml, type XmlElement } from '../xml/parse';
import { readZip } from '../zip/archive';
import { patchZip } from '../zip/patch';
import type { BaseOp, FormatDriver } from './session';
import type { Paragraph } from '../docx/types';

/** What one run holds after an edit. */
export type DocxRunItem = { t: 'text'; v: string } | { t: 'tab' } | { t: 'br' };

/** Edited paragraphs by their position in document.xml (`Paragraph.source.start`): each run's new content. */
export interface DocxModel {
  readonly paragraphs: ReadonlyMap<number, ReadonlyArray<ReadonlyArray<DocxRunItem>>>;
}

export type DocxOp = BaseOp & {
  type: 'docx.setParagraph';
  /** `Paragraph.source.start`. */
  at: number;
  /** Content of each run, in order; runs past the paragraph's last are added after it. `null` restores the paragraph as in the file. */
  runs: DocxRunItem[][] | null;
};

export interface DocxFile {
  model: DocxModel;
  driver: FormatDriver<DocxModel, DocxOp>;
}

// Characters XML 1.0 cannot hold (control characters other than tab and line breaks).
// eslint-disable-next-line no-control-regex
const INVALID_XML = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\ufffe\\uffff]', 'g');
const escapeXml = (s: string) => s.replace(INVALID_XML, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

function runContent(prefix: string, items: ReadonlyArray<DocxRunItem>): string {
  let out = '';
  let text = '';
  const flush = () => {
    if (text) out += `<${prefix}t xml:space="preserve">${escapeXml(text)}</${prefix}t>`;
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

/** The opening tag of an element, as written in the source. */
const openTag = (xml: string, el: XmlElement) => {
  const end = xml.indexOf('>', el.start!);
  const tag = xml.slice(el.start!, end + 1);
  return tag.endsWith('/>') ? `${tag.slice(0, -2).trimEnd()}>` : tag;
};

/** Rewrite one paragraph's XML with new run contents. */
export function patchParagraphXml(paragraphXml: string, runs: ReadonlyArray<ReadonlyArray<DocxRunItem>>): string {
  // parseXml returns the root element: here, the paragraph.
  const p = parseXml(paragraphXml, { positions: true });
  if (localName(p.name) !== 'p') throw new Error('Not a paragraph.');
  const prefix = p.name.includes(':') ? `${p.name.slice(0, p.name.indexOf(':'))}:` : '';
  const children = elements(p);
  let out = openTag(paragraphXml, p);
  let k = 0;
  let lastRunRPr = '';
  for (const c of children) {
    if (localName(c.name) !== 'r') {
      out += paragraphXml.slice(c.start, c.end);
      continue;
    }
    const items = runs[k++] ?? [];
    const rPr = elements(c).find((x) => localName(x.name) === 'rPr');
    const rPrXml = rPr ? paragraphXml.slice(rPr.start, rPr.end) : '';
    lastRunRPr = rPrXml;
    if (!items.length) continue; // a run left empty goes away
    out += `${openTag(paragraphXml, c)}${rPrXml}${runContent(prefix, items)}</${c.name}>`;
  }
  // Text added past the last run (an empty paragraph): new runs formatted like the last one.
  for (; k < runs.length; k++) {
    const items = runs[k]!;
    if (items.length) out += `<${prefix}r>${lastRunRPr}${runContent(prefix, items)}</${prefix}r>`;
  }
  return `${out}</${p.name}>`;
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
      const paragraphs = new Map(model.paragraphs);
      const previous = paragraphs.get(op.at);
      if (op.runs) paragraphs.set(op.at, op.runs.map((r) => r.slice()));
      else paragraphs.delete(op.at);
      return { model: { paragraphs }, inverse: { type: 'docx.setParagraph', at: op.at, runs: previous ? previous.map((r) => r.slice()) : null } };
    },
    serialize(original, model) {
      if (!model.paragraphs.size) return original;
      let xml = pkg.text(main) ?? '';
      // From the end, so earlier positions stay valid.
      for (const at of [...model.paragraphs.keys()].sort((a, b) => b - a)) {
        if (!xml.startsWith('<', at)) throw new Error('This document changed since it was opened.');
        const end = paragraphEnd(xml, at);
        xml = xml.slice(0, at) + patchParagraphXml(xml.slice(at, end), model.paragraphs.get(at)!) + xml.slice(end);
      }
      return patchZip(original, new Map([[entry, new TextEncoder().encode(xml)]]), { archive });
    },
    groupKey: (op) => `paragraph:${op.at}`,
  };
  return { model: { paragraphs: new Map() }, driver };
}

/** A paragraph's content per run, from `parseDocx(…, { sources: true })` (what an editor starts from). */
export function paragraphRuns(p: Paragraph): DocxRunItem[][] {
  const runs: DocxRunItem[][] = [];
  for (const inline of p.inlines) {
    if ((inline.type !== 'text' && inline.type !== 'tab' && inline.type !== 'break') || inline.run === undefined) continue;
    const list = (runs[inline.run] ??= []);
    list.push(inline.type === 'text' ? { t: 'text', v: inline.text } : { t: inline.type === 'tab' ? 'tab' : 'br' });
  }
  for (let i = 0; i < runs.length; i++) runs[i] ??= [];
  return runs;
}
