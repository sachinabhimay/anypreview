/**
 * Shared OpenDocument (ODF 1.2/1.3) helpers: the package, lengths, and style resolution. ODF
 * documents are mapped onto our existing Word / Excel / PowerPoint models so the same renderers
 * draw them.
 */
import { webImageMime } from '../util/image-mime';
import { OpcPackage } from '../ooxml/package';
import { attr, element, elements, localName, textContent, type XmlElement } from '../xml/parse';

export class OdfPackage {
  readonly pkg: OpcPackage;
  readonly content: XmlElement;
  readonly styles?: XmlElement;
  constructor(bytes: Uint8Array) {
    this.pkg = new OpcPackage(bytes);
    const content = this.pkg.xml('content.xml');
    if (!content) throw new Error('This OpenDocument file has no content.xml.');
    this.content = content;
    this.styles = this.pkg.xml('styles.xml');
  }
  bytes(path: string) {
    return this.pkg.bytes(path.replace(/^\.\//, ''));
  }
}

/** The pictures a document uses, loaded from its package as they are met. */
export class OdfPictures {
  readonly media = new Map<string, { bytes: Uint8Array; mime: string }>();

  constructor(private readonly pkg: OdfPackage) {}

  /** The picture's path in `media`; undefined when it is missing or of a kind browsers cannot show. */
  load(href: string | undefined): string | undefined {
    if (!href) return undefined;
    const path = href.replace(/^\.\//, '');
    if (this.media.has(path)) return path;
    const bytes = this.pkg.bytes(path);
    const mime = webImageMime(path);
    if (!bytes || !mime) return undefined;
    this.media.set(path, { bytes, mime });
    return path;
  }
}

/** ODF length ("2.54cm", "10mm", "1in", "12pt", "1pc", "16px") → CSS px. */
export function lengthPx(v: string | undefined, fallback = 0): number {
  if (!v) return fallback;
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|pc|px)?$/.exec(v.trim());
  if (!m) return fallback;
  const n = Number(m[1]);
  switch (m[2]) {
    case 'cm':
      return (n * 96) / 2.54;
    case 'mm':
      return (n * 96) / 25.4;
    case 'in':
      return n * 96;
    case 'pt':
      return (n * 96) / 72;
    case 'pc':
      return n * 16;
    default:
      return n;
  }
}

/** Font size in points ("12pt", "120%" of a base). */
export function sizePt(v: string | undefined, base: number): number | undefined {
  if (!v) return undefined;
  if (v.endsWith('%')) return (base * Number(v.slice(0, -1))) / 100;
  return (lengthPx(v) * 72) / 96 || undefined;
}

export const color = (v: string | undefined) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined);

/** "0.06pt solid #000000" → width (px), style, colour. */
export function border(v: string | undefined): { width: number; style: string; color: string } | undefined {
  if (!v || v === 'none' || v === 'hidden') return undefined;
  const parts = v.trim().split(/\s+/);
  const width = lengthPx(parts.find((p) => /^[\d.]+(cm|mm|in|pt|pc|px)$/.test(p)), 1) || 1;
  const style = parts.find((p) => /^(solid|dotted|dashed|double|groove|ridge|inset|outset)$/.test(p)) ?? 'solid';
  return { width, style, color: color(parts.find((p) => p.startsWith('#'))) ?? '#000000' };
}

/** Property sets of a style, flattened to attribute maps (local names). */
export interface StyleProps {
  text: Record<string, string>;
  paragraph: Record<string, string>;
  cell: Record<string, string>;
  column: Record<string, string>;
  row: Record<string, string>;
  table: Record<string, string>;
  graphic: Record<string, string>;
  drawingPage: Record<string, string>;
}

const PROP_ELEMENTS: Record<string, keyof StyleProps> = {
  'text-properties': 'text',
  'paragraph-properties': 'paragraph',
  'table-cell-properties': 'cell',
  'table-column-properties': 'column',
  'table-row-properties': 'row',
  'table-properties': 'table',
  'graphic-properties': 'graphic',
  'drawing-page-properties': 'drawingPage',
};

const empty = (): StyleProps => ({ text: {}, paragraph: {}, cell: {}, column: {}, row: {}, table: {}, graphic: {}, drawingPage: {} });

function ownProps(style: XmlElement): StyleProps {
  const out = empty();
  for (const child of elements(style)) {
    const set = PROP_ELEMENTS[localName(child.name)];
    if (!set) continue;
    for (const [k, v] of Object.entries(child.attrs)) out[set][localName(k)] = v;
    // Paragraph tab stops and the like live in children; keep the element for callers that need them.
  }
  return out;
}

/**
 * Style lookup across styles.xml (named, default and automatic styles) and content.xml (automatic
 * styles), following parent-style chains and falling back to the family's default style.
 */
export class OdfStyles {
  private readonly byName = new Map<string, XmlElement>();
  private readonly defaults = new Map<string, XmlElement>();
  private readonly cache = new Map<string, StyleProps>();
  /** Font-face declarations: style:name → font family. */
  readonly fonts = new Map<string, string>();
  readonly pageLayouts = new Map<string, XmlElement>();
  readonly masterPages = new Map<string, XmlElement>();
  readonly listStyles = new Map<string, XmlElement>();

  constructor(pkg: OdfPackage) {
    for (const doc of [pkg.styles, pkg.content]) {
      if (!doc) continue;
      for (const decl of elements(element(doc, 'font-face-decls'), 'font-face')) {
        const name = attr(decl, 'name');
        if (name) this.fonts.set(name, (attr(decl, 'font-family') ?? name).replace(/^['"]|['"]$/g, ''));
      }
      for (const group of ['styles', 'automatic-styles', 'master-styles']) {
        for (const s of elements(element(doc, group))) {
          const kind = localName(s.name);
          const name = attr(s, 'name');
          if (kind === 'default-style') this.defaults.set(attr(s, 'family') ?? '', s);
          else if (kind === 'style' && name) this.byName.set(`${attr(s, 'family')}:${name}`, s);
          else if (kind === 'page-layout' && name) this.pageLayouts.set(name, s);
          else if (kind === 'master-page' && name) this.masterPages.set(name, s);
          else if (kind === 'list-style' && name) this.listStyles.set(name, s);
        }
      }
    }
  }

  element(name: string | undefined, family: string): XmlElement | undefined {
    return name ? this.byName.get(`${family}:${name}`) : undefined;
  }

  /** Merged properties of a style with its ancestors and the family default (nearest wins). */
  props(name: string | undefined, family: string): StyleProps {
    const key = `${family}:${name ?? ''}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const chain: XmlElement[] = [];
    const seen = new Set<string>();
    for (let n = name; n && !seen.has(n) && chain.length < 32; ) {
      seen.add(n);
      const s = this.element(n, family);
      if (!s) break;
      chain.unshift(s);
      n = attr(s, 'parent-style-name');
    }
    const def = this.defaults.get(family);
    if (def) chain.unshift(def);
    const out = empty();
    for (const s of chain) {
      const own = ownProps(s);
      for (const k of Object.keys(out) as Array<keyof StyleProps>) Object.assign(out[k], own[k]);
    }
    this.cache.set(key, out);
    return out;
  }

  /** The font family a text-properties set names (style:font-name refers to a declaration). */
  fontFamily(text: Record<string, string>): string | undefined {
    const decl = text['font-name'];
    return (decl ? this.fonts.get(decl) : undefined) ?? text['font-family']?.replace(/^['"]|['"]$/g, '');
  }
}

/**
 * Plain text of an ODF text element: text:s (spaces), text:tab, text:line-break, and nested spans;
 * notes, annotations and change-tracking markers are skipped.
 */
export function odfText(el: XmlElement): string {
  let out = '';
  for (const c of el.children) {
    if (typeof c === 'string') {
      out += c;
      continue;
    }
    const n = localName(c.name);
    if (n === 's') out += ' '.repeat(Number(attr(c, 'c') ?? 1));
    else if (n === 'tab') out += '\t';
    else if (n === 'line-break') out += '\n';
    else if (n === 'note' || n === 'annotation' || n === 'tracked-changes' || n === 'bookmark' || n === 'soft-page-break') continue;
    else out += odfText(c);
  }
  return out;
}

export { textContent };
