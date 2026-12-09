/**
 * OpenDocument presentations (.odp) → our Presentation model, so the slide renderer draws them.
 */
import { presetGeometry } from '../drawingml/geometry';
import { safeHref } from '../links';
import type { GeometryPath, Line, Presentation, ShapeElement, ShapeFill, Slide, SlideElement, SlideTableCell, SlideTextRun, TableElement, TextBody, TextParagraph } from '../pptx/types';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, odfText, OdfPackage, OdfStyles, sizePt, type StyleProps } from './common';
import { enhancedGeometry } from './geometry';

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' };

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

export function parseOdp(bytes: Uint8Array): Presentation {
  const pkg = new OdfPackage(bytes);
  const st = new OdfStyles(pkg);
  const media = new Map<string, { bytes: Uint8Array; mime: string }>();
  const unsupported = new Set<string>();

  // Gradients and fill images are named styles in styles.xml.
  const named = new Map<string, XmlElement>();
  for (const doc of [pkg.styles, pkg.content]) for (const s of elements(element(doc, 'styles'))) {
    const n = attr(s, 'name');
    if (n) named.set(`${localName(s.name)}:${n}`, s);
  }

  const image = (href: string | undefined): string | undefined => {
    if (!href) return undefined;
    const path = href.replace(/^\.\//, '');
    if (media.has(path)) return path;
    const b = pkg.bytes(path);
    const mime = MIME[path.split('.').pop()?.toLowerCase() ?? ''];
    if (!b || !mime) return undefined;
    media.set(path, { bytes: b, mime });
    return path;
  };

  const fillOf = (g: Record<string, string>): ShapeFill => {
    switch (g.fill) {
      case 'none':
        return { type: 'none' };
      case 'gradient': {
        const grad = named.get(`gradient:${g['fill-gradient-name']}`);
        const a = color(attr(grad, 'start-color')) ?? '#ffffff';
        const b = color(attr(grad, 'end-color')) ?? '#000000';
        const angleRaw = attr(grad, 'angle') ?? '0';
        const angle = angleRaw.endsWith('deg') ? Number.parseFloat(angleRaw) : Number(angleRaw) / 10;
        const style = attr(grad, 'style');
        if (style === 'axial') return { type: 'gradient', stops: [{ pos: 0, color: b }, { pos: 0.5, color: a }, { pos: 1, color: b }], angle: 180 - angle, radial: false };
        return { type: 'gradient', stops: [{ pos: 0, color: a }, { pos: 1, color: b }], angle: 180 - angle, radial: style === 'radial' || style === 'ellipsoid' };
      }
      case 'bitmap': {
        const img = image(attr(named.get(`fill-image:${g['fill-image-name']}`), 'href'));
        return img ? { type: 'image', src: img, mode: g['fill-image-ref-point'] || g.repeat === 'repeat' ? 'tile' : 'stretch' } : { type: 'solid', color: '#cccccc' };
      }
      case 'hatch':
        unsupported.add('hatch fills (shown solid)');
        return { type: 'solid', color: color(attr(named.get(`hatch:${g['fill-hatch-name']}`), 'color')) ?? '#888888' };
      case 'solid':
        return { type: 'solid', color: color(g['fill-color']) ?? '#729fcf' };
      default:
        return g['fill-color'] ? { type: 'solid', color: color(g['fill-color'])! } : { type: 'none' };
    }
  };

  const lineOf = (g: Record<string, string>): Line | undefined => {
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
  };

  // ---------- text ----------
  const runOf = (t: Record<string, string>, base: TextParagraph['runs'][number] | { size: number }): Omit<SlideTextRun, 'text'> => {
    const size = sizePt(t['font-size'], base.size) ?? base.size;
    const pos = t['text-position'];
    return {
      ...base,
      size,
      font: st.fontFamily(t) ?? ('font' in base ? base.font : undefined),
      bold: t['font-weight'] ? t['font-weight'] === 'bold' || Number(t['font-weight']) >= 600 : 'bold' in base ? base.bold : undefined,
      italic: t['font-style'] ? t['font-style'] === 'italic' : 'italic' in base ? base.italic : undefined,
      underline: t['text-underline-style'] ? t['text-underline-style'] !== 'none' : 'underline' in base ? base.underline : undefined,
      strike: t['text-line-through-style'] ? t['text-line-through-style'] !== 'none' : 'strike' in base ? base.strike : undefined,
      color: color(t.color) ?? ('color' in base ? base.color : undefined),
      baseline: pos ? (pos.startsWith('super') || Number.parseFloat(pos) > 0 ? 30 : pos.startsWith('sub') || Number.parseFloat(pos) < 0 ? -25 : undefined) : undefined,
    };
  };

  const textBody = (container: XmlElement, props: StyleProps): TextBody | undefined => {
    const g = props.graphic;
    const baseRun = runOf(props.text, { size: 18 });
    const paragraphs: TextParagraph[] = [];
    const para = (p: XmlElement, level: number, bullet?: TextParagraph['bullet']) => {
      const pp = st.props(attr(p, 'style-name'), 'paragraph');
      const pa = { ...props.paragraph, ...pp.paragraph };
      const run0 = runOf(pp.text, baseRun as SlideTextRun);
      const runs: SlideTextRun[] = [];
      const walk = (el: XmlElement, style: Omit<SlideTextRun, 'text'>, link?: string) => {
        for (const c of el.children) {
          if (typeof c === 'string') {
            if (c) runs.push({ ...style, text: c, link });
            continue;
          }
          const n = localName(c.name);
          if (n === 'span') walk(c, runOf(st.props(attr(c, 'style-name'), 'text').text, style as SlideTextRun), link);
          else if (n === 'a') walk(c, style, safeHref(attr(c, 'href')));
          else if (n === 'line-break') runs.push({ ...style, text: '', isBreak: true });
          else if (n === 's') runs.push({ ...style, text: ' '.repeat(Number(attr(c, 'c') ?? 1)), link });
          else if (n === 'tab') runs.push({ ...style, text: '\t', link });
          else runs.push({ ...style, text: odfText(c), link });
        }
      };
      walk(p, run0);
      const align = pa['text-align'];
      const lh = pa['line-height'];
      paragraphs.push({
        align: align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : align === 'justify' ? 'justify' : 'left',
        level,
        marginLeft: lengthPx(pa['margin-left']),
        indent: lengthPx(pa['text-indent']),
        spaceBefore: lengthPx(pa['margin-top']),
        spaceAfter: lengthPx(pa['margin-bottom']),
        lineSpacing: lh?.endsWith('%') ? { pct: Number(lh.slice(0, -1)) } : lh && lh !== 'normal' ? { pt: (lengthPx(lh) * 72) / 96 } : undefined,
        bullet,
        runs,
        endSize: run0.size,
      });
    };
    const list = (el: XmlElement, level: number, styleName: string | undefined) => {
      const ls = attr(el, 'style-name') ?? styleName;
      const lsEl = ls ? st.listStyles.get(ls) : undefined;
      const lv = elements(lsEl).find((e) => Number(attr(e, 'level')) === level);
      let counter = 0;
      for (const item of elements(el)) {
        for (const c of elements(item)) {
          const n = localName(c.name);
          if (n === 'p' || n === 'h') {
            counter++;
            let bullet: TextParagraph['bullet'];
            if (lv && localName(lv.name) === 'list-level-style-bullet') bullet = { text: attr(lv, 'bullet-char') ?? '•', color: color(attr(element(lv, 'text-properties'), 'color')) };
            else if (lv && localName(lv.name) === 'list-level-style-number') bullet = { text: `${attr(lv, 'num-prefix') ?? ''}${counter}${attr(lv, 'num-suffix') ?? '.'}` };
            // Presentation outlines are lists without a visible bullet when the style says none.
            para(c, level - 1, localName(item.name) === 'list-header' ? undefined : bullet);
          } else if (n === 'list') list(c, level + 1, ls);
        }
      }
    };
    for (const c of elements(container)) {
      const n = localName(c.name);
      if (n === 'p' || n === 'h') para(c, 0);
      else if (n === 'list') list(c, 1, undefined);
    }
    if (!paragraphs.length || paragraphs.every((p) => !p.runs.some((r) => r.text.trim()))) return undefined;
    const va = g['textarea-vertical-align'];
    return {
      insets: { l: lengthPx(g['padding-left'], 9.6), t: lengthPx(g['padding-top'], 4.8), r: lengthPx(g['padding-right'], 9.6), b: lengthPx(g['padding-bottom'], 4.8) },
      anchor: va === 'middle' ? 'middle' : va === 'bottom' ? 'bottom' : 'top',
      anchorCenter: g['textarea-horizontal-align'] === 'center',
      wrap: g['wrap-option'] !== 'no-wrap',
      fontScale: 1,
      lineReduction: 0,
      columns: 1,
      paragraphs,
    };
  };

  // ---------- shapes ----------
  const styleOf = (el: XmlElement): StyleProps => {
    const pres = attr(el, 'presentation-style-name') ?? attr(el, 'style-name');
    const family = attr(el, 'presentation-style-name') || st.element(pres, 'presentation') ? 'presentation' : 'graphic';
    return st.props(pres, family);
  };
  const boxOf = (el: XmlElement) => {
    const w = lengthPx(attr(el, 'width'));
    const h = lengthPx(attr(el, 'height'));
    const transform = attr(el, 'transform');
    if (transform) return { ...transformBox(transform, w, h), w, h, flipH: false, flipV: false };
    return { x: lengthPx(attr(el, 'x')), y: lengthPx(attr(el, 'y')), w, h, rotation: 0, flipH: false, flipV: false };
  };

  const shape = (el: XmlElement, path: GeometryPath[], props: StyleProps, box = boxOf(el)): ShapeElement => ({
    type: 'shape',
    ...box,
    name: attr(el, 'name'),
    path,
    fill: fillOf(props.graphic),
    line: lineOf(props.graphic),
    text: textBody(element(el, 'text-box') ?? el, props),
  });

  const pointsPath = (el: XmlElement, box: { w: number; h: number }, closed: boolean): string => {
    const vb = (attr(el, 'viewBox') ?? `0 0 ${box.w} ${box.h}`).split(/\s+/).map(Number);
    const sx = box.w / (vb[2] || 1);
    const sy = box.h / (vb[3] || 1);
    const pts = (attr(el, 'points') ?? '').trim().split(/\s+/).map((p) => p.split(',').map(Number));
    const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${((x ?? 0) - (vb[0] ?? 0)) * sx} ${((y ?? 0) - (vb[1] ?? 0)) * sy}`).join(' ');
    return closed ? `${d} Z` : d;
  };

  const elementOf = (el: XmlElement, master: boolean): SlideElement | undefined => {
    const n = localName(el.name);
    // Empty placeholders and master-page placeholder templates are not drawn.
    if (attr(el, 'placeholder') === 'true') return undefined;
    if (master && attr(el, 'class')) return undefined;
    const props = styleOf(el);
    switch (n) {
      case 'frame': {
        const box = boxOf(el);
        const img = element(el, 'image');
        const tbl = element(el, 'table');
        if (tbl) return table(tbl, box);
        if (element(el, 'text-box')) return shape(el, [], props, box);
        if (img) {
          const src = image(attr(img, 'href'));
          if (src) return { type: 'picture', ...box, src, alt: attr(el, 'name'), crop: { l: 0, t: 0, r: 0, b: 0 } };
          // Objects (charts, formulas) carry a preview image next to them.
          const preview = elements(el, 'image').map((i) => image(attr(i, 'href'))).find(Boolean);
          if (preview) return { type: 'picture', ...box, src: preview, crop: { l: 0, t: 0, r: 0, b: 0 } };
        }
        if (element(el, 'object') || element(el, 'object-ole')) {
          unsupported.add('embedded objects');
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
          if (!preset) unsupported.add('some custom shapes (drawn as rectangles)');
        }
        box.flipH = attr(geom, 'mirror-horizontal') === 'true';
        box.flipV = attr(geom, 'mirror-vertical') === 'true';
        return shape(el, path, props, box);
      }
      case 'rect': {
        const box = boxOf(el);
        const r = lengthPx(attr(el, 'corner-radius'));
        return shape(el, presetGeometry(r ? 'roundRect' : 'rect', box.w, box.h)!, props, box);
      }
      case 'ellipse':
      case 'circle': {
        const box = boxOf(el);
        return shape(el, presetGeometry('ellipse', box.w, box.h)!, props, box);
      }
      case 'line': {
        const x1 = lengthPx(attr(el, 'x1'));
        const y1 = lengthPx(attr(el, 'y1'));
        const x2 = lengthPx(attr(el, 'x2'));
        const y2 = lengthPx(attr(el, 'y2'));
        const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 1, h: Math.abs(y2 - y1) || 1, rotation: 0, flipH: false, flipV: false };
        const d = `M${x1 - box.x} ${y1 - box.y} L${x2 - box.x} ${y2 - box.y}`;
        return { ...shape(el, [{ d, fill: false, stroke: true }], props, box), fill: { type: 'none' } };
      }
      case 'polygon':
      case 'polyline': {
        const box = boxOf(el);
        const closed = n === 'polygon';
        const s = shape(el, [{ d: pointsPath(el, box, closed), fill: closed, stroke: true }], props, box);
        return closed ? s : { ...s, fill: { type: 'none' } };
      }
      case 'path': {
        const box = boxOf(el);
        const vb = (attr(el, 'viewBox') ?? `0 0 ${box.w} ${box.h}`).split(/\s+/).map(Number);
        const sx = box.w / (vb[2] || 1);
        const sy = box.h / (vb[3] || 1);
        // Scale the SVG path into the box (absolute commands only; relative ones keep their scale).
        const d = (attr(el, 'd') ?? '').replace(/-?\d*\.?\d+(?:e-?\d+)?/gi, (m, off: number, all: string) => {
          // Alternate x / y by counting numbers since the last command letter.
          const before = all.slice(0, off);
          const lastCmd = before.search(/[A-Za-z][^A-Za-z]*$/);
          const count = (before.slice(lastCmd + 1).match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).length;
          return String(count % 2 === 0 ? (Number(m) - (vb[0] ?? 0)) * sx : (Number(m) - (vb[1] ?? 0)) * sy);
        });
        return shape(el, [{ d, fill: true, stroke: true }], props, box);
      }
      case 'g': {
        const children = elements(el).map((c) => elementOf(c, master)).filter((c): c is SlideElement => !!c);
        if (!children.length) return undefined;
        // The group's box is its children's bounding box; children move into its coordinates.
        const gx = Math.min(...children.map((c) => c.x));
        const gy = Math.min(...children.map((c) => c.y));
        const gw = Math.max(...children.map((c) => c.x + c.w)) - gx;
        const gh = Math.max(...children.map((c) => c.y + c.h)) - gy;
        return { type: 'group', x: gx, y: gy, w: gw || 1, h: gh || 1, rotation: 0, flipH: false, flipV: false, children: children.map((c) => ({ ...c, x: c.x - gx, y: c.y - gy })) };
      }
      case 'connector': {
        const x1 = lengthPx(attr(el, 'x1'));
        const y1 = lengthPx(attr(el, 'y1'));
        const x2 = lengthPx(attr(el, 'x2'));
        const y2 = lengthPx(attr(el, 'y2'));
        const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 1, h: Math.abs(y2 - y1) || 1, rotation: 0, flipH: false, flipV: false };
        return { ...shape(el, [{ d: `M${x1 - box.x} ${y1 - box.y} L${x2 - box.x} ${y2 - box.y}`, fill: false, stroke: true }], props, box), fill: { type: 'none' } };
      }
      default:
        return undefined;
    }
  };

  const table = (tbl: XmlElement, box: ReturnType<typeof boxOf>): TableElement => {
    const columns: number[] = [];
    for (const c of elements(tbl, 'table-column')) {
      const w = lengthPx(st.props(attr(c, 'style-name'), 'table-column').column['column-width'], 96);
      for (let k = 0; k < Number(attr(c, 'number-columns-repeated') ?? 1); k++) columns.push(w);
    }
    const rows: TableElement['rows'] = [];
    for (const r of elements(tbl, 'table-row')) {
      const h = lengthPx(st.props(attr(r, 'style-name'), 'table-row').row['row-height'], 30);
      const cells: Array<SlideTableCell | null> = [];
      for (const c of elements(r)) {
        if (localName(c.name) === 'covered-table-cell') {
          cells.push(null);
          continue;
        }
        if (localName(c.name) !== 'table-cell') continue;
        const cp = st.props(attr(c, 'style-name'), 'table-cell');
        const g = { ...cp.graphic, ...cp.cell };
        const bg = color(g['fill-color'] ?? g['background-color']);
        cells.push({
          text: textBody(c, cp) ?? { insets: { l: 4, t: 2, r: 4, b: 2 }, anchor: 'top', anchorCenter: false, wrap: true, fontScale: 1, lineReduction: 0, columns: 1, paragraphs: [] },
          fill: g.fill === 'none' ? undefined : bg ? { type: 'solid', color: bg } : undefined,
          borders: {},
          colSpan: Number(attr(c, 'number-columns-spanned') ?? 1),
          rowSpan: Number(attr(c, 'number-rows-spanned') ?? 1),
        });
      }
      rows.push({ height: h, cells });
    }
    if (!columns.length && rows[0]) for (let i = 0; i < rows[0].cells.length; i++) columns.push(box.w / rows[0].cells.length);
    return { type: 'table', ...box, columns, rows };
  };

  // ---------- pages ----------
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
    const background = bgProps.fill && bgProps.fill !== 'none' ? fillOf(bgProps) : undefined;
    const showMasterObjects = pageProps['background-objects-visible'] !== 'false';
    const elementsOut: SlideElement[] = [];
    if (master && showMasterObjects) for (const c of elements(master)) {
      const e = elementOf(c, true);
      if (e) elementsOut.push({ ...e, inherited: true });
    }
    for (const c of elements(page)) {
      if (localName(c.name) === 'notes' || localName(c.name) === 'forms') continue;
      const e = elementOf(c, false);
      if (!e) continue;
      // Ids and names for citations of a shape.
      const id = attr(c, 'id') ?? attr(c, 'xml:id');
      const name = attr(c, 'name');
      elementsOut.push(id !== undefined || name !== undefined ? { ...e, shapeId: id, shapeName: name } : e);
    }
    const notesFrame = elements(element(page, 'notes'), 'frame').find((f) => attr(f, 'class') === 'notes');
    const notes = notesFrame ? elements(element(notesFrame, 'text-box')).map(odfText).join('\n').trim() || undefined : undefined;
    const titleFrame = elements(page, 'frame').find((f) => attr(f, 'class') === 'title');
    const title = titleFrame ? elements(element(titleFrame, 'text-box')).map(odfText).join(' ').trim() || undefined : undefined;
    const smil = pageProps.type ?? pageProps['transition-type'];
    const speed = pageProps['transition-speed'];
    const durRaw = pageProps.dur;
    const durationMs = durRaw ? Number.parseFloat(durRaw) * (durRaw.endsWith('ms') ? 1 : 1000) : speed === 'slow' ? 1000 : speed === 'fast' ? 500 : 750;
    const sub = pageProps.subtype ?? '';
    const transition = smil && smil !== 'none'
      ? {
          type: smil === 'fade' ? 'fade' : smil === 'pushWipe' || smil === 'slideWipe' ? 'push' : smil === 'barWipe' ? 'wipe' : smil === 'zoom' ? 'zoom' : 'fade',
          dir: /fromLeft|leftToRight/.test(sub) ? 'r' : /fromBottom|bottomToTop/.test(sub) ? 'u' : /fromTop|topToBottom/.test(sub) ? 'd' : undefined,
          durationMs,
        }
      : undefined;
    return { number: i + 1, hidden: pageProps.visibility === 'hidden', background, elements: elementsOut, notes, title, transition };
  });
  if (!slides.length) throw new Error('This presentation has no slides.');
  return { width, height, slides, media, unsupported: [...unsupported] };
}
