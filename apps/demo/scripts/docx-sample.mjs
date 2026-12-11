// Builds a feature-rich DOCX by hand from ECMA-376 WordprocessingML.
// Used for the demo sample and as a parser test fixture.
import { strToU8, zipSync } from 'fflate';

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const t = (text) => `<w:t xml:space="preserve">${esc(text)}</w:t>`;
const run = (text, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${t(text)}</w:r>`;
const p = (content, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`;
const styled = (style, content, extra = '') => p(content, `<w:pStyle w:val="${style}"/>${extra}`);
const field = (instr, cached, rPr = '') =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(cached, rPr)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const listItem = (numId, level, content) => p(content, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`);

const LOREM = [
  'Delivery stayed on schedule through the quarter. The platform team shipped the new document pipeline, which now previews PDF, spreadsheet and Word files directly in the browser without sending anything to a server.',
  'Customer feedback has been positive: support tickets about broken previews dropped sharply after launch, and the average time to open a document fell from several seconds to well under one second on typical laptops.',
  'The next milestone focuses on presentations and on very large files. Large documents will render only the pages that are visible, which keeps memory use flat regardless of document length.',
];

function drawing(rid, cx, cy, name, anchor) {
  const graphic = `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  const docPr = `<wp:docPr id="${Math.floor(Math.random() * 1000) + 1}" name="${name}" descr="${name}"/>`;
  if (!anchor) return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>${docPr}${graphic}</wp:inline></w:drawing></w:r>`;
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="1" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>right</wp:align></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:wrapSquare wrapText="bothSides"/>${docPr}${graphic}</wp:anchor></w:drawing></w:r>`;
}

const STYLES = `${XML}<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:eastAsiaTheme="minorHAnsi" w:cstheme="minorBidi"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9350"/></w:tabs><w:spacing w:after="60"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="80" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:spacing w:val="-10"/><w:kern w:val="28"/><w:sz w:val="56"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:color w:val="5A5A5A" w:themeColor="text1" w:themeTint="A5"/><w:spacing w:val="15"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:color w:val="2F5496" w:themeColor="accent1" w:themeShade="BF"/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Heading1"/><w:next w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="4472C4" w:themeColor="accent1"/></w:pBdr><w:spacing w:before="200"/><w:ind w:left="864" w:right="864"/></w:pPr><w:rPr><w:i/><w:color w:val="404040" w:themeColor="text1" w:themeTint="BF"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:tabs><w:tab w:val="center" w:pos="4680"/><w:tab w:val="right" w:pos="9360"/></w:tabs><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/><w:color w:val="7F7F7F"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Header"/></w:style>
<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/></w:rPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="GridTable4Accent1"><w:name w:val="Grid Table 4 Accent 1"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/><w:left w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/><w:bottom w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/><w:right w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/><w:insideH w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/><w:insideV w:val="single" w:sz="4" w:color="8EAADB" w:themeColor="accent1" w:themeTint="99"/></w:tblBorders></w:tblPr>
<w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF" w:themeColor="background1"/></w:rPr><w:tcPr><w:tcBorders><w:top w:val="single" w:sz="4" w:color="4472C4" w:themeColor="accent1"/><w:left w:val="single" w:sz="4" w:color="4472C4" w:themeColor="accent1"/><w:bottom w:val="single" w:sz="4" w:color="4472C4" w:themeColor="accent1"/><w:right w:val="single" w:sz="4" w:color="4472C4" w:themeColor="accent1"/></w:tcBorders><w:shd w:val="clear" w:color="auto" w:fill="4472C4" w:themeFill="accent1"/></w:tcPr></w:tblStylePr>
<w:tblStylePr w:type="lastRow"><w:rPr><w:b/></w:rPr><w:tcPr><w:tcBorders><w:top w:val="double" w:sz="4" w:color="4472C4" w:themeColor="accent1"/></w:tcBorders></w:tcPr></w:tblStylePr>
<w:tblStylePr w:type="firstCol"><w:rPr><w:b/></w:rPr></w:tblStylePr>
<w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="D9E2F3" w:themeFill="accent1" w:themeFillTint="33"/></w:tcPr></w:tblStylePr>
</w:style>
</w:styles>`;

const NUMBERING = `${XML}<w:numbering ${W}>
<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:hint="default"/></w:rPr></w:lvl>
<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2160" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings" w:hint="default"/></w:rPr></w:lvl>
</w:abstractNum>
<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="792" w:hanging="432"/></w:pPr></w:lvl>
<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%3)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1224" w:hanging="360"/></w:pPr></w:lvl>
<w:lvl w:ilvl="3"><w:start w:val="1"/><w:numFmt w:val="upperRoman"/><w:lvlText w:val="%4."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1728" w:hanging="432"/></w:pPr></w:lvl>
</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office">
<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
<a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"/></a:themeElements></a:theme>`;

const cell = (content, { w, span, vMerge, shd, align } = {}) =>
  `<w:tc><w:tcPr>${w ? `<w:tcW w:w="${w}" w:type="dxa"/>` : ''}${span ? `<w:gridSpan w:val="${span}"/>` : ''}${vMerge ? `<w:vMerge${vMerge === 'restart' ? ' w:val="restart"' : ''}/>` : ''}${shd ? `<w:shd w:val="clear" w:color="auto" w:fill="${shd}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>${p(content ? run(content) : '', align ? `<w:jc w:val="${align}"/>` : '')}</w:tc>`;

function budgetTable() {
  const rows = [
    ['Workstream', 'Owner', 'Q1', 'Q2', 'Status'],
    ['Document pipeline', 'Platform', '$120,000', '$95,000', 'Done'],
    ['Spreadsheet viewer', 'Platform', '$64,000', '$71,500', 'Done'],
    ['Word viewer', 'Docs team', '$48,000', '$88,000', 'In progress'],
    ['Presentation viewer', 'Docs team', '—', '$40,000', 'Planned'],
    ['Total', '', '$232,000', '$294,500', ''],
  ];
  const widths = [2600, 1500, 1300, 1300, 1660];
  const grid = `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const trs = rows.map((r, i) => {
    const cells = r.map((c, j) => {
      // Owner column: "Docs team" rows are vertically merged.
      if (j === 1 && i === 3) return cell(c, { w: widths[j], vMerge: 'restart' });
      if (j === 1 && i === 4) return cell('', { w: widths[j], vMerge: 'continue' });
      return cell(c, { w: widths[j], align: j >= 2 && j <= 3 ? 'right' : undefined });
    });
    return `<w:tr>${i === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.join('')}</w:tr>`;
  });
  return `<w:tbl><w:tblPr><w:tblStyle w:val="GridTable4Accent1"/><w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="04E0" w:firstRow="1" w:lastRow="1" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>${grid}${trs.join('')}</w:tbl>`;
}

function wideTable() {
  const widths = [1800, 1700, 1700, 1700, 1700, 1700, 1700, 1700];
  const head = ['Metric', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Trend'];
  const data = [
    ['Documents opened', '12,400', '13,950', '15,100', '16,820', '18,300', '19,750', 'Up'],
    ['Median open time', '1.9 s', '1.6 s', '1.1 s', '0.8 s', '0.7 s', '0.6 s', 'Down'],
    ['Errors per 1,000', '4.2', '3.1', '2.4', '1.7', '1.2', '0.9', 'Down'],
  ];
  const border = '<w:tblBorders><w:top w:val="single" w:sz="8" w:color="44546A"/><w:bottom w:val="single" w:sz="8" w:color="44546A"/><w:insideH w:val="dotted" w:sz="4" w:color="A5A5A5"/></w:tblBorders>';
  const row = (r, header) => `<w:tr>${r.map((c, j) => `<w:tc><w:tcPr><w:tcW w:w="${widths[j]}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' : ''}</w:tcPr>${p(run(c, header ? '<w:b/>' : ''), `<w:spacing w:before="60" w:after="60"/>${j > 0 ? '<w:jc w:val="center"/>' : ''}`)}</w:tc>`).join('')}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${border}</w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${row(head, true)}${data.map((d) => row(d)).join('')}</w:tbl>`;
}

export function buildSampleDocx({ chartPng, photoPng } = {}) {
  const body = [
    styled('Title', run('Project Phoenix')),
    styled('Subtitle', run('Quarterly status report · Q2 2026')),
    ...[['Summary', 'summary', '1'], ['Highlights', 'summary', '1'], ['Budget', 'summary', '2'], ['Details', 'details', '3'], ['Appendix: landscape section', 'appendix', '5']].map(([label, anchor, page]) =>
      styled('TOC1', `<w:hyperlink w:anchor="${anchor}"><w:r>${t(label)}</w:r><w:r><w:tab/></w:r><w:r>${t(page)}</w:r></w:hyperlink>`),
    ),
    styled('Heading1', `<w:bookmarkStart w:id="1" w:name="summary"/>` + run('Summary') + `<w:bookmarkEnd w:id="1"/>`),
    p(
      run('This report was generated for the ') +
        run('AnyPreview', '<w:b/>') +
        run(' demo. It exercises ') +
        run('italic', '<w:i/>') + run(', ') +
        run('underlined', '<w:u w:val="single"/>') + run(', ') +
        run('struck', '<w:strike/>') + run(', ') +
        run('coloured', '<w:color w:val="C00000"/>') + run(', ') +
        run('highlighted', '<w:highlight w:val="yellow"/>') + run(' and ') +
        run('Small Caps', '<w:smallCaps/>') + run(' text, plus H') + run('2', '<w:vertAlign w:val="subscript"/>') + run('O and E = mc') + run('2', '<w:vertAlign w:val="superscript"/>') +
        run('. Fonts can change too: ') + run('Georgia', '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>') + run(' and ') + run('Courier New', '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/><w:sz w:val="20"/>') + run('.') +
        `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="1"/></w:r>`,
      '<w:jc w:val="both"/>',
    ),
    p(run('Read more at ') + `<w:hyperlink r:id="rIdLink" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr>${t('example.com')}</w:r></w:hyperlink>` + run(', or jump to ') + `<w:hyperlink w:anchor="details"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr>${t('the details section')}</w:r></w:hyperlink>` + run('.')),
    styled('Heading2', run('Highlights')),
    listItem(1, 0, run('Word, Excel and PDF files now preview in the browser.')),
    listItem(1, 1, run('No uploads: files never leave the device.')),
    listItem(1, 2, run('Works offline once loaded.')),
    listItem(1, 0, run('Support tickets about previews fell by 60%.')),
    listItem(1, 0, run('Open time is under one second for typical files.')),
    styled('Heading2', run('Plan')),
    listItem(2, 0, run('Ship presentation previews')),
    listItem(2, 1, run('Slide masters and layouts')),
    listItem(2, 1, run('Charts and SmartArt')),
    listItem(2, 2, run('Bar and line charts first')),
    listItem(2, 2, run('Then the rest')),
    listItem(2, 0, run('Render very large files')),
    listItem(2, 1, run('Virtualised pages')),
    styled('Quote', run('“The fastest document viewer is the one that never makes you wait for a download.”')),
    styled('Heading2', run('Budget')),
    budgetTable(),
    p('', '<w:spacing w:after="0"/>'),
    p(run('Figure 1: weekly documents opened', '<w:i/><w:color w:val="595959"/><w:sz w:val="18"/>') , '<w:jc w:val="center"/><w:keepNext/><w:spacing w:before="200"/>'),
    chartPng ? p(drawing('rIdChart', 4572000, 2286000, 'Chart of documents opened'), '<w:jc w:val="center"/>') : '',
    p(run('Columns line up with tabs:') + '<w:r><w:tab/></w:r>' + run('Q1') + '<w:r><w:tab/></w:r>' + run('Q2') + '<w:r><w:tab/></w:r>' + run('Q3')),
    ...[['Hardware', '1,240.5'], ['Licences', '98.75'], ['Travel', '12,004']].map(([k, v]) =>
      p(run(k) + '<w:r><w:tab/></w:r>' + run(v), '<w:tabs><w:tab w:val="decimal" w:pos="4320"/></w:tabs><w:spacing w:after="0"/>'),
    ),
    p(run('Centred paragraph.'), '<w:jc w:val="center"/>'),
    p(run('Right-aligned paragraph.'), '<w:jc w:val="right"/>'),
    p(run('Shaded paragraph with a border.'), '<w:pBdr><w:top w:val="single" w:sz="6" w:space="4" w:color="ED7D31"/><w:bottom w:val="single" w:sz="6" w:space="4" w:color="ED7D31"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FBE4D5"/>'),
    p(`<w:r><w:br w:type="page"/></w:r>`),
    p(`<w:bookmarkStart w:id="0" w:name="details"/>` + run('Details') + `<w:bookmarkEnd w:id="0"/>`, '<w:pStyle w:val="Heading1"/>'),
    photoPng ? p(drawing('rIdPhoto', 2286000, 1428750, 'Floating image', true) + run(LOREM[0])) : p(run(LOREM[0])),
    ...LOREM.slice(1).map((l) => p(run(l), '<w:jc w:val="both"/>')),
    ...LOREM.map((l) => p(run(l))),
    p(run('Long paragraph that continues on the next page. ', '<w:b/>') + run([...LOREM, ...LOREM, ...LOREM].join(' ')) + `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="2"/></w:r>`, '<w:jc w:val="both"/>'),
    p(run([...LOREM, ...LOREM].join(' ')), '<w:jc w:val="both"/>'),
    p(run('Line one') + '<w:r><w:br/></w:r>' + run('line two after a manual line break.')),
    `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="720"/></w:sectPr></w:pPr></w:p>`,
    styled('Heading1', `<w:bookmarkStart w:id="2" w:name="appendix"/>` + run('Appendix: landscape section') + `<w:bookmarkEnd w:id="2"/>`),
    p(run('This section uses a landscape page so a wide table fits.')),
    wideTable(),
  ].join('');

  const finalSect = `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const document = `${XML}<w:document ${W}><w:body>${body}${finalSect}</w:body></w:document>`;

  const header = `${XML}<w:hdr ${W}>${p(run('Project Phoenix') + '<w:r><w:tab/></w:r><w:r><w:tab/></w:r>' + run('Q2 2026 status report', '<w:i/>'), '<w:pStyle w:val="Header"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="D9D9D9"/></w:pBdr>')}</w:hdr>`;
  const footer = `${XML}<w:ftr ${W}>${p(run('Page ') + field('PAGE', '1') + run(' of ') + field('NUMPAGES', '1'), '<w:pStyle w:val="Footer"/><w:jc w:val="center"/>')}</w:ftr>`;
  const footnotes = `${XML}<w:footnotes ${W}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote><w:footnote w:id="1"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>${run(' Footnotes appear at the bottom of the page that references them, above the footer.')}</w:p></w:footnote><w:footnote w:id="2"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>${run(' A second footnote, referenced at the end of a paragraph that was split across pages.')}</w:p></w:footnote></w:footnotes>`;

  const rels = [
    ['rIdStyles', 'styles', 'styles.xml'],
    ['rIdNumbering', 'numbering', 'numbering.xml'],
    ['rIdSettings', 'settings', 'settings.xml'],
    ['rIdTheme', 'theme', 'theme/theme1.xml'],
    ['rIdHeader', 'header', 'header1.xml'],
    ['rIdFooter', 'footer', 'footer1.xml'],
    ['rIdFootnotes', 'footnotes', 'footnotes.xml'],
  ];
  if (chartPng) rels.push(['rIdChart', 'image', 'media/chart.png']);
  if (photoPng) rels.push(['rIdPhoto', 'image', 'media/photo.png']);
  const relXml = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join('')}<Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/></Relationships>`;

  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': document,
    'word/_rels/document.xml.rels': relXml,
    'word/styles.xml': STYLES,
    'word/numbering.xml': NUMBERING,
    'word/settings.xml': `${XML}<w:settings ${W}><w:defaultTabStop w:val="1440"/></w:settings>`,
    'word/theme/theme1.xml': THEME,
    'word/header1.xml': header,
    'word/footer1.xml': footer,
    'word/footnotes.xml': footnotes,
  };
  const out = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
  if (chartPng) out['word/media/chart.png'] = new Uint8Array(chartPng);
  if (photoPng) out['word/media/photo.png'] = new Uint8Array(photoPng);
  return zipSync(out);
}

/**
 * A second sample for review features: multi-column sections (balanced, separated, with a column
 * break), comments with a reply and a resolved one, and a SmartArt diagram with its stored drawing.
 */
export function buildReviewDocx() {
  const W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';
  const pgSetup = '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/>';
  const sect = (cols, type = 'continuous') => `<w:p><w:pPr><w:sectPr><w:type w:val="${type}"/>${pgSetup}${cols}</w:sectPr></w:pPr></w:p>`;
  const commented = (ids, text) =>
    ids.map((id) => `<w:commentRangeStart w:id="${id}"/>`).join('') + run(text) + ids.map((id) => `<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`).join('');

  // SmartArt: a three-step process. Word reads dgm:relIds; the stored drawing holds the shapes.
  const smartArt = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="5943600" cy="1371600"/><wp:docPr id="40" name="Process diagram"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rIdDgmData" r:lo="rIdDgmLayout" r:qs="rIdDgmStyle" r:cs="rIdDgmColors"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  const step = (i, label) => {
    const x = i * 2148840;
    return `<dsp:sp modelId="{0000000${i}-0000-0000-0000-000000000000}"><dsp:nvSpPr><dsp:cNvPr id="${i + 1}" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr><a:xfrm><a:off x="${x}" y="228600"/><a:ext cx="1645920" cy="914400"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:hueOff val="${i * 120000}"/></a:schemeClr></a:solidFill><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></dsp:spPr><dsp:txBody><a:bodyPr spcFirstLastPara="0" vert="horz" wrap="square" lIns="64008" tIns="64008" rIns="64008" bIns="64008" anchor="ctr" anchorCtr="0"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="1800" kern="1200"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:rPr><a:t>${label}</a:t></a:r></a:p></dsp:txBody><dsp:txXfrm><a:off x="${x}" y="228600"/><a:ext cx="1645920" cy="914400"/></dsp:txXfrm></dsp:sp>`
      + (i < 2 ? `<dsp:sp modelId="{1000000${i}-0000-0000-0000-000000000000}"><dsp:nvSpPr><dsp:cNvPr id="${i + 10}" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr><a:xfrm><a:off x="${x + 1737360}" y="480060"/><a:ext cx="320040" cy="411480"/></a:xfrm><a:prstGeom prst="rightArrow"><a:avLst><a:gd name="adj1" fmla="val 60000"/><a:gd name="adj2" fmla="val 50000"/></a:avLst></a:prstGeom><a:solidFill><a:schemeClr val="accent1"><a:tint val="60000"/></a:schemeClr></a:solidFill></dsp:spPr></dsp:sp>` : '');
  };
  const dgmDrawing = `${XML}<dsp:drawing xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>${['Draft', 'Review', 'Publish'].map((l, i) => step(i, l)).join('')}</dsp:spTree></dsp:drawing>`;
  const dgmData = `${XML}<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="{00000000-0000-0000-0000-0000000000AA}" type="doc"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst/><dgm:bg/><dgm:whole/><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" relId="rIdDgmDrawing" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst></dgm:dataModel>`;

  const body = [
    styled('Title', run('Team newsletter')),
    styled('Subtitle', run('November 2026 · columns, comments and SmartArt')),
    p(run('Reviewers left notes on this page. ') + commented(['0', '1'], 'The launch date moved to early December') + run(' because the translations need another pass. ') + commented(['2'], 'Budget is unchanged.')),
    p(smartArt, '<w:jc w:val="center"/>'),
    sect('<w:cols w:space="720"/>', 'nextPage'),
    styled('Heading2', run('Around the team')),
    ...LOREM.map((l) => p(run(l), '<w:jc w:val="both"/>')),
    styled('Heading2', run('Coming up')),
    p(run(LOREM[2]), '<w:jc w:val="both"/>'),
    sect('<w:cols w:num="2" w:space="720" w:sep="1"/>'),
    p(run('Three columns, with column breaks choosing where each one ends.', '<w:b/>')),
    p(run(LOREM[0]) + '<w:r><w:br w:type="column"/></w:r>'),
    p(run('The second column starts here because of the column break.')),
    p(run(LOREM[1]) + '<w:r><w:br w:type="column"/></w:r>'),
    p(run('Third column, after a second column break.', '<w:b/>') + run(' ' + LOREM[2])),
    sect('<w:cols w:num="3" w:space="360"/>'),
    p(run('Back to a single column for the end of the newsletter. ') + commented(['3'], 'This sentence has a resolved comment.')),
  ].join('');
  const document = `${XML}<w:document ${W} ${W14}><w:body>${body}<w:sectPr><w:type w:val="continuous"/>${pgSetup}<w:cols w:space="720"/></w:sectPr></w:body></w:document>`;

  const comment = (id, author, date, paraId, text) =>
    `<w:comment w:id="${id}" w:author="${author}" w:date="${date}" w:initials="${author.split(' ').map((s) => s[0]).join('')}"><w:p w14:paraId="${paraId}">${run(text)}</w:p></w:comment>`;
  const comments = `${XML}<w:comments ${W} ${W14}>${[
    comment(0, 'Sam Analyst', '2026-11-20T09:30:00Z', '00000001', 'Is early December confirmed with the translators?'),
    comment(1, 'Dana Reviewer', '2026-11-20T10:05:00Z', '00000002', 'Yes, they confirmed on Friday.'),
    comment(2, 'Lee Finance', '2026-11-21T14:00:00Z', '00000003', 'Matches the Q4 plan.'),
    comment(3, 'Sam Analyst', '2026-11-21T16:45:00Z', '00000004', 'Fixed the wording, resolving.'),
  ].join('')}</w:comments>`;
  const commentsEx = `${XML}<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w15:commentEx w15:paraId="00000001" w15:done="0"/><w15:commentEx w15:paraId="00000002" w15:paraIdParent="00000001" w15:done="0"/><w15:commentEx w15:paraId="00000003" w15:done="0"/><w15:commentEx w15:paraId="00000004" w15:done="1"/></w15:commentsEx>`;

  const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = [
    ['rIdStyles', `${OFFICE}/styles`, 'styles.xml'],
    ['rIdNumbering', `${OFFICE}/numbering`, 'numbering.xml'],
    ['rIdTheme', `${OFFICE}/theme`, 'theme/theme1.xml'],
    ['rIdComments', `${OFFICE}/comments`, 'comments.xml'],
    ['rIdCommentsEx', 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended', 'commentsExtended.xml'],
    ['rIdDgmData', `${OFFICE}/diagramData`, 'diagrams/data1.xml'],
    ['rIdDgmDrawing', 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing', 'diagrams/drawing1.xml'],
  ];
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/><Override PartName="/word/diagrams/data1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml"/><Override PartName="/word/diagrams/drawing1.xml" ContentType="application/vnd.ms-office.drawingml.diagramDrawing+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': document,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`,
    'word/styles.xml': STYLES,
    'word/numbering.xml': NUMBERING,
    'word/theme/theme1.xml': THEME,
    'word/comments.xml': comments,
    'word/commentsExtended.xml': commentsEx,
    'word/diagrams/data1.xml': dgmData,
    'word/diagrams/drawing1.xml': dgmDrawing,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

/**
 * A long document for testing large-file handling: `chapters` chapters, each a heading, body text
 * (some paragraphs long enough to split across pages), a small table and a bulleted list, with a
 * page-number footer. About four pages a chapter. With `floatPng`, each chapter's first paragraph
 * also carries a tall picture floating at the right, which text in the next paragraphs wraps around
 * (`floatAt` picks another paragraph of the chapter).
 */
export function buildLongDocx(chapters = 120, { floatPng, floatAt = 0 } = {}) {
  const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const last = Math.max(1, chapters - 10);
  const body = [
    styled('Title', run('A long document')),
    p(run(`${chapters} chapters of text, tables and lists, for checking how long documents scroll, search and print. `) + `<w:hyperlink w:anchor="chapter-${last}"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>${t(`Go to chapter ${last}`)}</w:r></w:hyperlink>`),
  ];
  for (let c = 1; c <= chapters; c++) {
    body.push(styled('Heading1', `<w:bookmarkStart w:id="${c}" w:name="chapter-${c}"/>` + run(`Chapter ${c}`) + `<w:bookmarkEnd w:id="${c}"/>`));
    for (let i = 0; i < 8; i++) {
      const text = `Chapter ${c}, paragraph ${i + 1}. ${LOREM[(c + i) % LOREM.length]}`;
      // One word found nowhere else, far into the document (for search tests).
      const needle = c === Math.ceil(chapters * 0.8) && i === 1 ? ' needle-wombat' : '';
      const figure = floatPng && i === floatAt ? drawing('rIdFloat', 1828800, 3657600, `Figure ${c}`, true) : '';
      body.push(p(figure + run((i % 4 === 3 ? `${text} ${LOREM.join(' ')}` : text) + needle), '<w:jc w:val="both"/>'));
    }
    body.push(styled('Heading2', run(`Figures for chapter ${c}`)));
    const rows = [['Item', 'Planned', 'Actual'], ...Array.from({ length: 6 }, (_, r) => [`Line ${c}.${r + 1}`, String(100 + ((c * 7 + r * 13) % 90)), String(95 + ((c * 11 + r * 5) % 99))])];
    body.push(
      `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3120"/><w:gridCol w:w="3120"/><w:gridCol w:w="3120"/></w:tblGrid>${rows
        .map((r, ri) => `<w:tr>${ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${r.map((v) => `<w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/></w:tcPr>${p(run(v, ri === 0 ? '<w:b/>' : ''))}</w:tc>`).join('')}</w:tr>`)
        .join('')}</w:tbl>`,
    );
    for (let i = 0; i < 3; i++) body.push(listItem(1, 0, run(`Point ${i + 1} of chapter ${c}: ${LOREM[(c + i + 2) % LOREM.length].slice(0, 90)}`)));
  }
  const footer = `${XML}<w:ftr ${W}>${p(run('Page ') + field('PAGE', '1') + run(' of ') + field('NUMPAGES', '1'), '<w:pStyle w:val="Footer"/><w:jc w:val="center"/>')}</w:ftr>`;
  const sect = `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/><w:cols w:space="720"/></w:sectPr>`;
  const rels = [
    ['rIdStyles', 'styles', 'styles.xml'],
    ['rIdNumbering', 'numbering', 'numbering.xml'],
    ['rIdTheme', 'theme', 'theme/theme1.xml'],
    ['rIdFooter', 'footer', 'footer1.xml'],
    ...(floatPng ? [['rIdFloat', 'image', 'media/float.png']] : []),
  ];
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body.join('')}${sect}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join('')}</Relationships>`,
    'word/styles.xml': STYLES,
    'word/numbering.xml': NUMBERING,
    'word/theme/theme1.xml': THEME,
    'word/footer1.xml': footer,
  };
  const out = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]));
  if (floatPng) out['word/media/float.png'] = new Uint8Array(floatPng);
  return zipSync(out);
}

/**
 * A document with one long three-column table (a repeated header row, then `rows` body rows of
 * `rowHeight` twips each) whose middle column is merged down from body row `mergeFrom` for
 * `mergeRows` rows. With the defaults the merge spans the break onto page 2. `rule` is the rows'
 * height rule (`exact` or `atLeast`) and `mergedText` the merged cell's text.
 */
export function buildMergedTableDocx({ rows = 30, rowHeight = 600, rule = 'exact', mergeFrom = 1, mergeRows = rows - mergeFrom + 1, mergedText = 'Merged' } = {}) {
  const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const widths = [3120, 3120, 3120];
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="8" w:space="0" w:color="000000"/>`).join('')}</w:tblBorders>`;
  const tc = (text, extra = '') => `<w:tc><w:tcPr><w:tcW w:w="3120" w:type="dxa"/>${extra}</w:tcPr>${p(text ? run(text) : '', '<w:spacing w:after="0"/>')}</w:tc>`;
  const trs = [`<w:tr><w:trPr><w:tblHeader/><w:trHeight w:val="${rowHeight}" w:hRule="${rule}"/></w:trPr>${tc('Left head')}${tc('Middle head')}${tc('Right head')}</w:tr>`];
  for (let r = 1; r <= rows; r++) {
    const inMerge = r >= mergeFrom && r < mergeFrom + mergeRows;
    const middle = !inMerge ? tc(`Middle ${r}`) : r === mergeFrom ? tc(mergedText, '<w:vMerge w:val="restart"/><w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/>') : tc('', '<w:vMerge/><w:shd w:val="clear" w:color="auto" w:fill="FFF2CC"/>');
    trs.push(`<w:tr><w:trPr><w:trHeight w:val="${rowHeight}" w:hRule="${rule}"/></w:trPr>${tc(`Left ${r}`)}${middle}${tc(`Right ${r}`)}</w:tr>`);
  }
  const table = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}<w:tblCellMar><w:left w:w="108" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${trs.join('')}</w:tbl>`;
  const body = [p(run('A table with a merged cell across a page break.')), table, p(run('After the table.'))];
  const sect = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body.join('')}${sect}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    'word/styles.xml': STYLES,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

/**
 * A document with a two-column table whose second row is taller than a page (W1C): its left cell
 * holds `lines` numbered paragraphs ("Line 1" …), its right cell one word. With `cantSplit` the row
 * is marked to stay on one page.
 */
export function buildTallRowDocx({ lines = 80, cantSplit = false, nested = 0 } = {}) {
  const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="8" w:space="0" w:color="000000"/>`).join('')}</w:tblBorders>`;
  const tc = (paras) => `<w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${paras.join('')}</w:tc>`;
  const line = (text) => p(run(text), '<w:spacing w:after="0"/>');
  const tall = Array.from({ length: lines }, (_, i) => line(`Line ${i + 1}`));
  // nested: the lines sit inside that many tables, one inside the other, in the tall cell.
  let content = tall;
  for (let n = 0; n < nested; n++) content = [`<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${content.join('')}</w:tc></w:tr></w:tbl>`, line('')];
  const trPr = cantSplit ? '<w:trPr><w:cantSplit/></w:trPr>' : '';
  const trs = [`<w:tr>${tc([line('Head left')])}${tc([line('Head right')])}</w:tr>`, `<w:tr>${trPr}${tc(content)}${tc([line('Short')])}</w:tr>`, `<w:tr>${tc([line('After left')])}${tc([line('After right')])}</w:tr>`];
  const table = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr><w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>${trs.join('')}</w:tbl>`;
  const body = [p(run('A table row taller than a page.')), table, p(run('After the table.'))];
  const sect = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body.join('')}${sect}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    'word/styles.xml': STYLES,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

/**
 * A document with tracked changes by two authors (E4C): inserted and deleted text, a formatting
 * change, a deleted and an inserted paragraph mark, a move, a paragraph property change, inserted
 * and deleted table rows, and `deletedParagraphs` whole paragraphs deleted (enough by default to
 * fill a page, so the number of pages depends on the markup mode).
 */
export function buildTrackedChangesDocx({ deletedParagraphs = 8 } = {}) {
  const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const A = 'w:author="Alice Editor" w:date="2026-12-01T10:00:00Z"';
  const B = 'w:author="Bob Reviewer" w:date="2026-12-02T11:30:00Z"';
  let id = 100;
  const ins = (who, content) => `<w:ins w:id="${id++}" ${who}>${content}</w:ins>`;
  const del = (who, text, rPr = '') => `<w:del w:id="${id++}" ${who}><w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:delText xml:space="preserve">${esc(text)}</w:delText></w:r></w:del>`;
  const mark = (kind, who) => `<w:rPr><w:${kind} w:id="${id++}" ${who}/></w:rPr>`;
  const deleted = Array.from({ length: deletedParagraphs }, (_, i) => p(del('w:author="Alice Editor" w:date="2026-12-01T10:05:00Z"', `Removed paragraph ${i + 1}. ${LOREM[i % LOREM.length]}`), mark('del', A)));
  const tc = (text) => `<w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${p(run(text))}</w:tc>`;
  const tcDel = (text) => `<w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${p(del(A, text))}</w:tc>`;
  const tcIns = (text) => `<w:tc><w:tcPr><w:tcW w:w="4680" w:type="dxa"/></w:tcPr>${p(ins(B, run(text)))}</w:tc>`;
  const table = `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="4680"/><w:gridCol w:w="4680"/></w:tblGrid>`
    + `<w:tr>${tc('Item')}${tc('Price')}</w:tr>`
    + `<w:tr><w:trPr><w:del w:id="${id++}" ${A}/></w:trPr>${tcDel('Old row')}${tcDel('10')}</w:tr>`
    + `<w:tr><w:trPr><w:ins w:id="${id++}" ${B}/></w:trPr>${tcIns('New row')}${tcIns('20')}</w:tr>`
    + `<w:tr>${tc('Kept row')}${tc('30')}</w:tr></w:tbl>`;
  const body = [
    styled('Title', run('Contract draft')),
    p(run('The term is ') + del(A, 'twelve') + ins(A, run('eighteen')) + run(' months.')),
    p(run('Payment is due ') + ins(B, run('within 30 days ')) + run('after delivery.')),
    p(`<w:r><w:rPr><w:b/><w:rPrChange w:id="${id++}" ${B}><w:rPr/></w:rPrChange></w:rPr>${t('Important:')}</w:r>` + run(' read before signing.')),
    ...deleted,
    p(run('Notices go to the address above.')),
    p(run('Split here, '), mark('ins', B)),
    p(run('joined on reject.')),
    p(`<w:moveFromRangeStart w:id="${id++}" ${A} w:name="move1"/><w:moveFrom w:id="${id++}" ${A}><w:r><w:delText xml:space="preserve">Moved sentence. </w:delText></w:r></w:moveFrom><w:moveFromRangeEnd w:id="${id - 2}"/>` + run('Stays here.')),
    p(run('Destination: ') + `<w:moveToRangeStart w:id="${id++}" ${A} w:name="move1"/><w:moveTo w:id="${id++}" ${A}>${run('Moved sentence.')}</w:moveTo><w:moveToRangeEnd w:id="${id - 2}"/>`),
    p(run('Centred now, left before.'), `<w:jc w:val="center"/><w:pPrChange w:id="${id++}" ${B}><w:pPr/></w:pPrChange>`),
    table,
    p(run('End of draft.')),
  ].join('');
  const sect = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${XML}<w:document ${W}><w:body>${body}${sect}</w:body></w:document>`,
    'word/_rels/document.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    'word/styles.xml': STYLES,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}
