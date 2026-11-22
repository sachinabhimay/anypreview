/**
 * Streaming read of a worksheet's <sheetData>: rows and cells straight from the XML text, without
 * building an element tree (which for a 100,000-row sheet holds millions of short-lived objects).
 * Everything else in the worksheet is small and still goes through the normal XML parser.
 */
import { decodeEntities, parseXml, type XmlElement } from '../xml/parse';

export interface RawCell {
  /** Attributes by local name (r, s, t…). */
  attrs: Record<string, string>;
  formula?: string;
  value?: string;
  /** The <is> element of an inline string, parsed on its own (rare, may hold rich text). */
  inline?: XmlElement;
}

/** Split a worksheet into its <sheetData> text and the rest (with an empty <sheetData/> left in place). */
export function splitSheetData(xml: string): { rest: string; sheetData?: string } {
  const open = /<((?:[\w.-]+:)?)sheetData(?=[\s/>])[^>]*?(\/?)>/.exec(xml);
  if (!open) return { rest: xml };
  const prefix = open[1]!;
  if (open[2] === '/') return { rest: xml };
  const start = open.index + open[0].length;
  const close = xml.indexOf(`</${prefix}sheetData>`, start);
  if (close < 0) return { rest: xml };
  return {
    rest: `${xml.slice(0, open.index)}<${prefix}sheetData/>${xml.slice(close + prefix.length + 12)}`,
    sheetData: xml.slice(start, close),
  };
}

const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function readAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR.lastIndex = 0;
  for (let m = ATTR.exec(s); m; m = ATTR.exec(s)) {
    const name = m[1]!;
    const i = name.indexOf(':');
    const v = m[2] ?? m[3] ?? '';
    out[i >= 0 ? name.slice(i + 1) : name] = v.includes('&') ? decodeEntities(v) : v;
  }
  return out;
}

const childRes = new Map<string, { open: RegExp; close: RegExp }>();

/** Text of the first <tag>…</tag> (any prefix) in `inner`, or undefined when absent. */
function childText(inner: string, tag: string): string | undefined {
  let res = childRes.get(tag);
  if (!res) {
    res = { open: new RegExp(`<(?:[\\w.-]+:)?${tag}(?=[\\s/>])[^>]*?(/?)>`, 'g'), close: new RegExp(`</(?:[\\w.-]+:)?${tag}>`, 'g') };
    childRes.set(tag, res);
  }
  res.open.lastIndex = 0;
  const m = res.open.exec(inner);
  if (!m) return undefined;
  if (m[1] === '/') return '';
  const from = res.open.lastIndex;
  res.close.lastIndex = from;
  const end = res.close.exec(inner);
  if (!end) return undefined;
  const text = inner.slice(from, end.index);
  if (text.startsWith('<![CDATA[') && text.endsWith(']]>')) return text.slice(9, -3);
  return text.includes('&') ? decodeEntities(text) : text;
}

/**
 * Call `onRow` for every <row> in sheetData text, in order, with its attributes and cells.
 * Return false from `onRow` to stop early (row limits).
 */
export function scanSheetData(text: string, onRow: (attrs: Record<string, string>, cells: RawCell[]) => boolean | void) {
  const rowRe = /<((?:[\w.-]+:)?)row(?=[\s/>])([^>]*?)(\/?)>/g;
  const cellRe = /<((?:[\w.-]+:)?)c(?=[\s/>])([^>]*?)(\/?)>/g;
  for (let row = rowRe.exec(text); row; row = rowRe.exec(text)) {
    const attrs = readAttrs(row[2]!);
    let inner = '';
    if (row[3] !== '/') {
      const close = text.indexOf(`</${row[1]}row>`, rowRe.lastIndex);
      const end = close < 0 ? text.length : close;
      inner = text.slice(rowRe.lastIndex, end);
      rowRe.lastIndex = end;
    }
    const cells: RawCell[] = [];
    cellRe.lastIndex = 0;
    for (let c = cellRe.exec(inner); c; c = cellRe.exec(inner)) {
      const cell: RawCell = { attrs: readAttrs(c[2]!) };
      if (c[3] !== '/') {
        const close = inner.indexOf(`</${c[1]}c>`, cellRe.lastIndex);
        const end = close < 0 ? inner.length : close;
        const body = inner.slice(cellRe.lastIndex, end);
        cellRe.lastIndex = end;
        if (body) {
          const f = childText(body, 'f');
          if (f) cell.formula = f;
          cell.value = childText(body, 'v');
          if (cell.attrs.t === 'inlineStr') {
            const is = /<((?:[\w.-]+:)?)is(?=[\s/>])[\s\S]*?<\/\1is>/.exec(body);
            if (is) cell.inline = parseXml(is[0].replace(/<(\/?)[\w.-]+:/g, '<$1'));
          }
        }
      }
      cells.push(cell);
    }
    if (onRow(attrs, cells) === false) return;
  }
}
