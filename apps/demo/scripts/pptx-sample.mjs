// Builds a feature-rich PPTX by hand from ECMA-376 PresentationML / DrawingML.
// Used for the demo sample and as a parser test fixture.
import { strToU8, zipSync } from 'fflate';
import { chartXml, CHART_CONTENT_TYPE } from './chart-sample.mjs';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const EMU = 12700; // per point
const pt = (v) => Math.round(v * EMU);
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

let shapeId = 2;
const xfrm = (x, y, w, h, extra = '') => `<a:xfrm${extra}><a:off x="${pt(x)}" y="${pt(y)}"/><a:ext cx="${pt(w)}" cy="${pt(h)}"/></a:xfrm>`;
const nv = (tag, name, ph = '', extra = '') => `<p:nv${tag}Pr><p:cNvPr id="${shapeId++}" name="${esc(name)}"${extra}/><p:cNv${tag}Pr/><p:nvPr>${ph}</p:nvPr></p:nv${tag}Pr>`;
const para = (runs, pPr = '') => `<a:p>${pPr ? `<a:pPr${pPr}` : ''}${runs.map(([t, rPr = '']) => (t === '\n' ? '<a:br/>' : `<a:r><a:rPr lang="en-US"${rPr}</a:rPr><a:t>${esc(t)}</a:t></a:r>`)).join('')}</a:p>`;
// Tiny DSL: rPr strings start with attributes then '>' then child elements, e.g. ' b="1">' or ' sz="2400"><a:solidFill>...</a:solidFill>'
const r = (t, rPr = '>') => [t, rPr];
const txBody = (paras, bodyPr = '<a:bodyPr/>') => `<p:txBody>${bodyPr}<a:lstStyle/>${paras.join('')}</p:txBody>`;
const solid = (inner) => `<a:solidFill>${inner}</a:solidFill>`;
const scheme = (val, mods = '') => `<a:schemeClr val="${val}">${mods}</a:schemeClr>`;
const srgb = (val, mods = '') => `<a:srgbClr val="${val}">${mods}</a:srgbClr>`;

function sp({ name, x, y, w, h, geom = 'rect', av = '', fill = '', ln = '', text, bodyPr, style = true, rot, flipH, flipV, effect = '', ph = '', link }) {
  const extra = `${rot ? ` rot="${rot * 60000}"` : ''}${flipH ? ' flipH="1"' : ''}${flipV ? ' flipV="1"' : ''}`;
  const styleXml = style
    ? `<p:style><a:lnRef idx="2">${scheme('accent1', '<a:shade val="50000"/>')}</a:lnRef><a:fillRef idx="1">${scheme('accent1')}</a:fillRef><a:effectRef idx="0">${scheme('accent1')}</a:effectRef><a:fontRef idx="minor">${scheme('lt1')}</a:fontRef></p:style>`
    : '';
  const geomXml = geom.startsWith('<') ? geom : `<a:prstGeom prst="${geom}"><a:avLst>${av}</a:avLst></a:prstGeom>`;
  const linkXml = link ? ` ><a:hlinkClick r:id="${link}"/></p:cNvPr` : '';
  const nvXml = link
    ? `<p:nvSpPr><p:cNvPr id="${shapeId++}" name="${esc(name)}"><a:hlinkClick r:id="${link}"/></p:cNvPr><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>`
    : nv('Sp', name, ph);
  void linkXml;
  const pos = x === undefined ? '' : xfrm(x, y, w, h, extra);
  return `<p:sp>${nvXml}<p:spPr>${pos}${ph && x === undefined ? '' : geomXml}${fill}${ln}${effect}</p:spPr>${styleXml}${text ? txBody(text, bodyPr) : ''}</p:sp>`;
}

const phSp = (name, type, idx, text, pos) =>
  sp({ name, ph: `<p:ph${type ? ` type="${type}"` : ''}${idx !== undefined ? ` idx="${idx}"` : ''}/>`, style: false, text, bodyPr: '<a:bodyPr/>', ...(pos ?? {}) });

const tree = (shapes) => `<p:cSld>BG<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join('')}</p:spTree></p:cSld>`;

const W = 960; // 16:9 slide in points: 960 x 540 pt = 12192000 x 6858000 EMU
const H = 540;

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Phoenix"><a:themeElements>
<a:clrScheme name="Phoenix"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A44"/></a:dk2><a:lt2><a:srgbClr val="EEF1F6"/></a:lt2>
<a:accent1><a:srgbClr val="2F6FDE"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="21A179"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="8E5CD9"/></a:accent5><a:accent6><a:srgbClr val="E0457B"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
<a:fmtScheme name="Office"><a:fillStyleLst>${solid(scheme('phClr'))}<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0">${scheme('phClr', '<a:lumMod val="110000"/><a:satMod val="105000"/><a:tint val="67000"/>')}</a:gs><a:gs pos="100000">${scheme('phClr', '<a:shade val="78000"/>')}</a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill><a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0">${scheme('phClr', '<a:tint val="94000"/>')}</a:gs><a:gs pos="100000">${scheme('phClr', '<a:shade val="63000"/>')}</a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill></a:fillStyleLst>
<a:lnStyleLst><a:ln w="6350">${solid(scheme('phClr'))}</a:ln><a:ln w="12700">${solid(scheme('phClr'))}</a:ln><a:ln w="19050">${solid(scheme('phClr'))}</a:ln></a:lnStyleLst>
<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
<a:bgFillStyleLst>${solid(scheme('phClr'))}${solid(scheme('phClr', '<a:tint val="95000"/>'))}<a:gradFill><a:gsLst><a:gs pos="0">${scheme('phClr', '<a:tint val="93000"/>')}</a:gs><a:gs pos="100000">${scheme('phClr', '<a:shade val="85000"/>')}</a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill></a:bgFillStyleLst></a:fmtScheme>
</a:themeElements></a:theme>`;

const lvl = (n, marL, indent, sz, bu, extra = '') =>
  `<a:lvl${n}pPr marL="${pt(marL)}" indent="${pt(indent)}" algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${n === 1 ? 1000 : 500}"/></a:spcBef>${bu}<a:defRPr sz="${sz * 100}">${solid(scheme('tx1'))}<a:latin typeface="+mn-lt"/></a:defRPr>${extra}</a:lvl${n}pPr>`;

const MASTER = `${XML}<p:sldMaster ${NS}>${tree([
  // Decorative accent bar on every slide (not a placeholder, so it renders).
  sp({ name: 'Accent bar', x: 0, y: H - 8, w: W, h: 8, fill: solid(scheme('accent1')), style: false }),
  phSp('Title Placeholder', 'title', undefined, [para([r('Click to edit title')])], { x: 48, y: 28, w: W - 96, h: 80 }),
  phSp('Text Placeholder', 'body', 1, [para([r('Text')])], { x: 48, y: 124, w: W - 96, h: 360 }),
  phSp('Slide Number', 'sldNum', 12, [`<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld></a:p>`], { x: W - 160, y: H - 40, w: 120, h: 24 }).replace('<a:lstStyle/>', `<a:lstStyle><a:lvl1pPr algn="r"><a:defRPr sz="1200">${solid(scheme('tx1', '<a:lumMod val="50000"/><a:lumOff val="50000"/>'))}</a:defRPr></a:lvl1pPr></a:lstStyle>`),
]).replace('BG', `<p:bg><p:bgRef idx="1001">${scheme('bg1')}</p:bgRef></p:bg>`)}
<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>
<p:txStyles>
<p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:buNone/><a:defRPr sz="4000" b="0">${solid(scheme('tx2'))}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle>
<p:bodyStyle>${lvl(1, 18, -18, 24, `<a:buFont typeface="Arial"/><a:buChar char="•"/>`)}${lvl(2, 54, -18, 20, `<a:buFont typeface="Arial"/><a:buChar char="–"/>`)}${lvl(3, 90, -18, 18, `<a:buFont typeface="Arial"/><a:buChar char="•"/>`)}</p:bodyStyle>
<p:otherStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1800">${solid(scheme('tx1'))}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle>
</p:txStyles></p:sldMaster>`;

const LAYOUT_TITLE = `${XML}<p:sldLayout ${NS} type="title" preserve="1">${tree([
  phSp('Title', 'ctrTitle', undefined, [para([r('Click to edit title')], ' algn="ctr"/>')], { x: 120, y: 150, w: W - 240, h: 130 }),
  phSp('Subtitle', 'subTitle', 1, [para([r('Subtitle')], ' algn="ctr"/>')], { x: 160, y: 290, w: W - 320, h: 80 }),
]).replace('BG', '')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  // Layout-level list styles: centre the title text and make the subtitle grey.
  .replace('<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US"></a:rPr><a:t>Click to edit title', `<p:txBody><a:bodyPr anchor="b"/><a:lstStyle><a:lvl1pPr algn="ctr"><a:defRPr sz="5400"/></a:lvl1pPr></a:lstStyle><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US"></a:rPr><a:t>Click to edit title`)
  .replace('<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US"></a:rPr><a:t>Subtitle', `<p:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400">${solid(scheme('tx1', '<a:lumMod val="65000"/><a:lumOff val="35000"/>'))}</a:defRPr></a:lvl1pPr></a:lstStyle><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US"></a:rPr><a:t>Subtitle`);

const LAYOUT_CONTENT = `${XML}<p:sldLayout ${NS} type="obj" preserve="1">${tree([
  phSp('Title', 'title', undefined, [para([r('Title')])]),
  phSp('Content', undefined, 1, [para([r('Content')])]),
  phSp('Slide Number', 'sldNum', 12, [para([r('#')])]),
]).replace('BG', '')}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

function slideXml(shapes, { bg = '', hidden = false } = {}) {
  return `${XML}<p:sld ${NS}${hidden ? ' show="0"' : ''}>${tree(shapes).replace('BG', bg)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const slideNumber = phSp('Slide Number', 'sldNum', 12, [`<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld></a:p>`]);

export function buildSamplePptx({ photoPng } = {}) {
  shapeId = 2;
  const slides = [];

  // 1. Title slide: gradient background, inherited title/subtitle layout.
  slides.push({
    layout: 1,
    xml: slideXml(
      [
        phSp('Title 1', 'ctrTitle', undefined, [para([r('Project Phoenix', ' b="1">')])]),
        phSp('Subtitle 2', 'subTitle', 1, [para([r('Quarterly review · Q2 2026')])]),
      ],
      { bg: `<p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0">${srgb('FFFFFF')}</a:gs><a:gs pos="100000">${scheme('accent1', '<a:tint val="25000"/>')}</a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill><a:effectLst/></p:bgPr></p:bg>` },
    ),
  });

  // 2. Bullets: master body style levels, autonumbering, rich runs.
  slides.push({
    layout: 2,
    xml: slideXml([
      phSp('Title 1', 'title', undefined, [para([r('What we shipped')])]),
      phSp('Content 2', undefined, 1, [
        para([r('Previews for '), r('PDF', ' b="1">'), r(', '), r('Word', ' b="1">'), r(' and '), r('Excel', ' b="1">'), r(' files')]),
        para([r('Rendered fully in the browser')], ' lvl="1"/>'),
        para([r('No uploads, works offline')], ' lvl="1"/>'),
        para([r('Pages and slides laid out from the file itself')], ' lvl="2"/>'),
        para([r('Faster opening: '), r('0.6 s', ` b="1">${solid(scheme('accent3'))}`), r(' median')]),
        para([r('Next: presentations')], ' marL="400000" indent="-400000"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr>'),
        para([r('Then very large files')], ' marL="400000" indent="-400000"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr>'),
      ]),
      slideNumber,
    ]),
  });

  // 3. Shapes gallery.
  const label = (t, color = 'lt1', size = 1400) => [para([r(t, ` sz="${size}" b="1">${solid(scheme(color))}`)], ' algn="ctr"/>')];
  slides.push({
    layout: 2,
    xml: slideXml([
      phSp('Title 1', 'title', undefined, [para([r('Shapes')])]),
      sp({ name: 'Rounded', x: 48, y: 130, w: 160, h: 90, geom: 'roundRect', text: label('Rounded'), bodyPr: '<a:bodyPr anchor="ctr"/>' }),
      sp({ name: 'Ellipse', x: 232, y: 130, w: 120, h: 90, geom: 'ellipse', fill: solid(scheme('accent3')), text: label('Ellipse'), bodyPr: '<a:bodyPr anchor="ctr"/>' }),
      sp({ name: 'Gradient', x: 376, y: 130, w: 160, h: 90, geom: 'hexagon', fill: `<a:gradFill><a:gsLst><a:gs pos="0">${scheme('accent5')}</a:gs><a:gs pos="100000">${scheme('accent6')}</a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>`, text: label('Gradient'), bodyPr: '<a:bodyPr anchor="ctr"/>' }),
      sp({ name: 'Star', x: 560, y: 120, w: 110, h: 110, geom: 'star5', fill: solid(scheme('accent4')), rot: 15, style: true }),
      sp({ name: 'Arrow', x: 700, y: 140, w: 200, h: 70, geom: 'rightArrow', fill: solid(scheme('accent2')), text: label('Flipped', 'lt1', 1200), bodyPr: '<a:bodyPr anchor="ctr"/>', flipH: true }),
      sp({ name: 'Chevron', x: 48, y: 260, w: 150, h: 70, geom: 'chevron', fill: solid(scheme('accent1', '<a:lumMod val="60000"/><a:lumOff val="40000"/>')) }),
      sp({ name: 'Chevron 2', x: 180, y: 260, w: 150, h: 70, geom: 'chevron', fill: solid(scheme('accent1')) }),
      sp({ name: 'Callout', x: 380, y: 250, w: 200, h: 80, geom: 'wedgeRoundRectCallout', fill: solid(srgb('FFFFFF')), ln: `<a:ln w="19050">${solid(scheme('accent1'))}</a:ln>`, text: label('A callout', 'tx1', 1400), bodyPr: '<a:bodyPr anchor="ctr"/>', style: false }),
      sp({ name: 'Shadowed', x: 640, y: 255, w: 120, h: 80, geom: 'rect', fill: solid(srgb('FFFFFF')), ln: `<a:ln w="9525">${solid(srgb('BFBFBF'))}</a:ln>`, effect: `<a:effectLst><a:outerShdw blurRad="76200" dist="38100" dir="2700000" algn="tl"><a:srgbClr val="000000"><a:alpha val="35000"/></a:srgbClr></a:outerShdw></a:effectLst>`, text: label('Shadow', 'tx1', 1200), bodyPr: '<a:bodyPr anchor="ctr"/>', style: false }),
      sp({ name: 'Donut', x: 800, y: 250, w: 100, h: 100, geom: 'donut', fill: solid(scheme('accent6')) }),
      sp({ name: 'Connector', x: 48, y: 380, w: 260, h: 60, geom: 'straightConnector1', ln: `<a:ln w="28575">${solid(scheme('tx2'))}<a:prstDash val="dash"/><a:tailEnd type="triangle"/></a:ln>`, style: false }),
      sp({ name: 'Wave', x: 340, y: 370, w: 240, h: 80, geom: `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="240" h="80"><a:moveTo><a:pt x="0" y="40"/></a:moveTo><a:cubicBezTo><a:pt x="60" y="-20"/><a:pt x="120" y="100"/><a:pt x="180" y="40"/></a:cubicBezTo><a:quadBezTo><a:pt x="210" y="10"/><a:pt x="240" y="40"/></a:quadBezTo><a:lnTo><a:pt x="240" y="80"/></a:lnTo><a:lnTo><a:pt x="0" y="80"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>`, fill: solid(scheme('accent3', '<a:alpha val="70000"/>')), style: false }),
      sp({ name: 'Text box', x: 620, y: 380, w: 290, h: 70, geom: 'rect', style: false, text: [para([r('Plain text box with '), r('mixed', ` i="1">${solid(scheme('accent2'))}`), r(' formatting and '), r('a link', ' u="sng">'.replace('>', `><a:hlinkClick r:id="rIdLink"/>`))])], bodyPr: '<a:bodyPr wrap="square"/>' }),
      slideNumber,
    ]),
  });

  // 4. Picture with crop and rounded frame, plus a table in PowerPoint's default style.
  const tableRows = [['Format', 'Status', 'Renderer'], ['PDF', 'Ready', 'pdf.js'], ['Word', 'Ready', 'Own'], ['Excel', 'Ready', 'Own'], ['PowerPoint', 'In progress', 'Own']];
  const cellXml = (t) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para([r(t, ' sz="1600">')])}</a:txBody><a:tcPr anchor="ctr"/></a:tc>`;
  const table = `<p:graphicFrame>${nv('GraphicFrame', 'Table')}<p:xfrm><a:off x="${pt(470)}" y="${pt(140)}"/><a:ext cx="${pt(440)}" cy="${pt(200)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="${pt(150)}"/><a:gridCol w="${pt(150)}"/><a:gridCol w="${pt(140)}"/></a:tblGrid>${tableRows.map((row) => `<a:tr h="${pt(40)}">${row.map(cellXml).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const picture = photoPng
    ? `<p:pic>${nv('Pic', 'Landscape photo', '', ' descr="A sunny landscape"')}<p:blipFill><a:blip r:embed="rIdImg"/><a:srcRect l="10000" r="10000"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(48, 140, 380, 240)}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:ln w="38100">${solid(srgb('FFFFFF'))}</a:ln></p:spPr></p:pic>`
    : '';
  slides.push({
    layout: 2,
    image: !!photoPng,
    xml: slideXml([phSp('Title 1', 'title', undefined, [para([r('Pictures and tables')])]), picture, table, slideNumber]),
  });

  // 5. Group (scaled), chart placeholder, notes, internal link.
  const groupChild = (name, x, y, w, h, color, text) =>
    sp({ name, x, y, w, h, geom: 'roundRect', fill: solid(scheme(color)), text: label(text, 'lt1', 1600), bodyPr: '<a:bodyPr anchor="ctr"/>' });
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${shapeId++}" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${pt(48)}" y="${pt(140)}"/><a:ext cx="${pt(400)}" cy="${pt(150)}"/><a:chOff x="0" y="0"/><a:chExt cx="${pt(800)}" cy="${pt(300)}"/></a:xfrm></p:grpSpPr>${groupChild('Load', 0, 0, 240, 300, 'accent1', 'Load')}${groupChild('Detect', 280, 0, 240, 300, 'accent3', 'Detect')}${groupChild('Render', 560, 0, 240, 300, 'accent2', 'Render')}</p:grpSp>`;
  const chart = `<p:graphicFrame>${nv('GraphicFrame', 'Chart')}<p:xfrm><a:off x="${pt(500)}" y="${pt(130)}"/><a:ext cx="${pt(400)}" cy="${pt(260)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/></a:graphicData></a:graphic></p:graphicFrame>`;
  slides.push({
    layout: 2,
    notes: 'Speaker notes: mention that the group on the left is scaled to half size, and that charts are next.',
    xml: slideXml([
      phSp('Title 1', 'title', undefined, [para([r('Groups, charts and notes')])]),
      group,
      sp({ name: 'Back link', x: 48, y: 320, w: 400, h: 40, geom: 'rect', style: false, text: [para([r('Back to the first slide', ' u="sng"><a:hlinkClick r:id="rIdBack"/>'.replace('<a:hlinkClick', `${solid(scheme('hlink'))}<a:hlinkClick`))])] }),
      chart,
      slideNumber,
    ]),
  });

  // 6. Hidden slide.
  slides.push({
    layout: 2,
    xml: slideXml([phSp('Title 1', 'title', undefined, [para([r('Hidden slide')])]), phSp('Content 2', undefined, 1, [para([r('Hidden slides are marked in the viewer.')])])], { hidden: true }),
  });

  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/><Override PartName="/ppt/charts/chart1.xml" ContentType="${CHART_CONTENT_TYPE}"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    'ppt/presentation.xml': `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${pt(W)}" cy="${pt(H)}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1800"><a:solidFill>${scheme('tx1')}</a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdM" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rIdT" Type="${REL}/theme" Target="theme/theme1.xml"/>${slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': MASTER,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId3" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    'ppt/slideLayouts/slideLayout1.xml': LAYOUT_TITLE,
    'ppt/slideLayouts/slideLayout2.xml': LAYOUT_CONTENT,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/slideLayouts/_rels/slideLayout2.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/theme/theme1.xml': THEME,
  };
  slides.forEach((s, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = s.xml;
    const rels = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${s.layout}.xml"/>`];
    if (s.image) rels.push(`<Relationship Id="rIdImg" Type="${REL}/image" Target="../media/photo.png"/>`);
    if (i === 2) rels.push(`<Relationship Id="rIdLink" Type="${REL}/hyperlink" Target="https://example.com/" TargetMode="External"/>`);
    if (i === 4) {
      rels.push(`<Relationship Id="rIdBack" Type="${REL}/slide" Target="slide1.xml"/>`);
      rels.push(`<Relationship Id="rIdNotes" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide1.xml"/>`);
      rels.push(`<Relationship Id="rIdChart" Type="${REL}/chart" Target="../charts/chart1.xml"/>`);
    }
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`;
    if (s.notes) {
      files['ppt/notesSlides/notesSlide1.xml'] = `${XML}<p:notes ${NS}>${tree([phSp('Notes', 'body', 1, [para([r(s.notes)])])]).replace('BG', '')}</p:notes>`;
    }
  });
  files['ppt/charts/chart1.xml'] = chartXml({
    title: 'Documents opened vs. median open time',
    categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
    plots: [
      { type: 'bar', series: [{ name: 'Opened (k)', values: [12.4, 13.95, 15.1, 16.82, 18.3, 19.75], fmt: '0.0', labels: '0' }] },
      { type: 'line', secondary: true, series: [{ name: 'Open time (s)', values: [1.9, 1.6, 1.1, 0.8, 0.7, 0.6], color: 'ED7D31', fmt: '0.0" s"' }] },
    ],
  });
  const out = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
  if (photoPng) out['ppt/media/photo.png'] = new Uint8Array(photoPng);
  return zipSync(out);
}

/**
 * A second deck for media, transitions and the less common preset shapes. Uses the same master,
 * layouts and theme as the main sample.
 */
export function buildMediaPptx({ posterPng, wav }) {
  shapeId = 2;
  const P14 = 'xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"';
  const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
  const withTransition = (xml, transition) => xml.replace('</p:clrMapOvr>', `</p:clrMapOvr>${transition}`);
  const slides = [];

  // 1. Title, a sound with its icon, fade transition.
  const audio = `<p:pic><p:nvPicPr><p:cNvPr id="${shapeId++}" name="Tone"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:audioFile r:link="rIdAudio"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media ${P14} r:embed="rIdMedia"/></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="rIdImg"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(W / 2 - 60, 380, 120, 75)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  slides.push({
    layout: 1,
    media: true,
    xml: withTransition(
      slideXml([phSp('Title 1', 'ctrTitle', undefined, [para([r('Media, transitions and shapes')])]), phSp('Subtitle 2', 'subTitle', 1, [para([r('Press Present to see the transitions; the picture below plays a sound.')])]), audio]),
      '<p:transition spd="med"><p:fade/></p:transition>',
    ),
  });

  // 2. A gallery of preset shapes, push transition from the bottom.
  const names = ['cloud', 'sun', 'moon', 'smileyFace', 'lightningBolt', 'noSmoking', 'gear6', 'gear9', 'irregularSeal1', 'star7', 'mathPlus', 'mathNotEqual', 'curvedRightArrow', 'uturnArrow', 'quadArrow', 'stripedRightArrow', 'cloudCallout', 'borderCallout2', 'wave', 'flowChartMagneticDisk', 'flowChartMultidocument', 'bracePair', 'foldedCorner', 'blockArc'];
  const cols = 8;
  const gallery = names.map((name, i) => {
    const x = 40 + (i % cols) * 112;
    const y = 120 + Math.floor(i / cols) * 130;
    return sp({ name, x, y, w: 90, h: 80, geom: name, text: [para([r(name, ' sz="800">')], ' algn="ctr"/>')], bodyPr: '<a:bodyPr anchor="b" lIns="0" rIns="0" bIns="0"/>' });
  });
  slides.push({
    layout: 2,
    xml: withTransition(slideXml([phSp('Title 1', 'title', undefined, [para([r('More preset shapes')])]), ...gallery]), '<p:transition spd="fast"><p:push dir="u"/></p:transition>'),
  });

  // 3. A PowerPoint 2010 transition with its fallback for older readers.
  slides.push({
    layout: 2,
    xml: withTransition(
      slideXml([phSp('Title 1', 'title', undefined, [para([r('Wipe (fallback of a 2010 transition)')])]), phSp('Content 2', undefined, 1, [para([r('PowerPoint 2010 effects are stored with a classic fallback, which is what plays here.')])])]),
      `<mc:AlternateContent ${MC}><mc:Choice ${P14} Requires="p14"><p:transition spd="slow" p14:dur="1600"><p14:prism/></p:transition></mc:Choice><mc:Fallback><p:transition spd="slow"><p:wipe dir="r"/></p:transition></mc:Fallback></mc:AlternateContent>`,
    ),
  });

  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="wav" ContentType="audio/wav"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    'ppt/presentation.xml': `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${pt(W)}" cy="${pt(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdM" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rIdT" Type="${REL}/theme" Target="theme/theme1.xml"/>${slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': MASTER,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId3" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    'ppt/slideLayouts/slideLayout1.xml': LAYOUT_TITLE,
    'ppt/slideLayouts/slideLayout2.xml': LAYOUT_CONTENT,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/slideLayouts/_rels/slideLayout2.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/theme/theme1.xml': THEME,
  };
  slides.forEach((s, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = s.xml;
    const rels = [`<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${s.layout}.xml"/>`];
    if (s.media) {
      rels.push(`<Relationship Id="rIdImg" Type="${REL}/image" Target="../media/poster.png"/>`);
      rels.push(`<Relationship Id="rIdAudio" Type="${REL}/audio" Target="../media/tone.wav"/>`);
      rels.push(`<Relationship Id="rIdMedia" Type="http://schemas.microsoft.com/office/2007/relationships/media" Target="../media/tone.wav"/>`);
    }
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`;
  });
  const out = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
  out['ppt/media/poster.png'] = new Uint8Array(posterPng);
  out['ppt/media/tone.wav'] = new Uint8Array(wav);
  return zipSync(out);
}

/** A long deck (unmounting far slides): `count` title-and-content slides, a unique word on slide 150. */
export function buildLongPptx(count = 200) {
  shapeId = 2;
  const slides = [];
  for (let i = 1; i <= count; i++) {
    const body = i === 150 ? 'The needle-capybara is on this slide.' : `Point ${i}.1 about the topic`;
    slides.push({
      layout: 2,
      xml: slideXml([
        phSp('Title 1', 'title', undefined, [para([r(`Section ${Math.ceil(i / 10)}, slide ${i}`)])]),
        phSp('Content 2', undefined, 1, [para([r(body)]), para([r(`Point ${i}.2, with more detail`)], ' lvl="1"/>')]),
      ]),
    });
  }
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    'ppt/presentation.xml': `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdM"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${pt(W)}" cy="${pt(H)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdM" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rIdT" Type="${REL}/theme" Target="theme/theme1.xml"/>${slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`,
    'ppt/slideMasters/slideMaster1.xml': MASTER,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId3" Type="${REL}/theme" Target="../theme/theme1.xml"/></Relationships>`,
    'ppt/slideLayouts/slideLayout1.xml': LAYOUT_TITLE,
    'ppt/slideLayouts/slideLayout2.xml': LAYOUT_CONTENT,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/slideLayouts/_rels/slideLayout2.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
    'ppt/theme/theme1.xml': THEME,
  };
  slides.forEach((s, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = s.xml;
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${s.layout}.xml"/></Relationships>`;
  });
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}
