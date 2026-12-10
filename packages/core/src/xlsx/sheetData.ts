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
  // The tag's end is found with indexOf: a lazy `[^>]*?>` rescans to the end from every
  // <sheetData that has no '>', which is quadratic on a crafted worksheet.
  const open = /<((?:[\w.-]+:)?)sheetData(?=[\s/>])/.exec(xml);
  const end = open ? xml.indexOf('>', open.index + open[0].length) : -1;
  if (!open || end < 0 || xml[end - 1] === '/') return { rest: xml };
  const prefix = open[1]!;
  const start = end + 1;
  const close = xml.indexOf(`</${prefix}sheetData>`, start);
  if (close < 0) return { rest: xml };
  return {
    rest: `${xml.slice(0, open.index)}<${prefix}sheetData/>${xml.slice(close + prefix.length + 12)}`,
    sheetData: xml.slice(start, close),
  };
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
const isAttrNameChar = (c: string | undefined) => c !== undefined && /[\w:.-]/.test(c);

/** `name="value"` pairs of a start tag's attribute text, without namespace prefixes. By hand: a regex backtracks here. */
function readAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  let from = 0;
  for (let eq = s.indexOf('=', from); eq >= 0; eq = s.indexOf('=', from)) {
    let q = eq + 1;
    while (isSpace(s[q])) q++;
    const quote = s[q];
    if (quote !== '"' && quote !== "'") {
      from = eq + 1;
      continue;
    }
    const end = s.indexOf(quote, q + 1);
    if (end < 0) break;
    let nameEnd = eq;
    while (nameEnd > from && isSpace(s[nameEnd - 1])) nameEnd--;
    let nameStart = nameEnd;
    while (nameStart > from && isAttrNameChar(s[nameStart - 1])) nameStart--;
    const name = s.slice(nameStart, nameEnd);
    if (name) {
      const i = name.indexOf(':');
      const v = s.slice(q + 1, end);
      out[i >= 0 ? name.slice(i + 1) : name] = v.includes('&') ? decodeEntities(v) : v;
    }
    from = end + 1;
  }
  return out;
}

const childRes = new Map<string, { open: RegExp; close: RegExp }>();

/** Text of the first <tag>…</tag> (any prefix) in `inner`, or undefined when absent. */
function childText(inner: string, tag: string): string | undefined {
  let res = childRes.get(tag);
  if (!res) {
    res = { open: new RegExp(`<(?:[\\w.-]+:)?${tag}(?=[\\s/>])[^<>]*?(/?)>`, 'g'), close: new RegExp(`</(?:[\\w.-]+:)?${tag}>`, 'g') };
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
  const rowRe = /<((?:[\w.-]+:)?)row(?=[\s/>])([^<>]*?)(\/?)>/g;
  const cellRe = /<((?:[\w.-]+:)?)c(?=[\s/>])([^<>]*?)(\/?)>/g;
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
