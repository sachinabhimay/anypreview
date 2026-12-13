/**
 * OpenDocument text (.odt) → our DocxDocument model, so the Word page layout renders it.
 * Styles, lists, pages and tables have their own files; this one reads the content.
 */
import type { Block, DocxComment, DocxDocument, DocxNote, DocxSection, Inline, Paragraph, RunStyle } from '../docx/types';
import { safeHref } from '../links';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, odfText, OdfPackage, OdfPictures, OdfStyles } from './common';
import { OdfLists } from './odt-lists';
import { masterPage, textWidth } from './odt-page';
import { borderLine, paragraphStyle, runStyle, tabStops } from './odt-styles';
import { readTable } from './odt-table';

/** Reads the text's content, collecting the notes, comments and pictures it comes across. */
class OdtReader {
  readonly pictures: OdfPictures;
  readonly unsupported = new Set<string>();
  readonly notes: DocxNote[] = [];
  readonly comments: DocxComment[] = [];
  /** Comments whose range is open where we are reading. */
  private readonly activeComments = new Set<string>();
  private readonly lists: OdfLists;
  private readonly defaultRun: RunStyle;
  /** Text area width of the default master page (tables size against it). */
  private readonly textWidth: number;

  constructor(
    readonly pkg: OdfPackage,
    readonly st: OdfStyles,
  ) {
    this.pictures = new OdfPictures(pkg);
    this.lists = new OdfLists(st);
    this.defaultRun = runStyle(st.props(undefined, 'paragraph').text, st, { fontFamily: 'Liberation Serif', size: 12 });
    this.textWidth = textWidth(masterPage(st, undefined));
  }

  /** Inline content of a paragraph / span. */
  private inlines(el: XmlElement, base: RunStyle, out: Inline[], anchors: string[]): void {
    for (const c of el.children) {
      if (typeof c === 'string') {
        if (c) out.push({ type: 'text', text: c, style: base, ...(this.activeComments.size ? { comments: [...this.activeComments] } : {}) });
        continue;
      }
      const n = localName(c.name);
      switch (n) {
        case 'span':
          this.inlines(c, runStyle(this.st.props(attr(c, 'style-name'), 'text').text, this.st, base), out, anchors);
          break;
        case 's':
          out.push({ type: 'text', text: ' '.repeat(Number(attr(c, 'c') ?? 1)), style: base });
          break;
        case 'tab':
          out.push({ type: 'tab', style: base });
          break;
        case 'line-break':
          out.push({ type: 'break' });
          break;
        case 'a': {
          const kids: Inline[] = [];
          this.inlines(c, base, kids, anchors);
          const href = safeHref(attr(c, 'href'));
          if (href) out.push({ type: 'link', href, children: kids });
          else out.push(...kids);
          break;
        }
        case 'bookmark':
        case 'bookmark-start': {
          const name = attr(c, 'name');
          if (name) anchors.push(name);
          break;
        }
        case 'page-number':
          out.push({ type: 'field', field: 'page', style: base });
          break;
        case 'page-count':
          out.push({ type: 'field', field: 'pages', style: base });
          break;
        case 'note': {
          const kind = attr(c, 'note-class') === 'endnote' ? 'endnote' : 'footnote';
          const label = odfText(element(c, 'note-citation') ?? c) || String(this.notes.filter((x) => x.kind === kind).length + 1);
          this.notes.push({ kind, label, blocks: this.blocksOf(element(c, 'note-body')) });
          out.push({ type: 'noteRef', kind, label, style: { ...base, vertAlign: 'superscript' } });
          break;
        }
        case 'annotation': {
          const id = attr(c, 'name') ?? `c${this.comments.length}`;
          this.comments.push({
            id,
            author: odfText(element(c, 'creator') ?? { name: '', attrs: {}, children: [] }) || undefined,
            date: odfText(element(c, 'date') ?? { name: '', attrs: {}, children: [] }) || undefined,
            blocks: this.blocksOf(c, ['creator', 'date']),
          });
          out.push({ type: 'commentRef', id });
          if (attr(c, 'name')) this.activeComments.add(id);
          break;
        }
        case 'annotation-end':
          this.activeComments.delete(attr(c, 'name') ?? '');
          break;
        case 'frame':
          this.frame(c, out);
          break;
        case 'soft-page-break':
        case 'bookmark-end':
        case 'reference-mark':
        case 'sequence-decls':
          break;
        default:
          // Fields and other inline wrappers: keep their visible text.
          this.inlines(c, base, out, anchors);
      }
    }
  }

  private frame(c: XmlElement, out: Inline[]): void {
    const width = lengthPx(attr(c, 'width'), 100);
    const height = lengthPx(attr(c, 'height'), 100);
    const anchor = attr(c, 'anchor-type');
    const g = this.st.props(attr(c, 'style-name'), 'graphic').graphic;
    const wrapMode = g.wrap;
    const wrap = anchor === 'as-char' ? 'inline' : wrapMode === 'none' || wrapMode === 'run-through' || !wrapMode ? 'block' : g['horizontal-pos'] === 'right' || g['horizontal-pos'] === 'outside' ? 'right' : 'left';
    const img = element(c, 'image');
    const box = element(c, 'text-box');
    if (img) {
      const src = this.pictures.load(attr(img, 'href'));
      // ODF keeps a PNG preview of objects it can't embed directly.
      const preview = src ? undefined : this.pictures.load(attr(elements(c, 'image').find((i) => /\.(png|jpe?g)$/i.test(attr(i, 'href') ?? '')), 'href'));
      if (src) out.push({ type: 'image', src, width, height, alt: attr(c, 'name'), wrap });
      else if (preview) out.push({ type: 'image', src: preview, width, height, wrap });
      else {
        this.unsupported.add(element(c, 'object') ? 'embedded objects' : 'some images');
        out.push({ type: 'placeholder', label: element(c, 'object') ? 'Object' : 'Image', width, height, wrap });
      }
    } else if (box) {
      out.push({ type: 'textbox', width, height, blocks: this.blocksOf(box), fill: color(g['fill-color']), border: borderLine(g.border), wrap });
    } else if (element(c, 'object')) {
      this.unsupported.add('embedded objects');
      out.push({ type: 'placeholder', label: 'Object', width, height, wrap });
    }
  }

  /** A text:p / text:h. */
  private paragraph(p: XmlElement, list?: { style?: string; level: number; marker?: string }): Paragraph {
    const styleName = attr(p, 'style-name');
    const props = this.st.props(styleName, 'paragraph');
    const markStyle = runStyle(props.text, this.st, this.defaultRun);
    const out: Inline[] = [];
    const anchors: string[] = [];
    this.inlines(p, markStyle, out, anchors);
    const style = paragraphStyle(props);
    style.tabs = tabStops(styleName, this.st);
    let marker: Paragraph['marker'];
    if (list) {
      const lv = this.lists.level(list.style, list.level);
      const lp = element(lv, 'list-level-properties');
      const align = element(lp, 'list-level-label-alignment');
      if (align) {
        style.indentLeft = lengthPx(attr(align, 'margin-left'));
        style.firstLine = lengthPx(attr(align, 'text-indent'));
      } else if (lp) {
        const before = lengthPx(attr(lp, 'space-before'));
        const label = lengthPx(attr(lp, 'min-label-width'));
        style.indentLeft = before + label;
        style.firstLine = -label;
      }
      if (list.marker !== undefined) marker = { text: list.marker, style: markStyle, suffix: 'tab' };
    }
    const heading = localName(p.name) === 'h' ? Number(attr(p, 'outline-level') ?? 1) : undefined;
    return {
      type: 'paragraph',
      styleId: styleName,
      style,
      markStyle,
      inlines: out,
      marker,
      headingLevel: heading,
      keepNext: props.paragraph['keep-with-next'] === 'always' || heading !== undefined,
      pageBreakBefore: props.paragraph['break-before'] === 'page',
      anchors: anchors.length ? anchors : undefined,
    };
  }

  /** A text:list, its items as paragraphs with markers. */
  private list(el: XmlElement, out: Block[], inherited: string | undefined, level: number, listId: string): void {
    const style = attr(el, 'style-name') ?? inherited;
    const id = level === 1 && attr(el, 'continue-numbering') !== 'true' ? this.lists.newId() : listId;
    for (const item of elements(el)) {
      const n = localName(item.name);
      if (n !== 'list-item' && n !== 'list-header') continue;
      let first = true;
      for (const c of elements(item)) {
        const cn = localName(c.name);
        if (cn === 'p' || cn === 'h') {
          const marker = first && n === 'list-item' ? this.lists.nextMarker(id, style, level) : undefined;
          out.push(this.paragraph(c, { style, level, marker }));
          first = false;
        } else if (cn === 'list') {
          this.list(c, out, style, level + 1, id);
          first = false;
        } else out.push(...this.blocksOf({ name: 'x', attrs: {}, children: [c] }));
      }
    }
  }

  /** Block-level children of a container (body, cell, note, header, text box, section). */
  blocksOf(container: XmlElement | undefined, skip: string[] = []): Block[] {
    const out: Block[] = [];
    for (const c of elements(container)) {
      const n = localName(c.name);
      if (skip.includes(n)) continue;
      if (n === 'p' || n === 'h') out.push(this.paragraph(c));
      else if (n === 'list') this.list(c, out, undefined, 1, this.lists.newId());
      else if (n === 'table') out.push(readTable(c, this.st, this.textWidth, (cell) => this.blocksOf(cell)));
      else if (n === 'section' || n === 'index-body' || n === 'table-of-content' || n === 'alphabetical-index' || n === 'illustration-index' || n === 'bibliography') out.push(...this.blocksOf(n === 'table-of-content' || n.endsWith('index') || n === 'bibliography' ? element(c, 'index-body') ?? c : c));
      else if (n === 'frame') {
        const inl: Inline[] = [];
        this.frame(c, inl);
        if (inl.length) out.push({ type: 'paragraph', style: { indentLeft: 0, indentRight: 0, firstLine: 0, spaceBefore: 0, spaceAfter: 0, widowControl: true }, markStyle: this.defaultRun, inlines: inl });
      }
    }
    return out;
  }
}

/** The body as sections: one for each run of paragraphs on the same master page. */
function readSections(reader: OdtReader): DocxSection[] {
  const body = element(element(reader.pkg.content, 'body'), 'text');
  if (!body) throw new Error('This document has no text body.');
  const masterOf = (p: XmlElement) => {
    for (let n = attr(p, 'style-name'), depth = 0; n && depth < 16; depth++) {
      const s = reader.st.element(n, 'paragraph');
      const m = attr(s, 'master-page-name');
      if (m) return m;
      n = attr(s, 'parent-style-name');
    }
    return undefined;
  };
  const sections: DocxSection[] = [];
  let current: { master?: string; blocks: XmlElement[] } = { master: undefined, blocks: [] };
  const groups: Array<typeof current> = [current];
  for (const c of elements(body)) {
    const n = localName(c.name);
    if (n === 'sequence-decls' || n === 'tracked-changes' || n === 'variable-decls' || n === 'user-field-decls') continue;
    const m = n === 'p' || n === 'h' ? masterOf(c) : undefined;
    if (m && (current.blocks.length || current.master)) {
      current = { master: m, blocks: [] };
      groups.push(current);
    } else if (m) current.master = m;
    current.blocks.push(c);
  }
  groups.forEach((g) => {
    const { page, header, footer } = masterPage(reader.st, g.master);
    const headers = header ? { default: reader.blocksOf(header) } : {};
    const footers = footer ? { default: reader.blocksOf(footer) } : {};
    sections.push({
      page,
      blocks: reader.blocksOf({ name: 'body', attrs: {}, children: g.blocks }),
      headers,
      footers,
      titlePage: false,
      startsNewPage: true,
    });
  });
  // A master-page change starts a new page, so the paragraph's own page break is implied.
  for (const s of sections.slice(1)) {
    const first = s.blocks[0];
    if (first?.type === 'paragraph') first.pageBreakBefore = false;
  }
  if (element(body, 'tracked-changes')) reader.unsupported.add('tracked changes (showing the current text)');
  return sections;
}

export function parseOdt(bytes: Uint8Array): DocxDocument {
  const pkg = new OdfPackage(bytes);
  const reader = new OdtReader(pkg, new OdfStyles(pkg));
  const sections = readSections(reader);
  const { notes, comments, pictures, unsupported } = reader;
  const defaultTabStop = lengthPx(reader.st.props(undefined, 'paragraph').paragraph['tab-stop-distance'], 48) || 48;
  return { sections, notes, comments, media: pictures.media, defaultTabStop, unsupported: [...unsupported] };
}
