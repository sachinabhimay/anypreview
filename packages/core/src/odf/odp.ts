/**
 * OpenDocument presentations (.odp) → our Presentation model, so the slide renderer draws them.
 * Fills, text, shapes and tables have their own files; this one puts the slides together.
 */
import type { Presentation, Slide, SlideElement } from '../pptx/types';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { lengthPx, odfText, OdfPackage, OdfPictures, OdfStyles } from './common';
import { OdpFills } from './odp-fills';
import { OdpShapes } from './odp-shapes';

/** The slide's speaker notes or title, as plain text. */
function frameText(page: XmlElement, kind: 'notes' | 'title'): string | undefined {
  const frame = elements(kind === 'notes' ? element(page, 'notes') : page, 'frame').find((f) => attr(f, 'class') === kind);
  return frame ? elements(element(frame, 'text-box')).map(odfText).join(kind === 'notes' ? '\n' : ' ').trim() || undefined : undefined;
}

/** drawing-page-properties → the slide's transition. */
function transitionOf(pageProps: Record<string, string>): Slide['transition'] {
  const smil = pageProps.type ?? pageProps['transition-type'];
  const speed = pageProps['transition-speed'];
  const durRaw = pageProps.dur;
  const durationMs = durRaw ? Number.parseFloat(durRaw) * (durRaw.endsWith('ms') ? 1 : 1000) : speed === 'slow' ? 1000 : speed === 'fast' ? 500 : 750;
  const sub = pageProps.subtype ?? '';
  if (!smil || smil === 'none') return undefined;
  return {
    type: smil === 'fade' ? 'fade' : smil === 'pushWipe' || smil === 'slideWipe' ? 'push' : smil === 'barWipe' ? 'wipe' : smil === 'zoom' ? 'zoom' : 'fade',
    dir: /fromLeft|leftToRight/.test(sub) ? 'r' : /fromBottom|bottomToTop/.test(sub) ? 'u' : /fromTop|topToBottom/.test(sub) ? 'd' : undefined,
    durationMs,
  };
}

/** Everything drawn on a slide: its master page's elements (when shown), then its own. */
function slideElements(page: XmlElement, master: XmlElement | undefined, shapes: OdpShapes): SlideElement[] {
  const out: SlideElement[] = [];
  for (const c of elements(master)) {
    const e = shapes.read(c, true);
    if (e) out.push({ ...e, inherited: true });
  }
  for (const c of elements(page)) {
    if (localName(c.name) === 'notes' || localName(c.name) === 'forms') continue;
    const e = shapes.read(c, false);
    if (!e) continue;
    // Ids and names for citations of a shape.
    const id = attr(c, 'id') ?? attr(c, 'xml:id');
    const name = attr(c, 'name');
    out.push(id !== undefined || name !== undefined ? { ...e, shapeId: id, shapeName: name } : e);
  }
  return out;
}

export function parseOdp(bytes: Uint8Array): Presentation {
  const pkg = new OdfPackage(bytes);
  const st = new OdfStyles(pkg);
  const unsupported = new Set<string>();
  const pictures = new OdfPictures(pkg);
  const fills = new OdpFills(pkg, pictures, unsupported);
  const shapes = new OdpShapes(st, fills, pictures, unsupported);

  const pres = element(element(pkg.content, 'body'), 'presentation');
  if (!pres) throw new Error('This file has no presentation body.');
  const pages = elements(pres, 'page');
  const firstMaster = st.masterPages.get(attr(pages[0], 'master-page-name') ?? '') ?? [...st.masterPages.values()][0];
  const layout = st.pageLayouts.get(attr(firstMaster, 'page-layout-name') ?? '');
  const pl: Record<string, string> = {};
  for (const [k, v] of Object.entries(element(layout, 'page-layout-properties')?.attrs ?? {})) pl[localName(k)] = v;
  const width = lengthPx(pl['page-width'], 1056);
  const height = lengthPx(pl['page-height'], 594);

  const slides: Slide[] = pages.map((page, i) => {
    const master = st.masterPages.get(attr(page, 'master-page-name') ?? '');
    const pageProps = st.props(attr(page, 'style-name'), 'drawing-page').drawingPage;
    const masterProps = st.props(attr(master, 'style-name'), 'drawing-page').drawingPage;
    const bgProps = pageProps.fill && pageProps.fill !== 'none' ? pageProps : masterProps;
    const background = bgProps.fill && bgProps.fill !== 'none' ? fills.fill(bgProps) : undefined;
    const masterElements = pageProps['background-objects-visible'] === 'false' ? undefined : master;
    return { number: i + 1, hidden: pageProps.visibility === 'hidden', background, elements: slideElements(page, masterElements, shapes), notes: frameText(page, 'notes'), title: frameText(page, 'title'), transition: transitionOf(pageProps) };
  });
  if (!slides.length) throw new Error('This presentation has no slides.');
  return { width, height, slides, media: pictures.media, unsupported: [...unsupported] };
}
