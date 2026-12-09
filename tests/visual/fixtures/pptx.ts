/**
 * A small PPTX deck builder for behaviour tests: slides of rectangles (with an id, a name, a box in
 * px, an optional rotation and text), groups and SmartArt diagrams (a graphic frame and the drawing
 * PowerPoint stores beside it), on a master with one decoration of its own.
 * Straight from ECMA-376 PresentationML; plain, erasable TypeScript.
 *
 *   const bytes = new DeckBuilder().slide([{ id: 2, name: 'Title 1', x: 96, y: 54, w: 768, h: 108, text: 'Hello' }]).build();
 */
import { strToU8, zipSync } from 'fflate';

export interface ShapeSpec {
  id: number;
  name: string;
  /** Box in px (96 per inch) on a 960 × 540 px slide. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise degrees. */
  rot?: number;
  text?: string;
  fill?: string;
}

export interface GroupSpec {
  id: number;
  name: string;
  /** Clockwise degrees: the group and its members turn together about the group's centre. */
  rot?: number;
  group: ShapeSpec[];
}

/**
 * A SmartArt diagram: its graphic frame (id, name, box) and the shapes of its stored drawing, each
 * with a `modelId` and a box in slide px. The drawing's shapes have `cNvPr id="0"` and no name, as
 * PowerPoint writes them.
 */
export interface SmartArtSpec {
  id: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  smartArt: Array<{ modelId: string; x: number; y: number; w: number; h: number; text?: string }>;
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PT = 'application/vnd.openxmlformats-officedocument.presentationml';
export const SLIDE_W = 960;
export const SLIDE_H = 540;
const emu = (px: number) => Math.round(px * 9525);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const xfrm = (s: { x: number; y: number; w: number; h: number; rot?: number }, tag = 'a:xfrm', child = '') =>
  `<${tag}${s.rot ? ` rot="${Math.round(s.rot * 60000)}"` : ''}><a:off x="${emu(s.x)}" y="${emu(s.y)}"/><a:ext cx="${emu(s.w)}" cy="${emu(s.h)}"/>${child}</${tag}>`;

function shape(s: ShapeSpec): string {
  const text = s.text ? `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2400"/><a:t>${esc(s.text)}</a:t></a:r></a:p></p:txBody>` : '';
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${s.id}" name="${esc(s.name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${xfrm(s)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${s.fill ?? 'DDE6F7'}"/></a:solidFill></p:spPr>${text}</p:sp>`
  );
}

function group(g: GroupSpec): string {
  const x = Math.min(...g.group.map((s) => s.x));
  const y = Math.min(...g.group.map((s) => s.y));
  const box = { x, y, w: Math.max(...g.group.map((s) => s.x + s.w)) - x, h: Math.max(...g.group.map((s) => s.y + s.h)) - y };
  // Child space = the group's own box, so members keep their slide coordinates.
  const child = `<a:chOff x="${emu(box.x)}" y="${emu(box.y)}"/><a:chExt cx="${emu(box.w)}" cy="${emu(box.h)}"/>`;
  return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${g.id}" name="${esc(g.name)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${xfrm({ ...box, rot: g.rot }, 'a:xfrm', child)}</p:grpSpPr>${g.group.map(shape).join('')}</p:grpSp>`;
}

const DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram';

/** The slide's graphic frame for diagram `n` (relationships `rIdDm<n>` and `rIdDr<n>`). */
function smartArtFrame(s: SmartArtSpec, n: number): string {
  return (
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${s.id}" name="${esc(s.name)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(s, 'p:xfrm')}` +
    `<a:graphic><a:graphicData uri="${DGM}"><dgm:relIds xmlns:dgm="${DGM}" r:dm="rIdDm${n}" r:lo="" r:qs="" r:cs=""/></a:graphicData></a:graphic></p:graphicFrame>`
  );
}

/** The stored drawing: shapes placed from the frame's top-left corner. */
function smartArtDrawing(s: SmartArtSpec): string {
  const shapes = s.smartArt.map((d) => {
    const text = d.text ? `<dsp:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1800"/><a:t>${esc(d.text)}</a:t></a:r></a:p></dsp:txBody>` : '';
    return (
      `<dsp:sp modelId="${esc(d.modelId)}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr>` +
      `<dsp:spPr>${xfrm({ ...d, x: d.x - s.x, y: d.y - s.y })}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></dsp:spPr>${text}</dsp:sp>`
    );
  });
  return `${XML}<dsp:drawing xmlns:dgm="${DGM}" xmlns:dsp="${DSP}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>${shapes.join('')}</dsp:spTree></dsp:drawing>`;
}

const tree = (items: string) =>
  `<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${items}</p:spTree></p:cSld>`;

export class DeckBuilder {
  #slides: Array<Array<ShapeSpec | GroupSpec | SmartArtSpec>> = [];
  #hidden = new Set<number>();

  /** Add a slide; `hidden` leaves it out of the slideshow. */
  slide(shapes: Array<ShapeSpec | GroupSpec | SmartArtSpec>, options: { hidden?: boolean } = {}): this {
    this.#slides.push(shapes);
    if (options.hidden) this.#hidden.add(this.#slides.length - 1);
    return this;
  }

  build(): Uint8Array {
    const files: Record<string, Uint8Array> = {};
    const put = (path: string, xml: string) => (files[path] = strToU8(xml));
    const slides = this.#slides.length ? this.#slides : [[]];
    put(
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/ppt/presentation.xml" ContentType="${PT}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${PT}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${PT}.slideLayout+xml"/>` +
        slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${PT}.slide+xml"/>`).join('') +
        `</Types>`,
    );
    put('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`);
    put(
      'ppt/presentation.xml',
      `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${emu(SLIDE_W)}" cy="${emu(SLIDE_H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    );
    put(
      'ppt/_rels/presentation.xml.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdM" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`,
    );
    // The master draws a band of its own on every slide: a decoration, not one of the slide's shapes.
    put(
      'ppt/slideMasters/slideMaster1.xml',
      `${XML}<p:sldMaster ${NS}>${tree(shape({ id: 2, name: 'Master band', x: 0, y: 520, w: SLIDE_W, h: 20, fill: 'C0C0C0' }))}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    );
    put('ppt/slideMasters/_rels/slideMaster1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/></Relationships>`);
    put('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="blank">${tree('')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
    put('ppt/slideLayouts/_rels/slideLayout1.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`);
    let diagrams = 0;
    slides.forEach((shapes, i) => {
      const rels: string[] = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`];
      const items = shapes
        .map((s) => {
          if ('group' in s) return group(s);
          if (!('smartArt' in s)) return shape(s);
          const n = ++diagrams;
          // The data part points at the drawing through the slide's relationships (dsp:dataModelExt).
          put(`ppt/diagrams/data${n}.xml`, `${XML}<dgm:dataModel xmlns:dgm="${DGM}" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst/><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="${DSP}" relId="rIdDr${n}" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>`);
          put(`ppt/diagrams/drawing${n}.xml`, smartArtDrawing(s));
          rels.push(`<Relationship Id="rIdDm${n}" Type="${REL}/diagramData" Target="../diagrams/data${n}.xml"/>`, `<Relationship Id="rIdDr${n}" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing${n}.xml"/>`);
          return smartArtFrame(s, n);
        })
        .join('');
      put(`ppt/slides/slide${i + 1}.xml`, `${XML}<p:sld ${NS}${this.#hidden.has(i) ? ' show="0"' : ''}>${tree(items)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
      put(`ppt/slides/_rels/slide${i + 1}.xml.rels`, `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
    });
    return zipSync(files);
  }
}
