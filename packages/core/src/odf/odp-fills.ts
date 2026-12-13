/** OpenDocument drawing styles → the slide model's fills and lines. */
import type { Line, ShapeFill } from '../pptx/types';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, type OdfPackage, type OdfPictures } from './common';

/** Fills, with the gradients, hatches and pictures they name. */
export class OdpFills {
  /** Gradients and fill images are named styles in styles.xml. */
  private readonly named = new Map<string, XmlElement>();

  constructor(
    pkg: OdfPackage,
    private readonly pictures: OdfPictures,
    private readonly unsupported: Set<string>,
  ) {
    for (const doc of [pkg.styles, pkg.content]) {
      for (const s of elements(element(doc, 'styles'))) {
        const n = attr(s, 'name');
        if (n) this.named.set(`${localName(s.name)}:${n}`, s);
      }
    }
  }

  /** graphic-properties (or a page's drawing-page-properties) → a fill. */
  fill(g: Record<string, string>): ShapeFill {
    switch (g.fill) {
      case 'none':
        return { type: 'none' };
      case 'gradient': {
        const grad = this.named.get(`gradient:${g['fill-gradient-name']}`);
        const a = color(attr(grad, 'start-color')) ?? '#ffffff';
        const b = color(attr(grad, 'end-color')) ?? '#000000';
        const angleRaw = attr(grad, 'angle') ?? '0';
        const angle = angleRaw.endsWith('deg') ? Number.parseFloat(angleRaw) : Number(angleRaw) / 10;
        const style = attr(grad, 'style');
        if (style === 'axial') return { type: 'gradient', stops: [{ pos: 0, color: b }, { pos: 0.5, color: a }, { pos: 1, color: b }], angle: 180 - angle, radial: false };
        return { type: 'gradient', stops: [{ pos: 0, color: a }, { pos: 1, color: b }], angle: 180 - angle, radial: style === 'radial' || style === 'ellipsoid' };
      }
      case 'bitmap': {
        const img = this.pictures.load(attr(this.named.get(`fill-image:${g['fill-image-name']}`), 'href'));
        return img ? { type: 'image', src: img, mode: g['fill-image-ref-point'] || g.repeat === 'repeat' ? 'tile' : 'stretch' } : { type: 'solid', color: '#cccccc' };
      }
      case 'hatch':
        this.unsupported.add('hatch fills (shown solid)');
        return { type: 'solid', color: color(attr(this.named.get(`hatch:${g['fill-hatch-name']}`), 'color')) ?? '#888888' };
      case 'solid':
        return { type: 'solid', color: color(g['fill-color']) ?? '#729fcf' };
      default:
        return g['fill-color'] ? { type: 'solid', color: color(g['fill-color'])! } : { type: 'none' };
    }
  }
}

/** graphic-properties → a shape's outline. */
export function lineOf(g: Record<string, string>): Line | undefined {
  if (g.stroke === 'none') return undefined;
  const marker = (name: string | undefined, width: string | undefined) => (name ? { type: 'triangle' as const, size: Math.max(1, lengthPx(width, 6) / 4) } : undefined);
  return {
    color: color(g['stroke-color']) ?? '#3465a4',
    width: Math.max(0.75, lengthPx(g['stroke-width'], 1)),
    dash: g.stroke === 'dash' ? [6, 4] : undefined,
    cap: g['stroke-linecap'] === 'round' ? 'round' : g['stroke-linecap'] === 'square' ? 'square' : undefined,
    head: marker(g['marker-start'], g['marker-start-width']),
    tail: marker(g['marker-end'], g['marker-end-width']),
  };
}
