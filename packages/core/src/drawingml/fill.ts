import { attr, element, elements, localName, numAttr, type XmlElement } from '../xml/parse';
import { resolveColor, type ColorContext } from './color';
import type { ShapeFill, Line, LineEnd, Shadow } from '../pptx/types';

export const emuPx = (v: number | undefined) => (v ?? 0) / 9525;

const FILL_TAGS = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill']);

/** First fill element among a parent's children (spPr, bgPr, tcPr, ...). */
export function fillElement(parent: XmlElement | undefined): XmlElement | undefined {
  return elements(parent).find((e) => FILL_TAGS.has(localName(e.name)));
}

/**
 * Convert a DrawingML fill element to our model.
 * `resolveImage` turns an r:embed id into a media path.
 */
export function readFill(el: XmlElement | undefined, ctx: ColorContext, resolveImage?: (relId: string) => string | undefined): ShapeFill | undefined {
  if (!el) return undefined;
  switch (localName(el.name)) {
    case 'noFill':
      return { type: 'none' };
    case 'solidFill': {
      const color = resolveColor(el, ctx);
      return color ? { type: 'solid', color } : undefined;
    }
    case 'gradFill': {
      const stops = elements(element(el, 'gsLst'), 'gs')
        .map((gs) => ({ pos: (numAttr(gs, 'pos') ?? 0) / 100000, color: resolveColor(gs, ctx) }))
        .filter((s): s is { pos: number; color: string } => !!s.color)
        .sort((a, b) => a.pos - b.pos);
      if (!stops.length) return undefined;
      const lin = element(el, 'lin');
      const path = element(el, 'path');
      // DrawingML angles run clockwise from "left to right"; CSS 90deg is left to right.
      return { type: 'gradient', stops, angle: (numAttr(lin, 'ang') ?? 0) / 60000 + 90, radial: !!path && attr(path, 'path') !== 'rect' };
    }
    case 'blipFill': {
      const id = attr(element(el, 'blip'), 'embed');
      const src = id && resolveImage ? resolveImage(id) : undefined;
      return src ? { type: 'image', src, mode: element(el, 'tile') ? 'tile' : 'stretch' } : undefined;
    }
    case 'pattFill': {
      // Patterns are approximated by their foreground colour.
      const color = resolveColor(element(el, 'fgClr'), ctx) ?? resolveColor(element(el, 'bgClr'), ctx);
      return color ? { type: 'solid', color } : undefined;
    }
    default:
      return undefined;
  }
}

const DASHES: Record<string, number[]> = {
  dash: [4, 3],
  dashDot: [4, 3, 1, 3],
  dot: [1, 3],
  lgDash: [8, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

const END_SIZES: Record<string, number> = { sm: 2, med: 3, lg: 5 };

function readEnd(el: XmlElement | undefined): LineEnd | undefined {
  const type = attr(el, 'type');
  if (!type || type === 'none') return undefined;
  const size = END_SIZES[attr(el, 'w') ?? 'med'] ?? 3;
  return { type: (['triangle', 'stealth', 'diamond', 'oval', 'arrow'].includes(type) ? type : 'triangle') as LineEnd['type'], size };
}

/** Read an a:ln element. Returns undefined for "no line". `base` supplies inherited values. */
export function readLine(ln: XmlElement | undefined, ctx: ColorContext, base?: Line): Line | undefined {
  if (!ln) return base;
  if (element(ln, 'noFill')) return undefined;
  const fill = element(ln, 'solidFill') ?? element(ln, 'gradFill');
  let color = base?.color;
  if (fill) {
    color = localName(fill.name) === 'gradFill' ? resolveColor(elements(element(fill, 'gsLst'), 'gs')[0], ctx) : resolveColor(fill, ctx);
  }
  if (!color) return undefined;
  const w = numAttr(ln, 'w');
  const width = w !== undefined ? Math.max(0.5, emuPx(w)) : (base?.width ?? 0.75);
  const dash = attr(element(ln, 'prstDash'), 'val');
  const cap = attr(ln, 'cap');
  return {
    color,
    width,
    dash: dash && dash !== 'solid' ? DASHES[dash] : base?.dash,
    cap: cap === 'rnd' ? 'round' : cap === 'sq' ? 'square' : cap === 'flat' ? 'butt' : base?.cap,
    head: readEnd(element(ln, 'headEnd')) ?? base?.head,
    tail: readEnd(element(ln, 'tailEnd')) ?? base?.tail,
  };
}

/** Outer shadow from a:effectLst/a:outerShdw. */
export function readShadow(effectLst: XmlElement | undefined, ctx: ColorContext): Shadow | undefined {
  const sh = element(effectLst, 'outerShdw');
  if (!sh) return undefined;
  const color = resolveColor(sh, ctx);
  if (!color) return undefined;
  const dist = emuPx(numAttr(sh, 'dist'));
  const dir = ((numAttr(sh, 'dir') ?? 0) / 60000) * (Math.PI / 180);
  return { color, blur: emuPx(numAttr(sh, 'blurRad')), dx: Math.cos(dir) * dist, dy: Math.sin(dir) * dist };
}
