/**
 * In-document search over the rendered DOM. Every DOM-based renderer (Word, PowerPoint, Excel,
 * Markdown, code, CSV, JSON, and PDF through pdf.js's text layer) gets the same matching.
 *
 * Text is read in document order. A match may span inline elements (runs, PDF text spans) but never
 * crosses a block boundary (paragraph, cell, slide shape). Elements marked `data-search-skip` or
 * `aria-hidden="true"` are ignored, as are parts of paragraphs clipped away when split across pages.
 */

export interface SearchOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
}

/** Viewer chrome that holds no document text. */
const SKIP_CLASSES = [
  'dp-toolbar', 'dp-search', 'dp-subbar', 'dp-message', 'dp-image__info',
  'dp-xl__formula', 'dp-xl__rowhead', 'dp-xl__colhead', 'dp-xl__corner', 'dp-xl__tabs', 'dp-xl__status', 'dp-xl__names', 'dp-xl__nameerror', 'dp-xl__notice', 'dp-xl__truncated',
  'dp-docx__notice', 'dp-docx__measure', 'dp-pptx__caption',
];
const skipByClass = (el: Element) => SKIP_CLASSES.some((c) => el.classList.contains(c));
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'TD', 'TH', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'SECTION', 'ARTICLE', 'FIGURE', 'BLOCKQUOTE', 'BR']);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The element whose boundary separates text runs (so matches never jump between paragraphs). */
function blockOf(node: Node, root: Element): Element {
  let el = node.parentElement;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    // pdf.js text layer: spans sit inside one block per page, keep them together.
    if (el.classList.contains('textLayer')) return el;
    el = el.parentElement;
  }
  return root;
}

function isSkipped(el: Element | null, root: Element): boolean {
  for (let e = el; e && e !== root; e = e.parentElement) {
    if (e.hasAttribute('data-search-skip') || e.getAttribute('aria-hidden') === 'true') return true;
    if (e instanceof HTMLElement && (e.hidden || e.tagName === 'SCRIPT' || e.tagName === 'STYLE')) return true;
  }
  return false;
}

/** Ranges clipped away by an overflow-hidden slice (DOCX paragraphs split across pages) are hidden. */
function isClipped(range: Range): boolean {
  const slice = (range.startContainer.parentElement)?.closest('.dp-docx__slice');
  if (!slice) return false;
  const r = range.getBoundingClientRect();
  const s = slice.getBoundingClientRect();
  const midY = (r.top + r.bottom) / 2;
  return midY < s.top || midY > s.bottom;
}

/** The regular expression a search uses (shared by DOM search and text indexes). */
export function buildMatcher(query: string, options: SearchOptions = {}): RegExp {
  const pattern = options.wholeWord ? `(?<![\\p{L}\\p{N}_])${escapeRegExp(query)}(?![\\p{L}\\p{N}_])` : escapeRegExp(query);
  return new RegExp(pattern, options.matchCase ? 'gu' : 'giu');
}

/**
 * Matches in plain text the way DOM search counts them: line ends ("\n") separate blocks, so a
 * match never spans one.
 */
export function countMatches(text: string, re: RegExp): number {
  let n = 0;
  for (const m of text.matchAll(re)) if (m[0].length && !m[0].includes('\n')) n++;
  return n;
}

/**
 * The searchable text under `root` as search reads it: text nodes in document order, "\n" between
 * blocks and at line breaks, skipped elements left out. `nodes` says where each text node starts.
 * `extractText` (and `SearchText` in core) build the same text from the document model.
 */
export function collectText(root: Element): { text: string; nodes: Array<{ node: Text; start: number }> } {
  // Elements are visited so skipped subtrees are rejected whole and <br> line ends (PDF text
  // layers) separate words; text nodes carry the content.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      // Empty paragraphs hold a zero-width space to keep their height: no text.
      if (n.nodeType === Node.TEXT_NODE) return n.nodeValue && n.nodeValue !== '\u200b' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      const el = n as Element;
      if (skipByClass(el) || el.hasAttribute('data-search-skip') || el.getAttribute('aria-hidden') === 'true' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || (el as HTMLElement).hidden) {
        return NodeFilter.FILTER_REJECT;
      }
      return el.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });

  // Concatenate text, inserting a separator between blocks, and remember where each node starts.
  let text = '';
  const nodes: Array<{ node: Text; start: number }> = [];
  let lastBlock: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) {
      text += '\n';
      continue;
    }
    const block = blockOf(n, root);
    if (lastBlock && block !== lastBlock) text += '\n';
    lastBlock = block;
    nodes.push({ node: n as Text, start: text.length });
    text += n.nodeValue!;
  }
  return { text, nodes };
}

/** Find every match of `query` under `root`, in document order. */
export function findMatches(root: Element, query: string, options: SearchOptions = {}): Range[] {
  if (!query) return [];
  if (isSkipped(root, document.documentElement)) return [];
  const { text, nodes } = collectText(root);
  if (!nodes.length) return [];

  const re = buildMatcher(query, options);

  // Map a string offset back to (text node, offset).
  let cursor = 0;
  const locate = (offset: number, end: boolean): [Text, number] => {
    while (cursor < nodes.length - 1 && nodes[cursor + 1]!.start <= offset - (end ? 1 : 0)) cursor++;
    const { node, start } = nodes[cursor]!;
    return [node, Math.min(offset - start, node.length)];
  };

  const ranges: Range[] = [];
  for (const m of text.matchAll(re)) {
    if (!m[0].length || m[0].includes('\n')) continue;
    const [sn, so] = locate(m.index!, false);
    const [en, eo] = locate(m.index! + m[0].length, true);
    const range = document.createRange();
    range.setStart(sn, so);
    range.setEnd(en, eo);
    if (!isClipped(range)) ranges.push(range);
  }
  return ranges;
}

// ---------- highlighting ----------

interface HighlightRegistry {
  set(name: string, h: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => unknown;

const registry = (): HighlightRegistry | undefined => (globalThis.CSS as unknown as { highlights?: HighlightRegistry })?.highlights;
const HighlightClass = (): HighlightCtor | undefined => (globalThis as unknown as { Highlight?: HighlightCtor }).Highlight;

const supportsHighlights = () => !!registry() && !!HighlightClass();

// One pair of highlights for the page, rebuilt from every viewer's matches (CSS can only style
// fixed highlight names, and several viewers may be open at once).
const allMatches = new Map<string, { ranges: Range[]; current: number }>();

function repaint() {
  const reg = registry();
  const H = HighlightClass();
  if (!reg || !H) return;
  const others: Range[] = [];
  const currents: Range[] = [];
  for (const { ranges, current } of allMatches.values()) {
    ranges.forEach((r, i) => (i === current ? currents : others).push(r));
  }
  reg.set('dp-search', new H(...others));
  reg.set('dp-search-current', new H(...currents));
}

/** Highlight a viewer's matches, marking the current one. */
export function paintHighlights(id: string, ranges: Range[], current: number) {
  if (!supportsHighlights()) {
    // No Highlight API: select the current match so it is at least visible.
    const sel = window.getSelection();
    sel?.removeAllRanges();
    if (ranges[current]) sel?.addRange(ranges[current]!);
    return;
  }
  allMatches.set(id, { ranges, current });
  repaint();
}

export function clearHighlights(id: string) {
  allMatches.delete(id);
  repaint();
}

/** Scroll the viewer so a match is comfortably in view. */
export function revealRange(range: Range, scroller: Element) {
  const r = range.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  if (!r.width && !r.height) {
    range.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
    return;
  }
  const margin = 80;
  if (r.top < s.top + margin || r.bottom > s.bottom - margin) scroller.scrollTop += r.top - s.top - s.height / 3;
  if (r.left < s.left + 20 || r.right > s.right - 20) scroller.scrollLeft += r.left - s.left - s.width / 3;
}
