import type { OpcPackage } from '../ooxml/package';
import { attr, element, elements, localName, numAttr, textContent, type XmlElement } from '../xml/parse';
import { resolveColor, type ColorContext } from '../drawingml/color';
import { emuPx } from '../drawingml/fill';
import { formatValue } from '../xlsx/numfmt';
import type { Axis, ChartLine, ChartMarker, ChartModel, ChartText, ChartType, DataLabels, PlotGroup, Series } from './types';

const val = (el: XmlElement | undefined) => attr(el, 'val');
const bool = (el: XmlElement | undefined, fallback = false) => (el ? !['0', 'false'].includes(val(el) ?? '1') : fallback);

/** Plot element → chart type. 3D variants are drawn as their 2D equivalents. */
const PLOT_TYPES: Record<string, { type: ChartType; approx?: string }> = {
  barChart: { type: 'bar' },
  bar3DChart: { type: 'bar', approx: '3D charts (drawn flat)' },
  lineChart: { type: 'line' },
  line3DChart: { type: 'line', approx: '3D charts (drawn flat)' },
  areaChart: { type: 'area' },
  area3DChart: { type: 'area', approx: '3D charts (drawn flat)' },
  pieChart: { type: 'pie' },
  pie3DChart: { type: 'pie', approx: '3D charts (drawn flat)' },
  ofPieChart: { type: 'pie', approx: 'pie-of-pie charts (drawn as pies)' },
  doughnutChart: { type: 'doughnut' },
  scatterChart: { type: 'scatter' },
  radarChart: { type: 'radar' },
  stockChart: { type: 'line', approx: 'stock charts (drawn as lines)' },
  bubbleChart: { type: 'scatter', approx: 'bubble charts (drawn as scatter)' },
};

const AUTO_MARKERS: ChartMarker['symbol'][] = ['diamond', 'square', 'triangle', 'x', 'star', 'circle', 'plus', 'dash'];

interface Ctx {
  color: ColorContext;
  base: ChartText;
}

/** Office's automatic series colours: accent1..6, then darker and lighter variations. */
function autoColor(i: number, ctx: ColorContext): string {
  const accent = `accent${(i % 6) + 1}`;
  const cycle = Math.floor(i / 6) % 4;
  const mods: XmlElement[] =
    cycle === 1 ? [{ name: 'a:lumMod', attrs: { val: '60000' }, children: [] }] :
    cycle === 2 ? [{ name: 'a:lumMod', attrs: { val: '80000' }, children: [] }, { name: 'a:lumOff', attrs: { val: '20000' }, children: [] }] :
    cycle === 3 ? [{ name: 'a:lumMod', attrs: { val: '80000' }, children: [] }] : [];
  return resolveColor({ name: 'a:schemeClr', attrs: { val: accent }, children: mods }, ctx) ?? '#4472c4';
}

function fillOf(spPr: XmlElement | undefined, ctx: ColorContext): string | undefined | null {
  if (!spPr) return undefined;
  if (element(spPr, 'noFill')) return null;
  const solid = element(spPr, 'solidFill');
  if (solid) return resolveColor(solid, ctx);
  const grad = element(spPr, 'gradFill');
  if (grad) return resolveColor(elements(element(grad, 'gsLst'), 'gs')[0], ctx);
  const patt = element(spPr, 'pattFill');
  if (patt) return resolveColor(element(patt, 'fgClr'), ctx);
  return undefined;
}

const DASHES: Record<string, number[]> = { dash: [4, 3], sysDash: [3, 1], dot: [1, 2], sysDot: [1, 1], lgDash: [8, 3], dashDot: [4, 3, 1, 3] };

/** a:ln → ChartLine; null means "no line"; undefined means "not specified". */
function lineOf(spPr: XmlElement | undefined, ctx: ColorContext): ChartLine | undefined | null {
  const ln = element(spPr, 'ln');
  if (!ln) return undefined;
  if (element(ln, 'noFill')) return null;
  const fill = element(ln, 'solidFill') ?? element(ln, 'gradFill');
  const color = fill ? (localName(fill.name) === 'gradFill' ? resolveColor(elements(element(fill, 'gsLst'), 'gs')[0], ctx) : resolveColor(fill, ctx)) : undefined;
  const w = numAttr(ln, 'w');
  const dash = val(element(ln, 'prstDash'));
  if (!color && w === undefined) return undefined;
  return { color: color ?? '#000000', width: w !== undefined ? Math.max(0.5, emuPx(w)) : 1, dash: dash && dash !== 'solid' ? DASHES[dash] : undefined };
}

/** Text style from c:txPr / c:rich (first paragraph's defRPr or first run). */
function textStyle(holder: XmlElement | undefined, ctx: Ctx, base: ChartText, fallbackScale = 1): ChartText {
  const body = element(holder, 'txPr') ?? element(element(holder, 'tx'), 'rich');
  const p = element(body, 'p');
  const rPr = element(element(p, 'pPr'), 'defRPr') ?? element(element(p, 'r'), 'rPr');
  const sz = numAttr(rPr, 'sz');
  const b = attr(rPr, 'b');
  const color = resolveColor(element(rPr, 'solidFill'), ctx.color);
  return {
    text: '',
    size: sz ? sz / 100 : base.size * fallbackScale,
    bold: b !== undefined ? b === '1' : base.bold,
    color: color ?? base.color,
  };
}

/** Plain text of a c:tx (rich text or a cached string reference). */
function txText(tx: XmlElement | undefined): string | undefined {
  if (!tx) return undefined;
  const rich = element(tx, 'rich');
  if (rich) return elements(rich, 'p').map((p) => elements(p, 'r').map((r) => textContent(element(r, 't'))).join('')).join('\n');
  const cache = element(element(tx, 'strRef'), 'strCache');
  if (cache) return elements(cache, 'pt').map((pt) => textContent(element(pt, 'v'))).join(' ');
  const v = element(tx, 'v');
  return v ? textContent(v) : undefined;
}

/** Cached points of a data source (strRef, numRef, multiLvlStrRef, literals). */
function points(src: XmlElement | undefined): { values: string[]; formatCode?: string } {
  if (!src) return { values: [] };
  const ref = element(src, 'numRef') ?? element(src, 'strRef') ?? element(src, 'multiLvlStrRef');
  const cache =
    element(ref, 'numCache') ?? element(ref, 'strCache') ?? element(ref, 'multiLvlStrCache') ?? element(src, 'numLit') ?? element(src, 'strLit');
  if (!cache) return { values: [] };
  // Multi-level categories: use the innermost level.
  const level = localName(cache.name) === 'multiLvlStrCache' ? elements(cache, 'lvl')[0] : cache;
  // ptCount is a child element; points not listed are gaps.
  const count = numAttr(element(cache, 'ptCount'), 'val') ?? 0;
  const out: string[] = new Array(count).fill('');
  for (const pt of elements(level, 'pt')) {
    const idx = numAttr(pt, 'idx') ?? 0;
    out[idx] = textContent(element(pt, 'v'));
  }
  const formatCode = textContent(element(cache, 'formatCode')) || undefined;
  return { values: out, formatCode };
}

const toNumber = (s: string): number | null => (s === '' || !Number.isFinite(Number(s)) ? null : Number(s));

function readLabels(dLbls: XmlElement | undefined, ctx: Ctx): DataLabels | undefined {
  if (!dLbls || element(dLbls, 'delete') && bool(element(dLbls, 'delete'))) return undefined;
  const labels: DataLabels = {
    showValue: bool(element(dLbls, 'showVal')),
    showCategory: bool(element(dLbls, 'showCatName')),
    showSeries: bool(element(dLbls, 'showSerName')),
    showPercent: bool(element(dLbls, 'showPercent')),
    position: val(element(dLbls, 'dLblPos')) as DataLabels['position'],
    numFmt: attr(element(dLbls, 'numFmt'), 'formatCode'),
    text: textStyle(dLbls, ctx, ctx.base),
  };
  return labels.showValue || labels.showCategory || labels.showSeries || labels.showPercent ? labels : undefined;
}

function readMarker(m: XmlElement | undefined, ctx: Ctx): ChartMarker | undefined {
  if (!m) return undefined;
  const symbol = val(element(m, 'symbol')) as ChartMarker['symbol'] | undefined;
  if (symbol === 'none') return { symbol: 'none', size: 0 };
  const spPr = element(m, 'spPr');
  const fill = fillOf(spPr, ctx.color);
  const line = lineOf(spPr, ctx.color);
  return {
    symbol: symbol ?? 'circle',
    size: numAttr(element(m, 'size'), 'val') ?? 5,
    fill: fill ?? undefined,
    line: line ? line.color : undefined,
  };
}

function readAxis(ax: XmlElement, ctx: Ctx, gridDefault: string): Axis {
  const tag = localName(ax.name);
  const scaling = element(ax, 'scaling');
  const grid = element(ax, 'majorGridlines');
  const gridLine = grid ? lineOf(element(grid, 'spPr'), ctx.color) : undefined;
  const axisLine = lineOf(element(ax, 'spPr'), ctx.color);
  const titleEl = element(ax, 'title');
  const crosses = val(element(ax, 'crosses'));
  return {
    kind: tag === 'valAx' ? 'value' : tag === 'dateAx' ? 'date' : 'category',
    position: (val(element(ax, 'axPos')) ?? 'b') as Axis['position'],
    visible: !bool(element(ax, 'delete')) && val(element(ax, 'tickLblPos')) !== 'none',
    reversed: val(element(scaling, 'orientation')) === 'maxMin',
    min: numAttr(element(scaling, 'min'), 'val'),
    max: numAttr(element(scaling, 'max'), 'val'),
    majorUnit: numAttr(element(ax, 'majorUnit'), 'val'),
    numFmt: attr(element(ax, 'numFmt'), 'sourceLinked') === '1' ? undefined : attr(element(ax, 'numFmt'), 'formatCode'),
    gridlines: grid ? (gridLine === null ? undefined : (gridLine ?? { color: gridDefault, width: 0.75 })) : undefined,
    line: axisLine === null ? undefined : (axisLine ?? { color: '#d9d9d9', width: 0.75 }),
    labels: textStyle(ax, ctx, ctx.base),
    title: titleEl ? { ...textStyle(titleEl, ctx, ctx.base), text: txText(element(titleEl, 'tx')) ?? '' } : undefined,
    crosses: crosses === 'min' || crosses === 'max' ? crosses : 'autoZero',
    between: true,
  };
}

/** Parse a chart part (c:chartSpace) into a ChartModel. */
export function parseChartXml(doc: XmlElement, color: ColorContext): ChartModel {
  const chart = element(doc, 'chart');
  if (!chart) throw new Error('not a chart part');
  const plotArea = element(chart, 'plotArea');
  // Office 2013+ charts carry a c14 style; older ones look different by default.
  const modern = !!doc.children.some((c) => typeof c !== 'string' && localName(c.name) === 'AlternateContent');
  const baseStyle: ChartText = { text: '', size: 10, bold: false, color: modern ? '#595959' : '#000000' };
  const ctx: Ctx = { color, base: baseStyle };
  ctx.base = textStyle(doc, ctx, baseStyle);
  const unsupported = new Set<string>();

  // Axes by id.
  const axes = new Map<string, Axis & { id: string; crossAx?: string; crossBetween?: string }>();
  for (const ax of elements(plotArea).filter((e) => ['catAx', 'valAx', 'dateAx'].includes(localName(e.name)))) {
    const id = val(element(ax, 'axId')) ?? '';
    axes.set(id, { ...readAxis(ax, ctx, modern ? '#d9d9d9' : '#868686'), id, crossAx: val(element(ax, 'crossAx')), crossBetween: val(element(ax, 'crossBetween')) });
  }
  const firstValueAxisId = [...axes.values()].find((a) => a.kind === 'value')?.id;

  let seriesIndex = 0;
  const plots: PlotGroup[] = [];
  const plotAxisIds = new Map<PlotGroup, Array<string | undefined>>();
  for (const el of elements(plotArea)) {
    const kind = PLOT_TYPES[localName(el.name)];
    if (!kind) continue;
    if (kind.approx) unsupported.add(kind.approx);
    const type: ChartType = localName(el.name) === 'barChart' || localName(el.name) === 'bar3DChart' ? 'bar' : kind.type;
    const axIds = elements(el, 'axId').map(val);
    const valueAxis = axIds.map((id) => axes.get(id ?? '')).find((a) => a?.kind === 'value');
    const groupLabels = readLabels(element(el, 'dLbls'), ctx);
    const plotMarkers = localName(el.name) === 'lineChart' && bool(element(el, 'marker'), true);
    const scatterStyle = val(element(el, 'scatterStyle')) ?? 'lineMarker';
    const plot: PlotGroup = {
      type,
      barDirection: val(element(el, 'barDir')) === 'bar' ? 'bar' : 'col',
      grouping: (val(element(el, 'grouping')) ?? (type === 'bar' ? 'clustered' : 'standard')) as PlotGroup['grouping'],
      varyColors: bool(element(el, 'varyColors'), type === 'pie' || type === 'doughnut'),
      gapWidth: numAttr(element(el, 'gapWidth'), 'val') ?? 150,
      overlap: numAttr(element(el, 'overlap'), 'val') ?? (val(element(el, 'grouping'))?.includes('tacked') ? 100 : 0),
      holeSize: numAttr(element(el, 'holeSize'), 'val') ?? 50,
      firstSliceAngle: numAttr(element(el, 'firstSliceAng'), 'val') ?? 0,
      lines: type === 'scatter' && !['marker', 'none'].includes(scatterStyle),
      series: [],
      secondary: !!valueAxis && valueAxis.id !== firstValueAxisId,
      labels: groupLabels,
    };
    for (const ser of elements(el, 'ser')) {
      const i = seriesIndex++;
      const cats = points(element(ser, 'cat') ?? element(ser, 'xVal'));
      const vals = points(element(ser, 'val') ?? element(ser, 'yVal'));
      const spPr = element(ser, 'spPr');
      const fill = fillOf(spPr, color);
      const line = lineOf(spPr, color);
      const auto = autoColor(i, color);
      const isLine = type === 'line' || type === 'radar' || (type === 'scatter' && plot.lines);
      const pointFills = new Map<number, string>();
      for (const dPt of elements(ser, 'dPt')) {
        const f = fillOf(element(dPt, 'spPr'), color);
        if (f) pointFills.set(numAttr(element(dPt, 'idx'), 'val') ?? 0, f);
      }
      let marker = readMarker(element(ser, 'marker'), ctx);
      if (!marker && (plotMarkers || (type === 'scatter' && scatterStyle !== 'line' && scatterStyle !== 'smooth'))) {
        marker = { symbol: modern ? 'circle' : AUTO_MARKERS[i % AUTO_MARKERS.length]!, size: 5 };
      }
      if (marker && marker.symbol !== 'none') {
        marker.fill ??= auto;
        marker.line ??= auto;
      }
      const categories =
        type === 'scatter'
          ? cats.values
          : cats.values.length
            ? cats.values.map((c) => (cats.formatCode && toNumber(c) !== null ? formatValue(Number(c), cats.formatCode).text : c))
            : vals.values.map((_, k) => String(k + 1));
      const series: Series = {
        name: txText(element(ser, 'tx')) ?? `Series ${i + 1}`,
        categories,
        values: vals.values.map(toNumber),
        xValues: type === 'scatter' ? (cats.values.length ? cats.values.map(toNumber) : vals.values.map((_, k) => k + 1)) : undefined,
        numFmt: vals.formatCode,
        fill: fill === null ? 'none' : (fill ?? (isLine ? undefined : auto)),
        line: line === null ? undefined : (line ?? (isLine ? { color: auto, width: modern ? 2.25 * (4 / 3) : 3 } : undefined)),
        marker,
        smooth: bool(element(ser, 'smooth')) || scatterStyle === 'smooth' || scatterStyle === 'smoothMarker',
        pointFills,
        explosion: numAttr(element(ser, 'explosion'), 'val') ?? 0,
        labels: readLabels(element(ser, 'dLbls'), ctx) ?? groupLabels,
      };
      plot.series.push(series);
    }
    // Pies colour each slice; bars with varyColors colour each point of a single series.
    if (plot.varyColors && (type === 'pie' || type === 'doughnut' || plot.series.length === 1)) {
      for (const s of plot.series) {
        s.values.forEach((_, k) => {
          if (!s.pointFills.has(k)) s.pointFills.set(k, autoColor(k, color));
        });
      }
    }
    plots.push(plot);
    plotAxisIds.set(plot, axIds);
  }

  // Assign axes. Scatter charts have two value axes (x and y).
  let categoryAxis: Axis | undefined;
  let valueAxis: Axis | undefined;
  let secondaryValueAxis: Axis | undefined;
  let xValueAxis: Axis | undefined;
  for (const plot of plots) {
    const ids = plotAxisIds.get(plot) ?? [];
    const own = ids.map((id) => axes.get(id ?? '')).filter((a): a is NonNullable<typeof a> => !!a);
    if (plot.type === 'scatter') {
      const horizontal = own.find((a) => a.position === 'b' || a.position === 't');
      const vertical = own.find((a) => a !== horizontal);
      xValueAxis ??= horizontal;
      if (vertical) valueAxis ??= vertical;
      continue;
    }
    const cat = own.find((a) => a.kind !== 'value');
    const v = own.find((a) => a.kind === 'value');
    if (plot.secondary) secondaryValueAxis ??= v;
    else {
      categoryAxis ??= cat;
      valueAxis ??= v;
    }
  }
  if (categoryAxis && valueAxis) {
    const crossBetween = (valueAxis as { crossBetween?: string }).crossBetween;
    categoryAxis.between = crossBetween ? crossBetween === 'between' : plots.some((p) => p.type === 'bar');
  }

  // Title: explicit text, or the series name for single-series charts.
  const titleEl = element(chart, 'title');
  let title: ChartText | undefined;
  if (titleEl && !bool(element(chart, 'autoTitleDeleted'))) {
    const explicit = txText(element(titleEl, 'tx'));
    const allSeries = plots.flatMap((p) => p.series);
    const text = explicit ?? (allSeries.length === 1 ? allSeries[0]!.name : undefined);
    if (text) title = { ...textStyle(titleEl, ctx, { ...ctx.base, bold: !modern }, modern ? 1.4 : 1.2), text };
  }

  const legendEl = element(chart, 'legend');
  const layout = element(element(plotArea, 'layout'), 'manualLayout');
  const num = (n: string) => numAttr(element(layout, n), 'val');
  const spPr = elements(doc).find((e) => localName(e.name) === 'spPr');
  const bg = fillOf(spPr, color);
  const border = lineOf(spPr, color);
  const plotBg = fillOf(element(plotArea, 'spPr'), color);

  return {
    title,
    plots,
    categoryAxis,
    valueAxis,
    secondaryValueAxis,
    xValueAxis,
    legend: legendEl
      ? {
          position: (val(element(legendEl, 'legendPos')) ?? 'r') as 'r' | 'l' | 't' | 'b' | 'tr',
          overlay: bool(element(legendEl, 'overlay')),
          text: textStyle(legendEl, ctx, ctx.base),
        }
      : undefined,
    background: bg === null ? undefined : (bg ?? '#ffffff'),
    border: border === null ? undefined : (border ?? (modern ? undefined : { color: '#868686', width: 0.75 })),
    plotBackground: plotBg ?? undefined,
    plotLayout:
      layout && num('x') !== undefined && num('w') !== undefined
        ? { x: num('x')!, y: num('y') ?? 0, w: num('w')!, h: num('h') ?? 1, inner: val(element(layout, 'layoutTarget')) === 'inner' }
        : undefined,
    text: ctx.base,
    unsupported: [...unsupported],
  };
}

/** Load and parse a chart part from a package. */
export function parseChartPart(pkg: OpcPackage, path: string, color: ColorContext): ChartModel {
  const doc = pkg.xml(path);
  if (!doc) throw new Error(`missing chart part ${path}`);
  return parseChartXml(doc, color);
}
