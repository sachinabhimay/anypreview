/**
 * Finding elements in XML text in linear time (SEC3). A regex like `<x[^>]*>[\s\S]*?</x>` rescans to
 * the end of the text from every start tag when the close tag is missing, so a crafted part with
 * many start tags and no close takes quadratic time. This scanner finds each start tag once, looks
 * for its close tag once, and remembers a prefix with no close tag left so later starts don't look
 * again.
 */

export interface XmlElementSpan {
  /** Namespace prefix with its colon ('' when none), as written. */
  prefix: string;
  /** The start tag's attributes, as written (leading space included; no trailing '/'). */
  attrs: string;
  /** Content between the tags; undefined for a self-closing element. */
  inner: string | undefined;
  /** Offsets of the whole element. */
  start: number;
  end: number;
}

const NAME_CHAR = /[\w.-]/;

/**
 * Elements named `local` (any prefix), in document order, not nested in one of their own kind
 * (the first close tag ends one, as a lazy regex would). A start tag broken by a '<' before its '>',
 * or an element without a close tag, is skipped.
 */
export function* xmlElements(xml: string, local: string, from = 0): Generator<XmlElementSpan> {
  const unclosed = new Map<string, number>(); // prefix -> no close tag at or after this offset
  let at = xml.indexOf('<', from);
  while (at >= 0) {
    const span = elementAt(xml, at, local, unclosed);
    if (span) {
      yield span;
      at = xml.indexOf('<', span.end);
    } else at = xml.indexOf('<', at + 1);
  }
}

/** The first element named `local`, or undefined. */
export function firstXmlElement(xml: string, local: string, accept: (e: XmlElementSpan) => boolean = () => true): XmlElementSpan | undefined {
  for (const e of xmlElements(xml, local)) if (accept(e)) return e;
  return undefined;
}

/** Replaces every element named `local` (as xmlElements finds them) with fn's result. */
export function replaceXmlElements(xml: string, local: string, fn: (e: XmlElementSpan, whole: string) => string): string {
  let out = '';
  let last = 0;
  for (const e of xmlElements(xml, local)) {
    out += xml.slice(last, e.start) + fn(e, xml.slice(e.start, e.end));
    last = e.end;
  }
  return last ? out + xml.slice(last) : xml;
}

function elementAt(xml: string, at: number, local: string, unclosed: Map<string, number>): XmlElementSpan | undefined {
  // `<` [prefix:] local, then whitespace, '/' or '>'.
  let i = at + 1;
  let prefix = '';
  if (!xml.startsWith(local, i) || NAME_CHAR.test(xml[i + local.length] ?? '') || xml[i + local.length] === ':') {
    const colon = scanName(xml, i);
    if (colon < 0 || xml[colon] !== ':') return undefined;
    prefix = xml.slice(i, colon + 1);
    i = colon + 1;
    if (!xml.startsWith(local, i)) return undefined;
  }
  const afterName = i + local.length;
  const c = xml[afterName];
  if (c !== '>' && c !== '/' && c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') return undefined;
  // The start tag ends before the next '<' (else it is broken). Searching only up to that '<' keeps
  // the scan linear: the stretches between one '<' and the next don't overlap.
  const lt = xml.indexOf('<', afterName);
  let gt = -1;
  for (let j = afterName, stop = lt < 0 ? xml.length : lt; j < stop; j++) {
    if (xml.charCodeAt(j) === 62 /* > */) {
      gt = j;
      break;
    }
  }
  if (gt < 0) return undefined;
  if (xml[gt - 1] === '/')
    return {
      prefix,
      attrs: xml.slice(afterName, gt - 1),
      inner: undefined,
      start: at,
      end: gt + 1,
    };
  const close = `</${prefix}${local}>`;
  const known = unclosed.get(prefix);
  if (known !== undefined && gt + 1 >= known) return undefined;
  const end = xml.indexOf(close, gt + 1);
  if (end < 0) {
    unclosed.set(prefix, gt + 1);
    return undefined;
  }
  return {
    prefix,
    attrs: xml.slice(afterName, gt),
    inner: xml.slice(gt + 1, end),
    start: at,
    end: end + close.length,
  };
}

/** End of an XML name starting at i (the index of the first character that is not part of it). */
function scanName(xml: string, i: number): number {
  let j = i;
  while (j < xml.length && NAME_CHAR.test(xml[j]!)) j++;
  return j > i ? j : -1;
}
