/**
 * The viewer's search and citation highlight colours, for documents drawn in a same-origin frame
 * (HTML email bodies, HTML pages without scripts): the frame does not get the viewer's stylesheet.
 */
export const FRAME_HIGHLIGHT_CSS =
  '::highlight(dp-search){background-color:rgba(255,200,0,.45);color:inherit}::highlight(dp-search-current){background-color:rgba(255,128,0,.75);color:inherit}' +
  '::highlight(dp-citation){background-color:rgba(56,132,255,.24);color:inherit}::highlight(dp-citation-active){background-color:rgba(56,132,255,.5);color:inherit}' +
  '@media (forced-colors:active){::highlight(dp-citation){background-color:Mark;color:MarkText}::highlight(dp-citation-active){background-color:Highlight;color:HighlightText}}';

/**
 * Whether the viewer may read a frame drawn from `srcdoc`: only while it still shows that document.
 * A page that navigates itself (a `<meta http-equiv="refresh">`, a link targeting itself) shows
 * something else, which search and citations must not read.
 */
export function showsOwnDocument(frame: HTMLIFrameElement): boolean {
  try {
    return frame.contentDocument?.URL === 'about:srcdoc';
  } catch {
    return false;
  }
}

/**
 * Inserts `content` right after the first `<tag …>` start tag of an HTML document, or returns
 * undefined when there is none. A linear scan (SEC3): `/<head(\s[^>]*)?>/` rescans to the next '>'
 * from every '<head', which is quadratic on a crafted document with many of them and no '>'.
 */
export function insertAfterStartTag(html: string, tag: 'head' | 'html', content: (startTag: string) => string): string | undefined {
  const at = new RegExp(`<${tag}[\\s>]`, 'i').exec(html)?.index;
  if (at === undefined) return undefined;
  const gt = html.indexOf('>', at);
  if (gt < 0) return undefined;
  const startTag = html.slice(at, gt + 1);
  return html.slice(0, at) + content(startTag) + html.slice(gt + 1);
}
