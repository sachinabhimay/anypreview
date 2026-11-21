// Builds DrawingML chart parts (c:chartSpace) for the demo samples and parser tests.
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const strCache = (values) => `<c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
const numCache = (values, fmt = 'General') => `<c:numCache><c:formatCode>${esc(fmt)}</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => (v === null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache>`;

/**
 * series: [{ name, values, color?, fmt?, labels? }]
 * plots: [{ type: 'bar'|'line'|'pie'|'doughnut'|'area'|'scatter', barDir, grouping, series, secondary? }]
 */
export function chartXml({ title, categories, plots, legend = 'b', modern = true }) {
  let ser = 0;
  const axIds = { cat: 1001, val: 1002, cat2: 1003, val2: 1004 };
  const plotXml = plots
    .map((p) => {
      const tag = { bar: 'barChart', line: 'lineChart', pie: 'pieChart', doughnut: 'doughnutChart', area: 'areaChart' }[p.type];
      const series = p.series
        .map((s) => {
          const i = ser++;
          const fill = s.color
            ? p.type === 'line'
              ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>`
              : `<c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill></c:spPr>`
            : '';
          const labels = s.labels ? `<c:dLbls><c:numFmt formatCode="${esc(s.labels)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="1"/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` : '';
          return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${String.fromCharCode(66 + i)}$1</c:f>${strCache([s.name])}</c:strRef></c:tx>${fill}${labels}<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${categories.length + 1}</c:f>${strCache(categories)}</c:strRef></c:cat><c:val><c:numRef><c:f>Sheet1!$${String.fromCharCode(66 + i)}$2:$${String.fromCharCode(66 + i)}$${categories.length + 1}</c:f>${numCache(s.values, s.fmt)}</c:numRef></c:val>${p.type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
        })
        .join('');
      const axes = p.type === 'pie' || p.type === 'doughnut' ? '' : `<c:axId val="${p.secondary ? axIds.cat2 : axIds.cat}"/><c:axId val="${p.secondary ? axIds.val2 : axIds.val}"/>`;
      const extra =
        p.type === 'bar'
          ? `<c:barDir val="${p.barDir ?? 'col'}"/><c:grouping val="${p.grouping ?? 'clustered'}"/><c:varyColors val="0"/>`
          : p.type === 'line' || p.type === 'area'
            ? `<c:grouping val="${p.grouping ?? 'standard'}"/><c:varyColors val="0"/>`
            : '<c:varyColors val="1"/>';
      const tail =
        p.type === 'bar'
          ? `<c:gapWidth val="80"/>${p.grouping && p.grouping !== 'clustered' ? '<c:overlap val="100"/>' : ''}`
          : p.type === 'line'
            ? '<c:marker val="1"/>'
            : p.type === 'doughnut'
              ? '<c:firstSliceAng val="0"/><c:holeSize val="55"/>'
              : p.type === 'pie'
                ? '<c:firstSliceAng val="0"/>'
                : '';
      return `<c:${tag}>${extra}${series}${tail}${axes}</c:${tag}>`;
    })
    .join('');
  const hasAxes = plots.some((p) => p.type !== 'pie' && p.type !== 'doughnut');
  const secondary = plots.some((p) => p.secondary);
  const gray = `<c:spPr><a:noFill/><a:ln w="9525"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="15000"/><a:lumOff val="85000"/></a:schemeClr></a:solidFill></a:ln></c:spPr>`;
  const catAx = (id, cross, pos, deleted) =>
    `<c:catAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${deleted ? 1 : 0}"/><c:axPos val="${pos}"/><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${gray}<c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>`;
  const valAx = (id, cross, pos, fmt, grid, crosses = 'autoZero') =>
    `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${grid ? `<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="15000"/><a:lumOff val="85000"/></a:schemeClr></a:solidFill></a:ln></c:spPr></c:majorGridlines>` : ''}<c:numFmt formatCode="${esc(fmt)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:crossAx val="${cross}"/><c:crosses val="${crosses}"/><c:crossBetween val="between"/></c:valAx>`;
  const axesXml = hasAxes
    ? catAx(axIds.cat, axIds.val, 'b', false) +
      valAx(axIds.val, axIds.cat, 'l', plots.find((p) => !p.secondary)?.series[0]?.fmt ?? 'General', true) +
      (secondary ? catAx(axIds.cat2, axIds.val2, 'b', true) + valAx(axIds.val2, axIds.cat2, 'r', plots.find((p) => p.secondary)?.series[0]?.fmt ?? 'General', false, 'max') : '')
    : '';
  const titleXml = title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="en-US"/><a:t>${esc(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>';
  const style = modern ? '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="c14" xmlns:c14="http://schemas.microsoft.com/office/drawing/2007/8/2/chart"><c14:style val="102"/></mc:Choice><mc:Fallback><c:style val="2"/></mc:Fallback></mc:AlternateContent>' : '';
  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:date1904 val="0"/><c:roundedCorners val="0"/>${style}<c:chart>${titleXml}<c:plotArea><c:layout/>${plotXml}${axesXml}</c:plotArea>${legend ? `<c:legend><c:legendPos val="${legend}"/><c:overlay val="0"/></c:legend>` : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr></c:chartSpace>`;
}

export const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
