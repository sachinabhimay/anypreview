/**
 * Links read from documents are untrusted: a file can point a hyperlink at `javascript:…` (which
 * React 18 renders and runs on click), `data:`, `vbscript:` or `file:`. Only these schemes, links
 * within the document (`#…`) and relative links are kept.
 */
const SAFE_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);

/**
 * The link if it is safe to put in an `href`, else undefined. Tabs and newlines anywhere, and
 * control characters and spaces at either end, are removed first, as browsers do when parsing a
 * URL (so `java\tscript:` cannot slip through).
 */
export function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  // Browsers drop tabs and line breaks anywhere, and control characters and spaces at either end
  // (trimmed by hand: an anchored regex for the end backtracks on long runs of spaces).
  const noBreaks = href.replace(/[\t\n\r]/g, '');
  let start = 0;
  let end = noBreaks.length;
  while (start < end && noBreaks.charCodeAt(start) <= 0x20) start++;
  while (end > start && noBreaks.charCodeAt(end - 1) <= 0x20) end--;
  const clean = noBreaks.slice(start, end);
  if (!clean) return undefined;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(clean)?.[1];
  if (scheme === undefined) return clean;
  return SAFE_SCHEMES.has(scheme.toLowerCase()) ? clean : undefined;
}
