/**
 * A small, strict XML reader for the package checks: enough to walk the parts of an XLSX file and to
 * notice XML that is not well formed (unbalanced tags, stray `<` or `&`, duplicate attributes).
 * Namespaces are not resolved: elements are matched by their local name, as the checks only read
 * SpreadsheetML, relationship and content-type parts.
 */

export interface El {
  /** The qualified name, e.g. `x:row`. */
  name: string;
  /** The name without its prefix, e.g. `row`. */
  local: string;
  attrs: Map<string, string>;
  children: El[];
  /** The element's own text (entities decoded), without its children's text. */
  text: string;
}

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string, where: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&([^;\s&<]*);?/g, (whole, body: string) => {
    if (!whole.endsWith(';')) throw new XmlError(`${where}: a bare "&"`);
    if (body in ENTITIES) return ENTITIES[body]!;
    const num = /^#(x[0-9a-fA-F]+|\d+)$/.exec(body);
    if (!num) throw new XmlError(`${where}: unknown entity &${body};`);
    const code = num[1]!.startsWith('x') ? Number.parseInt(num[1]!.slice(1), 16) : Number(num[1]);
    return String.fromCodePoint(code);
  });
}

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Parses `xml` into a tree; throws `XmlError` when it is not well formed. */
export function parseXml(xml: string, where = 'XML'): El {
  const doc: El = { name: '#document', local: '#document', attrs: new Map(), children: [], text: '' };
  const stack: El[] = [doc];
  let last = 0;
  const text = (s: string) => {
    if (!s) return;
    if (s.includes('<')) throw new XmlError(`${where}: a stray "<" or a tag that does not parse near ${JSON.stringify(s.slice(s.indexOf('<'), s.indexOf('<') + 40))}`);
    const top = stack.at(-1)!;
    if (top === doc) {
      if (s.trim()) throw new XmlError(`${where}: text outside the root element`);
      return;
    }
    top.text += decode(s, where);
  };
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(xml); m; m = TOKEN.exec(xml)) {
    text(xml.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1] !== undefined) {
      if (stack.length > 1) stack.at(-1)!.text += m[1];
      continue;
    }
    const name = m[3];
    if (!name) continue; // comment, processing instruction or DOCTYPE
    if (m[2]) {
      const open = stack.pop();
      if (!open || open === doc || open.name !== name) throw new XmlError(`${where}: </${name}> closes <${open?.name ?? 'nothing'}>`);
      continue;
    }
    const attrs = new Map<string, string>();
    for (const a of (m[4] ?? '').matchAll(ATTR)) {
      if (attrs.has(a[1]!)) throw new XmlError(`${where}: <${name}> has the attribute ${a[1]} twice`);
      attrs.set(a[1]!, decode(a[2] ?? a[3] ?? '', where));
    }
    const el: El = { name, local: name.slice(name.indexOf(':') + 1), attrs, children: [], text: '' };
    const parent = stack.at(-1)!;
    if (parent === doc && doc.children.length) throw new XmlError(`${where}: more than one root element`);
    parent.children.push(el);
    if (!m[5]) stack.push(el);
  }
  text(xml.slice(last));
  if (stack.length > 1) throw new XmlError(`${where}: <${stack.at(-1)!.name}> is not closed`);
  const root = doc.children[0];
  if (!root) throw new XmlError(`${where}: no root element`);
  return root;
}

/** Direct children called `local`. */
export const kids = (el: El | undefined, local: string): El[] => el?.children.filter((c) => c.local === local) ?? [];
/** The first direct child called `local`. */
export const kid = (el: El | undefined, local: string): El | undefined => el?.children.find((c) => c.local === local);

/** Every descendant called `local`, in document order. */
export function descendants(el: El, local: string, out: El[] = []): El[] {
  for (const c of el.children) {
    if (c.local === local) out.push(c);
    descendants(c, local, out);
  }
  return out;
}

/** An attribute by its local name (`r:id` and `id` in another prefix both match `id` only if asked). */
export function attrLocal(el: El, local: string): string | undefined {
  for (const [k, v] of el.attrs) if (k === local || k.endsWith(`:${local}`)) return v;
  return undefined;
}
