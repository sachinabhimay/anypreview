/**
 * Small, fast, non-validating XML parser. Works anywhere JavaScript runs, including Web Workers
 * (where DOMParser does not exist), which is where Office documents will be parsed later.
 *
 * Supports elements, attributes, text, CDATA, comments, processing instructions, DOCTYPE (skipped)
 * and the predefined + numeric character entities. Namespace prefixes are kept in names; use
 * `localName` and the helpers below to match by local name.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** With `positions: true`: where the element starts and ends in the source text. */
  start?: number;
  end?: number;
}

export interface ParseXmlOptions {
  /** Record each element's start and end offset in the source (for patching it later). */
  positions?: boolean;
}

export type XmlNode = XmlElement | string;

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  if (s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, ent: string) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? Number.parseInt(ent.slice(2), 16) : Number.parseInt(ent.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[ent] ?? m;
  });
}

function isNameChar(c: number): boolean {
  // Anything that ends a name: whitespace, '/', '>', '='.
  return !(c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 62 || c === 61);
}

class XmlParseError extends Error {}

export function parseXml(xml: string, options: ParseXmlOptions = {}): XmlElement {
  const positions = options.positions === true;
  const root: XmlElement = { name: '#document', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let i = 0;
  const n = xml.length;
  if (xml.charCodeAt(0) === 0xfeff) i = 1;

  while (i < n) {
    const lt = xml.indexOf('<', i);
    if (lt === -1) {
      pushText(stack[stack.length - 1]!, xml.slice(i));
      break;
    }
    if (lt > i) pushText(stack[stack.length - 1]!, xml.slice(i, lt));

    const next = xml.charCodeAt(lt + 1);
    if (next === 33 /* ! */) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4);
        if (end === -1) throw new XmlParseError('Unterminated comment');
        i = end + 3;
      } else if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9);
        if (end === -1) throw new XmlParseError('Unterminated CDATA');
        stack[stack.length - 1]!.children.push(xml.slice(lt + 9, end));
        i = end + 3;
      } else {
        // DOCTYPE, possibly with an internal subset in [...].
        let depth = 0;
        let j = lt + 2;
        for (; j < n; j++) {
          const c = xml[j];
          if (c === '[') depth++;
          else if (c === ']') depth--;
          else if (c === '>' && depth <= 0) break;
        }
        i = j + 1;
      }
      continue;
    }
    if (next === 63 /* ? */) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) throw new XmlParseError('Unterminated processing instruction');
      i = end + 2;
      continue;
    }
    if (next === 47 /* / */) {
      const end = xml.indexOf('>', lt + 2);
      if (end === -1) throw new XmlParseError('Unterminated end tag');
      const name = xml.slice(lt + 2, end).trim();
      // Pop to the matching element; tolerate mismatches in slightly broken files.
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s]!.name === name) {
          if (positions) for (let k = s; k < stack.length; k++) stack[k]!.end ??= end + 1;
          stack.length = s;
          break;
        }
      }
      i = end + 1;
      continue;
    }

    // Start tag.
    let j = lt + 1;
    while (j < n && isNameChar(xml.charCodeAt(j))) j++;
    const el: XmlElement = { name: xml.slice(lt + 1, j), attrs: {}, children: [] };
    if (positions) el.start = lt;
    let selfClosing = false;
    for (;;) {
      while (j < n && /\s/.test(xml[j]!)) j++;
      const c = xml[j];
      if (c === undefined) throw new XmlParseError(`Unterminated start tag <${el.name}>`);
      if (c === '>') {
        j++;
        break;
      }
      if (c === '/' && xml[j + 1] === '>') {
        selfClosing = true;
        j += 2;
        break;
      }
      const nameStart = j;
      while (j < n && isNameChar(xml.charCodeAt(j))) j++;
      const attrName = xml.slice(nameStart, j);
      while (j < n && /\s/.test(xml[j]!)) j++;
      if (xml[j] !== '=') {
        // Attribute without a value (not valid XML, but harmless).
        if (attrName) el.attrs[attrName] = '';
        else j++;
        continue;
      }
      j++;
      while (j < n && /\s/.test(xml[j]!)) j++;
      const quote = xml[j];
      if (quote !== '"' && quote !== "'") throw new XmlParseError(`Unquoted attribute ${attrName}`);
      const end = xml.indexOf(quote, j + 1);
      if (end === -1) throw new XmlParseError(`Unterminated attribute ${attrName}`);
      el.attrs[attrName] = decodeEntities(xml.slice(j + 1, end));
      j = end + 1;
    }
    stack[stack.length - 1]!.children.push(el);
    if (selfClosing) {
      if (positions) el.end = j;
    } else stack.push(el);
    i = j;
  }

  const first = root.children.find((c): c is XmlElement => typeof c !== 'string');
  if (!first) throw new XmlParseError('No root element');
  return first;
}

function pushText(parent: XmlElement, raw: string) {
  if (parent.name === '#document') return;
  parent.children.push(decodeEntities(raw));
}

// ---------- helpers ----------

export function localName(name: string): string {
  const colon = name.indexOf(':');
  return colon === -1 ? name : name.slice(colon + 1);
}

/** Child elements, optionally filtered by local name. */
export function elements(el: XmlElement | undefined, local?: string): XmlElement[] {
  if (!el) return [];
  const out: XmlElement[] = [];
  for (const c of el.children) {
    if (typeof c !== 'string' && (local === undefined || localName(c.name) === local)) out.push(c);
  }
  return out;
}

/** First child element with this local name. */
export function element(el: XmlElement | undefined, local: string): XmlElement | undefined {
  if (!el) return undefined;
  for (const c of el.children) if (typeof c !== 'string' && localName(c.name) === local) return c;
  return undefined;
}

/** Follow a path of local names, e.g. `path(doc, 'sheetData', 'row')`. */
export function path(el: XmlElement | undefined, ...locals: string[]): XmlElement | undefined {
  let cur = el;
  for (const l of locals) cur = element(cur, l);
  return cur;
}

/** Attribute by local name (ignores the prefix, so `r:id` matches `id`). Exact names win. */
export function attr(el: XmlElement | undefined, name: string): string | undefined {
  if (!el) return undefined;
  const exact = el.attrs[name];
  if (exact !== undefined) return exact;
  for (const k in el.attrs) if (localName(k) === name) return el.attrs[k];
  return undefined;
}

/**
 * Relationship id (`r:id`, or any prefixed `*:id`). Use this instead of attr(el, 'id') on elements
 * that also carry a plain `id`, such as p:sldId.
 */
export function relId(el: XmlElement | undefined): string | undefined {
  if (!el) return undefined;
  if (el.attrs['r:id'] !== undefined) return el.attrs['r:id'];
  for (const k in el.attrs) if (k.endsWith(':id')) return el.attrs[k];
  return undefined;
}

export function numAttr(el: XmlElement | undefined, name: string): number | undefined {
  const v = attr(el, name);
  if (v === undefined || v === '') return undefined;
  const num = Number(v);
  return Number.isFinite(num) ? num : undefined;
}

/** OOXML booleans: "1", "true", "on" are true; a missing attribute uses the default. */
export function boolAttr(el: XmlElement | undefined, name: string, fallback = false): boolean {
  const v = attr(el, name);
  if (v === undefined) return fallback;
  return v === '1' || v === 'true' || v === 'on';
}

/** First descendant with this local name, depth-first. */
export function descendant(el: XmlElement | undefined, local: string): XmlElement | undefined {
  if (!el) return undefined;
  for (const c of el.children) {
    if (typeof c === 'string') continue;
    if (localName(c.name) === local) return c;
    const hit = descendant(c, local);
    if (hit) return hit;
  }
  return undefined;
}

/** Concatenated text of an element and its descendants. */
export function textContent(el: XmlNode | undefined): string {
  if (el === undefined) return '';
  if (typeof el === 'string') return el;
  let s = '';
  for (const c of el.children) s += typeof c === 'string' ? c : textContent(c);
  return s;
}
