/**
 * OpenDocument text (.odt) → our DocxDocument model, so the Word page layout renders it.
 */
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { safeHref } from '../links';
import { formatNumber } from '../docx/numbering';
import type { Block, BorderLine, Borders, DocxComment, DocxDocument, DocxNote, DocxSection, Inline, LineSpacing, PageSetup, Paragraph, ParagraphStyle, RunStyle, TabStopDef, Table, TableCell, TableRow } from '../docx/types';
import { border, color, lengthPx, odfText, OdfPackage, OdfStyles, sizePt, type StyleProps } from './common';

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };

function line(v: string | undefined): BorderLine | undefined {
  const b = border(v);
  if (!b) return undefined;
  const style = b.style === 'double' || b.style === 'dotted' || b.style === 'dashed' ? b.style : 'solid';
  return { style, width: b.width, color: b.color };
}

function borders(p: Record<string, string>): Borders | undefined {
  const all = p.border;
  const out: Borders = { top: line(p['border-top'] ?? all), right: line(p['border-right'] ?? all), bottom: line(p['border-bottom'] ?? all), left: line(p['border-left'] ?? all) };
  return out.top || out.right || out.bottom || out.left ? out : undefined;
}

/** text-properties → run style. */
function runStyle(t: Record<string, string>, st: OdfStyles, base: RunStyle): RunStyle {
  const out: RunStyle = { ...base };
  const family = st.fontFamily(t);
  if (family) out.fontFamily = family;
  const size = sizePt(t['font-size'], base.size ?? 12);
  if (size) out.size = size;
  if (t['font-weight']) out.bold = t['font-weight'] === 'bold' || Number(t['font-weight']) >= 600;
  if (t['font-style']) out.italic = t['font-style'] === 'italic' || t['font-style'] === 'oblique';
  const u = t['text-underline-style'];
  if (u) out.underline = u === 'none' ? undefined : t['text-underline-type'] === 'double' ? 'double' : u === 'dotted' ? 'dotted' : u === 'dash' || u === 'long-dash' ? 'dashed' : u === 'wave' ? 'wavy' : t['text-underline-width'] === 'bold' ? 'thick' : 'single';
  if (t['text-underline-color'] && t['text-underline-color'] !== 'font-color') out.underlineColor = color(t['text-underline-color']);
  if (t['text-line-through-style']) out.strike = t['text-line-through-style'] !== 'none';
  if (t.color) out.color = color(t.color);
  if (t['background-color'] && t['background-color'] !== 'transparent') out.highlight = color(t['background-color']);
  const pos = t['text-position'];
  if (pos) out.vertAlign = pos.startsWith('super') || Number.parseFloat(pos) > 0 ? 'superscript' : pos.startsWith('sub') || Number.parseFloat(pos) < 0 ? 'subscript' : undefined;
  if (t['font-variant'] === 'small-caps') out.smallCaps = true;
  if (t['text-transform'] === 'uppercase') out.caps = true;
  if (t['letter-spacing'] && t['letter-spacing'] !== 'normal') out.spacing = lengthPx(t['letter-spacing']);
  if (t.display === 'none') out.hidden = true;
  return out;
}

function lineSpacing(p: Record<string, string>): LineSpacing | undefined {
  const lh = p['line-height'];
  if (lh?.endsWith('%')) return { rule: 'auto', multiple: Number(lh.slice(0, -1)) / 100 };
  if (lh && lh !== 'normal') return { rule: 'exact', px: lengthPx(lh) };
  if (p['line-height-at-least']) return { rule: 'atLeast', px: lengthPx(p['line-height-at-least']) };
  return undefined;
}

export function parseOdt(bytes: Uint8Array): DocxDocument {
  const pkg = new OdfPackage(bytes);
  const st = new OdfStyles(pkg);
  const media = new Map<string, { bytes: Uint8Array; mime: string }>();
  const unsupported = new Set<string>();
  const notes: DocxNote[] = [];
  const comments: DocxComment[] = [];
  const activeComments = new Set<string>();
  const defaultRun = runStyle(st.props(undefined, 'paragraph').text, st, { fontFamily: 'Liberation Serif', size: 12 });
  const defaultTab = lengthPx(st.props(undefined, 'paragraph').paragraph['tab-stop-distance'], 48) || 48;

  // ---------- page setup from master pages ----------
  const pageFor = (masterName: string | undefined) => {
    const master = (masterName && st.masterPages.get(masterName)) || st.masterPages.get('Standard') || [...st.masterPages.values()][0];
    const layout = master ? st.pageLayouts.get(attr(master, 'page-layout-name') ?? '') : undefined;
    const props = (name: string) => {
      const out: Record<string, string> = {};
      const el = element(layout, name);
      if (el) for (const [k, v] of Object.entries(el.attrs)) out[localName(k)] = v;
      return out;
    };
    const pl = props('page-layout-properties');
    const hp = (() => {
      const out: Record<string, string> = {};
      const el = element(element(layout, 'header-style'), 'header-footer-properties');
      if (el) for (const [k, v] of Object.entries(el.attrs)) out[localName(k)] = v;
      return out;
    })();
    const fp = (() => {
      const out: Record<string, string> = {};
      const el = element(element(layout, 'footer-style'), 'header-footer-properties');
      if (el) for (const [k, v] of Object.entries(el.attrs)) out[localName(k)] = v;
      return out;
    })();
    const header = element(master, 'header');
    const footer = element(master, 'footer');
    const top = lengthPx(pl['margin-top'], 76);
    const bottom = lengthPx(pl['margin-bottom'], 76);
    // ODF headers sit inside the top margin area: the body starts below them.
    const headerSpace = header && header.children.length ? lengthPx(hp['min-height'], 0) + lengthPx(hp['margin-bottom'], 0) : 0;
    const footerSpace = footer && footer.children.length ? lengthPx(fp['min-height'], 0) + lengthPx(fp['margin-top'], 0) : 0;
    const cols = element(element(layout, 'page-layout-properties'), 'columns');
    const page: PageSetup = {
      width: lengthPx(pl['page-width'], 794),
      height: lengthPx(pl['page-height'], 1123),
      marginTop: top + headerSpace,
      marginBottom: bottom + footerSpace,
      marginLeft: lengthPx(pl['margin-left'], 76),
      marginRight: lengthPx(pl['margin-right'], 76),
      headerDistance: top,
      footerDistance: bottom,
      columns: Math.max(1, Number(attr(cols, 'column-count') ?? 1)),
      columnGap: lengthPx(attr(cols, 'column-gap'), 48),
      columnSeparator: !!element(cols, 'column-sep'),
    };
    return { page, header: header ? blocksOf(header) : undefined, footer: footer ? blocksOf(footer) : undefined };
  };

  /** Text area width of the default master page (tables size against it). */
  let textWidthPx: number | undefined;
  const textWidth = () => {
    if (textWidthPx !== undefined) return textWidthPx;
    const master = st.masterPages.get('Standard') ?? [...st.masterPages.values()][0];
    const layout = master ? st.pageLayouts.get(attr(master, 'page-layout-name') ?? '') : undefined;
    const pl = element(layout, 'page-layout-properties');
    const get = (k: string) => (pl ? Object.entries(pl.attrs).find(([n]) => localName(n) === k)?.[1] : undefined);
    textWidthPx = lengthPx(get('page-width'), 794) - lengthPx(get('margin-left'), 76) - lengthPx(get('margin-right'), 76);
    return textWidthPx;
  };

  // ---------- lists ----------
  const listCounters = new Map<string, number[]>();
  const listLevel = (styleName: string | undefined, level: number) => {
    const ls = styleName ? st.listStyles.get(styleName) ?? st.element(styleName, 'list') : undefined;
    const lv = elements(ls).find((e) => Number(attr(e, 'level') ?? 0) === level);
    return lv;
  };

  // ---------- paragraphs ----------
  const paraStyle = (p: StyleProps): ParagraphStyle => {
    const pp = p.paragraph;
    const align = pp['text-align'];
    const tabs: TabStopDef[] = [];
    return {
      align: align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : align === 'justify' ? 'justify' : 'left',
      indentLeft: lengthPx(pp['margin-left']),
      indentRight: lengthPx(pp['margin-right']),
      firstLine: lengthPx(pp['text-indent']),
      spaceBefore: lengthPx(pp['margin-top']),
      spaceAfter: lengthPx(pp['margin-bottom']),
      line: lineSpacing(pp),
      shading: pp['background-color'] && pp['background-color'] !== 'transparent' ? color(pp['background-color']) : undefined,
      borders: borders(pp),
      rtl: pp['writing-mode']?.startsWith('rl'),
      tabs: tabs.length ? tabs : undefined,
      widowControl: true,
      keepLines: pp['keep-together'] === 'always',
    };
  };
  const tabStops = (styleName: string | undefined): TabStopDef[] | undefined => {
    const out: TabStopDef[] = [];
    const seen = new Set<string>();
    for (let n = styleName; n && !seen.has(n); ) {
      seen.add(n);
      const s = st.element(n, 'paragraph');
      const ts = element(element(s, 'paragraph-properties'), 'tab-stops');
      for (const t of elements(ts, 'tab-stop')) {
        const type = attr(t, 'type');
        const leader = attr(t, 'leader-text');
        out.push({
          pos: lengthPx(attr(t, 'position')),
          align: type === 'center' ? 'center' : type === 'right' ? 'right' : type === 'char' ? 'decimal' : 'left',
          leader: leader === '.' ? 'dot' : leader === '-' ? 'hyphen' : leader === '_' ? 'underscore' : undefined,
        });
      }
      if (ts) break;
      n = attr(s, 'parent-style-name');
    }
    return out.length ? out.sort((a, b) => a.pos - b.pos) : undefined;
  };

  /** Inline content of a paragraph / span. */
  const inlines = (el: XmlElement, base: RunStyle, out: Inline[], anchors: string[]) => {
    for (const c of el.children) {
      if (typeof c === 'string') {
        if (c) out.push({ type: 'text', text: c, style: base, ...(activeComments.size ? { comments: [...activeComments] } : {}) });
        continue;
      }
      const n = localName(c.name);
      switch (n) {
        case 'span':
          inlines(c, runStyle(st.props(attr(c, 'style-name'), 'text').text, st, base), out, anchors);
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
          inlines(c, base, kids, anchors);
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
          const label = odfText(element(c, 'note-citation') ?? c) || String(notes.filter((x) => x.kind === kind).length + 1);
          notes.push({ kind, label, blocks: blocksOf(element(c, 'note-body')) });
          out.push({ type: 'noteRef', kind, label, style: { ...base, vertAlign: 'superscript' } });
          break;
        }
        case 'annotation': {
          const id = attr(c, 'name') ?? `c${comments.length}`;
          comments.push({
            id,
            author: odfText(element(c, 'creator') ?? { name: '', attrs: {}, children: [] }) || undefined,
            date: odfText(element(c, 'date') ?? { name: '', attrs: {}, children: [] }) || undefined,
            blocks: blocksOf(c, ['creator', 'date']),
          });
          out.push({ type: 'commentRef', id });
          if (attr(c, 'name')) activeComments.add(id);
          break;
        }
        case 'annotation-end':
          activeComments.delete(attr(c, 'name') ?? '');
          break;
        case 'frame':
          frame(c, out);
          break;
        case 'soft-page-break':
        case 'bookmark-end':
        case 'reference-mark':
        case 'sequence-decls':
          break;
        default:
          // Fields and other inline wrappers: keep their visible text.
          inlines(c, base, out, anchors);
      }
    }
  };

  const frame = (c: XmlElement, out: Inline[]) => {
    const width = lengthPx(attr(c, 'width'), 100);
    const height = lengthPx(attr(c, 'height'), 100);
    const anchor = attr(c, 'anchor-type');
    const g = st.props(attr(c, 'style-name'), 'graphic').graphic;
    const wrapMode = g.wrap;
    const wrap = anchor === 'as-char' ? 'inline' : wrapMode === 'none' || wrapMode === 'run-through' || !wrapMode ? 'block' : g['horizontal-pos'] === 'right' || g['horizontal-pos'] === 'outside' ? 'right' : 'left';
    const img = element(c, 'image');
    const box = element(c, 'text-box');
    if (img) {
      const href = attr(img, 'href') ?? '';
      const path = href.replace(/^\.\//, '');
      const bytesOf = pkg.bytes(path);
      const ext = path.split('.').pop()?.toLowerCase() ?? '';
      if (bytesOf && MIME[ext]) {
        media.set(path, { bytes: bytesOf, mime: MIME[ext]! });
        out.push({ type: 'image', src: path, width, height, alt: attr(c, 'name'), wrap });
      } else {
        // ODF keeps a PNG preview of objects it can't embed directly.
        const preview = elements(c, 'image').find((i) => /\.(png|jpe?g)$/i.test(attr(i, 'href') ?? ''));
        const pb = preview ? pkg.bytes((attr(preview, 'href') ?? '').replace(/^\.\//, '')) : undefined;
        if (preview && pb) {
          const p = (attr(preview, 'href') ?? '').replace(/^\.\//, '');
          media.set(p, { bytes: pb, mime: MIME[p.split('.').pop()!.toLowerCase()]! });
          out.push({ type: 'image', src: p, width, height, wrap });
        } else {
          unsupported.add(element(c, 'object') ? 'embedded objects' : 'some images');
          out.push({ type: 'placeholder', label: element(c, 'object') ? 'Object' : 'Image', width, height, wrap });
        }
      }
    } else if (box) {
      out.push({ type: 'textbox', width, height, blocks: blocksOf(box), fill: color(g['fill-color']), border: line(g.border), wrap });
    } else if (element(c, 'object')) {
      unsupported.add('embedded objects');
      out.push({ type: 'placeholder', label: 'Object', width, height, wrap });
    }
  };

  /** A text:p / text:h. */
  const paragraph = (p: XmlElement, list?: { style?: string; level: number; marker?: string }): Paragraph => {
    const styleName = attr(p, 'style-name');
    const props = st.props(styleName, 'paragraph');
    const markStyle = runStyle(props.text, st, defaultRun);
    const out: Inline[] = [];
    const anchors: string[] = [];
    inlines(p, markStyle, out, anchors);
    const style = paraStyle(props);
    style.tabs = tabStops(styleName);
    let marker: Paragraph['marker'];
    if (list) {
      const lv = listLevel(list.style, list.level);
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
  };

  /** Marker text for an item at `level` of a list style, advancing its counter. */
  const nextMarker = (listId: string, styleName: string | undefined, level: number): string | undefined => {
    const lv = listLevel(styleName, level);
    if (!lv) return '•';
    if (localName(lv.name) === 'list-level-style-bullet') return attr(lv, 'bullet-char') ?? '•';
    if (localName(lv.name) !== 'list-level-style-number') return undefined;
    const counters = listCounters.get(listId) ?? [];
    counters[level] = (counters[level] ?? Number(attr(lv, 'start-value') ?? 1) - 1) + 1;
    counters.length = level + 1;
    listCounters.set(listId, counters);
    const fmt = attr(lv, 'num-format') ?? '1';
    const word = fmt === 'a' ? 'lowerLetter' : fmt === 'A' ? 'upperLetter' : fmt === 'i' ? 'lowerRoman' : fmt === 'I' ? 'upperRoman' : fmt === '' ? 'none' : 'decimal';
    const shown = Math.min(Number(attr(lv, 'display-levels') ?? 1), level);
    const parts: string[] = [];
    for (let l = level - shown + 1; l <= level; l++) parts.push(formatNumber(counters[l] ?? 1, word));
    return `${attr(lv, 'num-prefix') ?? ''}${parts.join('.')}${attr(lv, 'num-suffix') ?? ''}`;
  };

  let listSeq = 0;
  const list = (el: XmlElement, out: Block[], inherited: string | undefined, level: number, listId: string) => {
    const style = attr(el, 'style-name') ?? inherited;
    const id = level === 1 && attr(el, 'continue-numbering') !== 'true' ? `l${listSeq++}` : listId;
    for (const item of elements(el)) {
      const n = localName(item.name);
      if (n !== 'list-item' && n !== 'list-header') continue;
      let first = true;
      for (const c of elements(item)) {
        const cn = localName(c.name);
        if (cn === 'p' || cn === 'h') {
          const marker = first && n === 'list-item' ? nextMarker(id, style, level) : undefined;
          out.push(paragraph(c, { style, level, marker }));
          first = false;
        } else if (cn === 'list') {
          list(c, out, style, level + 1, id);
          first = false;
        } else out.push(...blocksOf({ name: 'x', attrs: {}, children: [c] }));
      }
    }
  };

  const table = (el: XmlElement): Table => {
    let columns: number[] = [];
    const rel: number[] = [];
    const walkCols = (p: XmlElement) => {
      for (const c of elements(p)) {
        const n = localName(c.name);
        if (n === 'table-column') {
          const cp = st.props(attr(c, 'style-name'), 'table-column').column;
          const w = lengthPx(cp['column-width'], 96);
          const r = Number.parseFloat(cp['rel-column-width'] ?? '');
          for (let k = 0; k < Math.min(Number(attr(c, 'number-columns-repeated') ?? 1), 256); k++) {
            columns.push(w);
            rel.push(r);
          }
        } else if (n.endsWith('-columns') || n === 'table-column-group') walkCols(c);
      }
    };
    walkCols(el);
    // Columns follow the table's width (relative widths when given), as LibreOffice lays them out.
    const tps = st.props(attr(el, 'style-name'), 'table').table;
    const avail = textWidth() - lengthPx(tps['margin-left']) - lengthPx(tps['margin-right']);
    const target = tps.align === 'margins' || !tps.width ? avail : Math.min(lengthPx(tps.width), avail);
    const sum = columns.reduce((a, b) => a + b, 0);
    if (columns.length && rel.every((r) => r > 0)) {
      const total = rel.reduce((a, b) => a + b, 0);
      const width = tps.align === 'margins' || tps.width ? target : Math.min(sum, target);
      columns = rel.map((r) => (r / total) * width);
    } else if (sum > target && target > 0) columns = columns.map((w) => (w / sum) * target);
    const rows: TableRow[] = [];
    const walkRows = (p: XmlElement, header: boolean) => {
      for (const r of elements(p)) {
        const n = localName(r.name);
        if (n === 'table-header-rows') walkRows(r, true);
        else if (n === 'table-rows' || n === 'table-row-group') walkRows(r, header);
        else if (n === 'table-row') {
          const rp = st.props(attr(r, 'style-name'), 'table-row').row;
          const cells: TableCell[] = [];
          for (const c of elements(r)) {
            if (localName(c.name) !== 'table-cell') continue;
            const cp = st.props(attr(c, 'style-name'), 'table-cell').cell;
            const pad = lengthPx(cp.padding, 2);
            const va = cp['vertical-align'];
            cells.push({
              colSpan: Number(attr(c, 'number-columns-spanned') ?? 1),
              rowSpan: Number(attr(c, 'number-rows-spanned') ?? 1),
              blocks: blocksOf(c),
              shading: cp['background-color'] && cp['background-color'] !== 'transparent' ? color(cp['background-color']) : undefined,
              borders: borders(cp) ?? {},
              vAlign: va === 'middle' ? 'middle' : va === 'bottom' ? 'bottom' : 'top',
              padding: {
                top: lengthPx(cp['padding-top'], pad),
                right: lengthPx(cp['padding-right'], pad),
                bottom: lengthPx(cp['padding-bottom'], pad),
                left: lengthPx(cp['padding-left'], pad),
              },
            });
          }
          const h = lengthPx(rp['row-height'] ?? rp['min-row-height']);
          rows.push({ header, cells, height: h ? { px: h, rule: rp['row-height'] ? 'exact' : 'atLeast' } : undefined });
        }
      }
    };
    walkRows(el, false);
    const tp = st.props(attr(el, 'style-name'), 'table').table;
    const align = tp.align;
    return { type: 'table', columns, align: align === 'center' ? 'center' : align === 'right' ? 'right' : 'left', indent: lengthPx(tp['margin-left']), rows };
  };

  /** Block-level children of a container (body, cell, note, header, text box, section). */
  function blocksOf(container: XmlElement | undefined, skip: string[] = []): Block[] {
    const out: Block[] = [];
    for (const c of elements(container)) {
      const n = localName(c.name);
      if (skip.includes(n)) continue;
      if (n === 'p' || n === 'h') out.push(paragraph(c));
      else if (n === 'list') list(c, out, undefined, 1, `l${listSeq++}`);
      else if (n === 'table') out.push(table(c));
      else if (n === 'section' || n === 'index-body' || n === 'table-of-content' || n === 'alphabetical-index' || n === 'illustration-index' || n === 'bibliography') out.push(...blocksOf(n === 'table-of-content' || n.endsWith('index') || n === 'bibliography' ? element(c, 'index-body') ?? c : c));
      else if (n === 'frame') {
        const inl: Inline[] = [];
        frame(c, inl);
        if (inl.length) out.push({ type: 'paragraph', style: { indentLeft: 0, indentRight: 0, firstLine: 0, spaceBefore: 0, spaceAfter: 0, widowControl: true }, markStyle: defaultRun, inlines: inl });
      }
    }
    return out;
  }

  // ---------- body, split into sections at master-page changes ----------
  const body = element(element(pkg.content, 'body'), 'text');
  if (!body) throw new Error('This document has no text body.');
  const masterOf = (p: XmlElement) => {
    for (let n = attr(p, 'style-name'), depth = 0; n && depth < 16; depth++) {
      const s = st.element(n, 'paragraph');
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
    const { page, header, footer } = pageFor(g.master);
    sections.push({
      page,
      blocks: blocksOf({ name: 'body', attrs: {}, children: g.blocks }),
      headers: header ? { default: header } : {},
      footers: footer ? { default: footer } : {},
      titlePage: false,
      startsNewPage: true,
    });
  });
  // A master-page change starts a new page, so the paragraph's own page break is implied.
  for (const s of sections.slice(1)) {
    const first = s.blocks[0];
    if (first?.type === 'paragraph') first.pageBreakBefore = false;
  }
  if (element(body, 'tracked-changes')) unsupported.add('tracked changes (showing the current text)');

  return { sections, notes, comments, media, defaultTabStop: defaultTab, unsupported: [...unsupported] };
}
