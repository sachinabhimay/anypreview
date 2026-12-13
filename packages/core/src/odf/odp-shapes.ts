/** OpenDocument drawing elements (frames, shapes, lines, groups) → the slide model's elements. */
import { presetGeometry } from '../drawingml/geometry';
import type { Box, GeometryPath, GroupElement, ShapeElement, SlideElement } from '../pptx/types';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { lengthPx, type OdfPictures, type OdfStyles, type StyleProps } from './common';
import { enhancedGeometry } from './geometry';
import { lineOf, type OdpFills } from './odp-fills';
import { readTable } from './odp-table';
import { textBody } from './odp-text';

/** LibreOffice draw:type names → DrawingML presets (used when there is no enhanced path). */
const TYPE_TO_PRESET: Record<string, string> = {
  rectangle: 'rect', 'round-rectangle': 'roundRect', ellipse: 'ellipse', circle: 'ellipse', 'isosceles-triangle': 'triangle',
  'right-triangle': 'rtTriangle', diamond: 'diamond', parallelogram: 'parallelogram', trapezoid: 'trapezoid', pentagon: 'pentagon',
  hexagon: 'hexagon', octagon: 'octagon', star4: 'star4', star5: 'star5', star8: 'star8', star24: 'star24', 'right-arrow': 'rightArrow',
  'left-arrow': 'leftArrow', 'up-arrow': 'upArrow', 'down-arrow': 'downArrow', 'left-right-arrow': 'leftRightArrow', 'up-down-arrow': 'upDownArrow',
  cloud: 'cloud', heart: 'heart', smiley: 'smileyFace', sun: 'sun', moon: 'moon', lightning: 'lightningBolt', 'block-arc': 'blockArc', can: 'can',
  cube: 'cube', frame: 'frame', ring: 'donut', 'flowchart-process': 'flowChartProcess', 'flowchart-decision': 'flowChartDecision',
};

/** "rotate (0.52) translate (2cm 3cm)" → our box (rotation about the centre, clockwise degrees). */
function transformBox(transform: string, w: number, h: number): { x: number; y: number; rotation: number } {
  const rot = /rotate\s*\(\s*(-?[\d.e-]+)\s*\)/.exec(transform);
  const tr = /translate\s*\(\s*(\S+)\s+(\S+?)\s*\)/.exec(transform);
  const a = rot ? Number(rot[1]) : 0;
  const tx = tr ? lengthPx(tr[1]) : 0;
  const ty = tr ? lengthPx(tr[2]) : 0;
  // ODF rotates counter-clockwise about the box origin, then translates.
  const cx = Math.cos(-a) * (w / 2) - Math.sin(-a) * (h / 2) + tx;
  const cy = Math.sin(-a) * (w / 2) + Math.cos(-a) * (h / 2) + ty;
  return { x: cx - w / 2, y: cy - h / 2, rotation: (-a * 180) / Math.PI };
}

/** Where a shape is and how it is turned. */
function boxOf(el: XmlElement): Box {
  const w = lengthPx(attr(el, 'width'));
  const h = lengthPx(attr(el, 'height'));
  const transform = attr(el, 'transform');
  if (transform) return { ...transformBox(transform, w, h), w, h, flipH: false, flipV: false };
  return { x: lengthPx(attr(el, 'x')), y: lengthPx(attr(el, 'y')), w, h, rotation: 0, flipH: false, flipV: false };
}

/** From an element's `svg:viewBox` coordinates to its box's. */
function viewBoxScale(el: XmlElement, box: Box): { toX: (x: number) => number; toY: (y: number) => number } {
  const vb = (attr(el, 'viewBox') ?? `0 0 ${box.w} ${box.h}`).split(/\s+/).map(Number);
  const sx = box.w / (vb[2] || 1);
  const sy = box.h / (vb[3] || 1);
  return { toX: (x) => (x - (vb[0] ?? 0)) * sx, toY: (y) => (y - (vb[1] ?? 0)) * sy };
}

/** A polygon's or polyline's points as a path, scaled into its box. */
function pointsPath(el: XmlElement, box: Box, closed: boolean): string {
  const { toX, toY } = viewBoxScale(el, box);
  const pts = (attr(el, 'points') ?? '').trim().split(/\s+/).map((p) => p.split(',').map(Number));
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${toX(x ?? 0)} ${toY(y ?? 0)}`).join(' ');
  return closed ? `${d} Z` : d;
}

/** A draw:path's SVG path, scaled into its box (absolute commands only; relative ones keep their scale). */
function scaledPath(el: XmlElement, box: Box): string {
  const { toX, toY } = viewBoxScale(el, box);
  return (attr(el, 'd') ?? '').replace(/-?\d*\.?\d+(?:e-?\d+)?/gi, (m, off: number, all: string) => {
    // Alternate x / y by counting numbers since the last command letter.
    const before = all.slice(0, off);
    const lastCmd = before.search(/[A-Za-z][^A-Za-z]*$/);
    const count = (before.slice(lastCmd + 1).match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).length;
    return String(count % 2 === 0 ? toX(Number(m)) : toY(Number(m)));
  });
}

/** A straight line or connector: its box, and the line inside it. */
function straightLine(el: XmlElement): { box: Box; d: string } {
  const x1 = lengthPx(attr(el, 'x1'));
  const y1 = lengthPx(attr(el, 'y1'));
  const x2 = lengthPx(attr(el, 'x2'));
  const y2 = lengthPx(attr(el, 'y2'));
  const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 1, h: Math.abs(y2 - y1) || 1, rotation: 0, flipH: false, flipV: false };
  return { box, d: `M${x1 - box.x} ${y1 - box.y} L${x2 - box.x} ${y2 - box.y}` };
}

/** A group: its box is its children's bounding box, and the children move into its coordinates. */
function group(children: SlideElement[]): GroupElement {
  const x = Math.min(...children.map((c) => c.x));
  const y = Math.min(...children.map((c) => c.y));
  const w = Math.max(...children.map((c) => c.x + c.w)) - x;
  const h = Math.max(...children.map((c) => c.y + c.h)) - y;
  return { type: 'group', x, y, w: w || 1, h: h || 1, rotation: 0, flipH: false, flipV: false, children: children.map((c) => ({ ...c, x: c.x - x, y: c.y - y })) };
}

/** Reads drawn elements, noting what it cannot show in `unsupported`. */
export class OdpShapes {
  constructor(
    private readonly st: OdfStyles,
    private readonly fills: OdpFills,
    private readonly pictures: OdfPictures,
    private readonly unsupported: Set<string>,
  ) {}

  private styleOf(el: XmlElement): StyleProps {
    const pres = attr(el, 'presentation-style-name') ?? attr(el, 'style-name');
    const family = attr(el, 'presentation-style-name') || this.st.element(pres, 'presentation') ? 'presentation' : 'graphic';
    return this.st.props(pres, family);
  }

  private shape(el: XmlElement, path: GeometryPath[], props: StyleProps, box: Box): ShapeElement {
    return {
      type: 'shape',
      ...box,
      name: attr(el, 'name'),
      path,
      fill: this.fills.fill(props.graphic),
      line: lineOf(props.graphic),
      text: textBody(element(el, 'text-box') ?? el, props, this.st),
    };
  }

  /** A drawn element; undefined for what is not shown. `master`: on a master page. */
  read(el: XmlElement, master: boolean): SlideElement | undefined {
    const n = localName(el.name);
    // Empty placeholders and master-page placeholder templates are not drawn.
    if (attr(el, 'placeholder') === 'true') return undefined;
    if (master && attr(el, 'class')) return undefined;
    const props = this.styleOf(el);
    switch (n) {
      case 'frame': {
        const box = boxOf(el);
        const img = element(el, 'image');
        const tbl = element(el, 'table');
        if (tbl) return readTable(tbl, box, this.st);
        if (element(el, 'text-box')) return this.shape(el, [], props, box);
        if (img) {
          const src = this.pictures.load(attr(img, 'href'));
          if (src) return { type: 'picture', ...box, src, alt: attr(el, 'name'), crop: { l: 0, t: 0, r: 0, b: 0 } };
          // Objects (charts, formulas) carry a preview image next to them.
          const preview = elements(el, 'image').map((i) => this.pictures.load(attr(i, 'href'))).find(Boolean);
          if (preview) return { type: 'picture', ...box, src: preview, crop: { l: 0, t: 0, r: 0, b: 0 } };
        }
        if (element(el, 'object') || element(el, 'object-ole')) {
          this.unsupported.add('embedded objects');
          return { type: 'placeholder', ...box, label: 'Object' };
        }
        return undefined;
      }
      case 'custom-shape': {
        const box = boxOf(el);
        const geom = element(el, 'enhanced-geometry');
        const type = attr(geom, 'type') ?? '';
        let path = geom ? enhancedGeometry(geom, box.w, box.h) : undefined;
        if (!path) {
          const preset = TYPE_TO_PRESET[type] ?? (type.startsWith('ooxml-') ? type.slice(6) : undefined);
          path = (preset && presetGeometry(preset, box.w, box.h)) || presetGeometry('rect', box.w, box.h)!;
          if (!preset) this.unsupported.add('some custom shapes (drawn as rectangles)');
        }
        box.flipH = attr(geom, 'mirror-horizontal') === 'true';
        box.flipV = attr(geom, 'mirror-vertical') === 'true';
        return this.shape(el, path, props, box);
      }
      case 'rect': {
        const box = boxOf(el);
        const r = lengthPx(attr(el, 'corner-radius'));
        return this.shape(el, presetGeometry(r ? 'roundRect' : 'rect', box.w, box.h)!, props, box);
      }
      case 'ellipse':
      case 'circle': {
        const box = boxOf(el);
        return this.shape(el, presetGeometry('ellipse', box.w, box.h)!, props, box);
      }
      case 'line':
      case 'connector': {
        const { box, d } = straightLine(el);
        return { ...this.shape(el, [{ d, fill: false, stroke: true }], props, box), fill: { type: 'none' } };
      }
      case 'polygon':
      case 'polyline': {
        const box = boxOf(el);
        const closed = n === 'polygon';
        const s = this.shape(el, [{ d: pointsPath(el, box, closed), fill: closed, stroke: true }], props, box);
        return closed ? s : { ...s, fill: { type: 'none' } };
      }
      case 'path': {
        const box = boxOf(el);
        return this.shape(el, [{ d: scaledPath(el, box), fill: true, stroke: true }], props, box);
      }
      case 'g': {
        const children = elements(el).map((c) => this.read(c, master)).filter((c): c is SlideElement => !!c);
        if (!children.length) return undefined;
        return group(children);
      }
      default:
        return undefined;
    }
  }
}
