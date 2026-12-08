/**
 * Accepting and rejecting Word tracked changes in word/document.xml (E4C). Only the elements that
 * hold a decided change (and the paragraphs that join when a paragraph mark goes) are rewritten;
 * everything else is copied from the source text as it was.
 *
 * - Inserted or moved-here content (`w:ins`, `w:moveTo`): accepting unwraps it, rejecting removes it.
 * - Deleted or moved-away content (`w:del`, `w:moveFrom`): accepting removes it, rejecting unwraps it
 *   and turns its `w:delText` back into `w:t` (and `w:delInstrText` into `w:instrText`).
 * - Formatting changes (`w:rPrChange`, `w:pPrChange`): accepting drops the record of the old
 *   formatting, rejecting puts the old formatting back.
 * - Paragraph marks (`w:pPr/w:rPr/w:ins|del`): the mark's record goes; when the mark itself goes
 *   (insertion rejected, deletion accepted) the paragraph joins the next one. The joined paragraph
 *   keeps the first one's properties and the last one's mark (its run properties and section break).
 * - Table rows (`w:trPr/w:ins|del`): the record goes, or the row (and a table left with no rows).
 *
 * Changes are named by where their element starts in the source (`DocxRevision.at`).
 */
import { elements, localName, parseXml, type XmlElement } from '../xml/parse';

export type RevisionDecision = 'accept' | 'reject';

const CONTENT = new Set(['ins', 'del', 'moveFrom', 'moveTo']);
const adds = (name: string) => name === 'ins' || name === 'moveTo';

/** Rewritten paragraphs (text edits), by where they start: written instead of the source. */
export interface ParagraphWriter {
  has(at: number): boolean;
  write(at: number): string;
}

/**
 * document.xml with the decided changes applied, and `paragraphs` (text edits) written in place.
 * `decisions` maps a change's position to accept or reject.
 */
export function resolveRevisions(source: string, decisions: ReadonlyMap<number, RevisionDecision>, paragraphs?: ParagraphWriter & { positions: Iterable<number> }): string {
  const root = parseXml(source, { positions: true });
  const touched = [...decisions.keys(), ...(paragraphs?.positions ?? [])].sort((a, b) => a - b);
  /** Is any decided change or edited paragraph inside `el`? */
  const touches = (el: XmlElement) => {
    let lo = 0;
    let hi = touched.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (touched[mid]! < el.start!) lo = mid + 1;
      else hi = mid;
    }
    return lo < touched.length && touched[lo]! < el.end!;
  };
  const slice = (el: XmlElement) => source.slice(el.start, el.end);
  const prefixOf = (el: XmlElement) => (el.name.includes(':') ? el.name.slice(0, el.name.indexOf(':') + 1) : '');

  /** The change recorded on a paragraph mark or table row (`w:rPr` / `w:trPr` child), if decided. */
  const markChange = (props: XmlElement | undefined) => {
    const el = elements(props).find((c) => CONTENT.has(localName(c.name)));
    const d = el && decisions.get(el.start!);
    return el && d ? { el, d } : undefined;
  };
  const gone = (change: { el: XmlElement; d: RevisionDecision } | undefined) => !!change && adds(localName(change.el.name)) !== (change.d === 'accept');
  const pPrOf = (p: XmlElement) => elements(p).find((c) => localName(c.name) === 'pPr');
  const markGone = (p: XmlElement) => gone(markChange(elements(pPrOf(p)).find((c) => localName(c.name) === 'rPr')));
  const rowGone = (tr: XmlElement) => gone(markChange(elements(tr).find((c) => localName(c.name) === 'trPr')));

  /** Deleted text restored: `w:delText` becomes `w:t`, `w:delInstrText` becomes `w:instrText`. */
  const restored = (el: XmlElement) => {
    const name = localName(el.name);
    const to = name === 'delText' ? 't' : 'instrText';
    const prefix = prefixOf(el);
    const xml = slice(el);
    const openEnd = xml.indexOf('>');
    const selfClosing = xml[openEnd - 1] === '/';
    const open = `<${prefix}${to}${xml.slice(1 + el.name.length, openEnd + 1)}`;
    return selfClosing ? open : `${open}${xml.slice(openEnd + 1, xml.length - el.name.length - 3)}</${prefix}${to}>`;
  };

  /** An element's opening tag (a self-closing one opened). */
  const openTag = (el: XmlElement) => {
    const end = source.indexOf('>', el.start!);
    const tag = source.slice(el.start, end + 1);
    return tag.endsWith('/>') ? `${tag.slice(0, -2).trimEnd()}>` : tag;
  };

  /** Children written in order, with the source text between them; `restore` inside rejected deletions. */
  const inner = (el: XmlElement, restore: boolean): string => {
    const kids = elements(el);
    if (!kids.length) {
      const xml = slice(el);
      const openEnd = xml.indexOf('>');
      return xml[openEnd - 1] === '/' ? '' : xml.slice(openEnd + 1, xml.length - el.name.length - 3);
    }
    let out = '';
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i]!;
      if (i > 0) out += source.slice(kids[i - 1]!.end, kid.start);
      // Paragraphs whose mark goes join the paragraphs after them.
      if (localName(kid.name) === 'p' && markGone(kid)) {
        const group = [kid];
        while (markGone(group[group.length - 1]!) && kids[i + 1] && localName(kids[i + 1]!.name) === 'p') group.push(kids[++i]!);
        out += group.length > 1 ? joined(group, restore) : write(kid, localName(el.name), restore);
        continue;
      }
      out += write(kid, localName(el.name), restore);
    }
    return out;
  };
  const wrapped = (el: XmlElement, restore: boolean) => {
    const kids = elements(el);
    if (!kids.length) return slice(el);
    return source.slice(el.start, kids[0]!.start) + inner(el, restore) + source.slice(kids[kids.length - 1]!.end, el.end);
  };

  /** A paragraph's properties in schema order: base properties, mark run properties, section, change. */
  const pPrParts = (pPr: XmlElement | undefined, restore: boolean) => {
    const kids = elements(pPr);
    const change = kids.find((c) => localName(c.name) === 'pPrChange');
    const d = change && decisions.get(change.start!);
    const base = d === 'reject' ? elements(elements(change).find((c) => localName(c.name) === 'pPr')) : kids.filter((c) => !['rPr', 'sectPr', 'pPrChange'].includes(localName(c.name)));
    return {
      base: base.map((c) => write(c, 'pPr', restore)).join(''),
      rPr: kids.find((c) => localName(c.name) === 'rPr'),
      sectPr: kids.find((c) => localName(c.name) === 'sectPr'),
      change: change && !d ? slice(change) : '',
    };
  };

  /** Paragraphs joined into one: the first's properties, the last's mark, everyone's content. */
  const joined = (group: XmlElement[], restore: boolean) => {
    const first = group[0]!;
    const last = group[group.length - 1]!;
    const fp = pPrOf(first);
    const parts = pPrParts(fp, restore);
    const lastParts = pPrParts(pPrOf(last), restore);
    const props = parts.base + (lastParts.rPr ? write(lastParts.rPr, 'pPr', restore) : '') + (lastParts.sectPr ? slice(lastParts.sectPr) : '') + parts.change;
    const prefix = prefixOf(first);
    const pPr = fp ? `${openTag(fp)}${props}</${fp.name}>` : props ? `<${prefix}pPr>${props}</${prefix}pPr>` : '';
    const content = group.map((p) => elements(p).filter((c) => localName(c.name) !== 'pPr').map((c) => write(c, 'p', restore)).join('')).join('');
    return `${openTag(first)}${pPr}${content}</${first.name}>`;
  };

  function write(el: XmlElement, parent: string, restore: boolean): string {
    const name = localName(el.name);
    if (restore && (name === 'delText' || name === 'delInstrText')) return restored(el);
    if (!touches(el) && !restore) return slice(el);
    if (name === 'p' && paragraphs?.has(el.start!)) return paragraphs.write(el.start!);
    const d = decisions.get(el.start!);
    if (CONTENT.has(name) && d) {
      // On a paragraph mark or a row, only the record goes; what it does is done by the paragraph or row.
      if (parent === 'rPr' || parent === 'trPr') return '';
      if (adds(name) !== (d === 'accept')) return '';
      return inner(el, restore || !adds(name));
    }
    if ((name === 'rPrChange' || name === 'pPrChange') && d) return '';
    if (name === 'rPr') {
      const change = elements(el).find((c) => localName(c.name) === 'rPrChange');
      if (change && decisions.get(change.start!) === 'reject') {
        const old = elements(change).find((c) => localName(c.name) === 'rPr');
        return `${openTag(el)}${old ? inner(old, restore) : ''}</${el.name}>`;
      }
    }
    if (name === 'pPr') {
      const change = elements(el).find((c) => localName(c.name) === 'pPrChange');
      if (change && decisions.get(change.start!) === 'reject') {
        const parts = pPrParts(el, restore);
        return `${openTag(el)}${parts.base}${parts.rPr ? write(parts.rPr, 'pPr', restore) : ''}${parts.sectPr ? slice(parts.sectPr) : ''}</${el.name}>`;
      }
    }
    if (name === 'tr' && rowGone(el)) return '';
    if (name === 'tbl') {
      const rows = elements(el).filter((c) => localName(c.name) === 'tr');
      if (rows.length && rows.every(rowGone)) return '';
    }
    return wrapped(el, restore);
  }

  return source.slice(0, root.start) + write(root, '', false) + source.slice(root.end);
}
