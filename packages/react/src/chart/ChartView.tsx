import { isValidElement, useMemo, type ReactElement, type ReactNode } from 'react';
import type { Axis, ChartModel, ChartText, PlotGroup, Series } from '@anypreview/core';
import { dataLabelText, pieLabelText, pieValues } from '@anypreview/core/internal/chart/text';
import { formatValue } from '@anypreview/core/internal/xlsx/numfmt';
import { useI18n } from '../messages';

/** Chart rendering shared by the DOCX, XLSX and PPTX viewers. Pure SVG, sized in px. */

const FONT = 'Carlito, Calibri, "Segoe UI", system-ui, sans-serif';
const PT = 4 / 3;

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** Text width in px using a canvas (falls back to an estimate without a DOM). */
function measure(text: string, style: ChartText): number {
  if (measureCtx === undefined) measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  const px = style.size * PT;
  if (!measureCtx) return text.length * px * 0.52;
  measureCtx.font = `${style.bold ? 700 : 400} ${px}px ${FONT}`;
  return measureCtx.measureText(text).width;
}

const lineHeight = (t: ChartText) => t.size * PT * 1.25;

/**
 * A text label. `order` marks the labels search reads (C0C: title, axis titles, data labels) and
 * their reading order, as core's `chartText` lists them; other labels (axis numbers, categories,
 * the legend) are left out of search.
 */
function Label({ x, y, text, style, anchor = 'middle', baseline = 'middle', rotate, order }: { x: number; y: number; text: string; style: ChartText; anchor?: 'start' | 'middle' | 'end'; baseline?: 'middle' | 'hanging' | 'auto'; rotate?: number; order?: number[] }) {
  return (
    <text
      data-search-skip={order ? undefined : ''}
      x={x}
      y={y}
      fill={style.color}
      fontSize={style.size * PT}
      fontWeight={style.bold ? 700 : 400}
      fontFamily={FONT}
      textAnchor={anchor}
      dominantBaseline={baseline === 'middle' ? 'central' : baseline}
      transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined}
    >
      {text}
    </text>
  );
}

// ---------- scales ----------

interface Scale {
  min: number;
  max: number;
  step: number;
  /** Map a value to a pixel along the axis. */
  map: (v: number) => number;
}

function niceStep(raw: number): number {
  const exp = Math.floor(Math.log10(raw));
  const f = raw / 10 ** exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * 10 ** exp;
}

/** Excel-like automatic axis bounds: include zero for one-signed data, round to 1/2/5 steps. */
function makeScale(values: number[], axis: Axis | undefined, from: number, to: number, percent = false): Scale {
  let lo = percent ? 0 : Math.min(0, ...values);
  let hi = percent ? 1 : Math.max(0, ...values);
  if (!values.length) [lo, hi] = [0, 1];
  if (lo === hi) hi = lo + 1;
  const maxTicks = Math.max(2, Math.floor(Math.abs(to - from) / 28));
  const step = axis?.majorUnit ?? (percent ? (maxTicks >= 10 ? 0.1 : 0.2) : niceStep((hi - lo) / maxTicks));
  // Tolerances guard against floating-point noise (e.g. 0.30000000000000004) in both directions.
  let min = axis?.min ?? Math.floor(lo / step + 1e-9) * step;
  let max = axis?.max ?? Math.ceil(hi / step - 1e-9) * step;
  if (max <= min) max = min + step;
  if (axis?.min === undefined && min > 0 && min < hi / 6) min = 0;
  const reversed = axis?.reversed ?? false;
  const [a, b] = reversed ? [to, from] : [from, to];
  return { min, max, step, map: (v) => a + ((v - min) / (max - min)) * (b - a) };
}

function ticks(s: Scale): number[] {
  const out: number[] = [];
  for (let v = s.min, i = 0; v <= s.max + s.step * 1e-6 && i < 200; v = s.min + ++i * s.step) out.push(Math.round(v / s.step) * s.step);
  return out;
}

const fmt = (v: number, code: string | undefined) => formatValue(v, code ?? 'General').text.trim();

// ---------- geometry helpers ----------

/** Catmull-Rom spline through points, as cubic Béziers (Office's "smoothed line"). */
function smoothPath(pts: Array<[number, number]>): string {
  if (pts.length < 3) return `M${pts.map((p) => p.join(' ')).join(' L')}`;
  let d = `M${pts[0]![0]} ${pts[0]![1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p2[0]} ${p2[1]}`;
  }
  return d;
}

function Marker({ x, y, m }: { x: number; y: number; m: NonNullable<Series['marker']> }) {
  if (m.symbol === 'none') return null;
  const r = (m.size * PT) / 2;
  const fill = m.fill ?? 'none';
  const stroke = m.line ?? m.fill;
  switch (m.symbol) {
    case 'square':
      return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} fill={fill} stroke={stroke} />;
    case 'diamond':
      return <path d={`M${x} ${y - r} L${x + r} ${y} L${x} ${y + r} L${x - r} ${y} Z`} fill={fill} stroke={stroke} />;
    case 'triangle':
      return <path d={`M${x} ${y - r} L${x + r} ${y + r} L${x - r} ${y + r} Z`} fill={fill} stroke={stroke} />;
    case 'x':
      return <path d={`M${x - r} ${y - r} L${x + r} ${y + r} M${x + r} ${y - r} L${x - r} ${y + r}`} stroke={stroke} strokeWidth={1.5} />;
    case 'plus':
      return <path d={`M${x - r} ${y} L${x + r} ${y} M${x} ${y - r} L${x} ${y + r}`} stroke={stroke} strokeWidth={1.5} />;
    case 'dash':
      return <path d={`M${x - r} ${y} L${x + r} ${y}`} stroke={stroke} strokeWidth={2} />;
    case 'star':
      return <path d={`M${x - r} ${y} L${x + r} ${y} M${x} ${y - r} L${x} ${y + r} M${x - r * 0.7} ${y - r * 0.7} L${x + r * 0.7} ${y + r * 0.7} M${x + r * 0.7} ${y - r * 0.7} L${x - r * 0.7} ${y + r * 0.7}`} stroke={stroke} />;
    case 'dot':
      return <circle cx={x} cy={y} r={r / 2} fill={stroke} />;
    default:
      return <circle cx={x} cy={y} r={r} fill={fill} stroke={stroke} />;
  }
}

const seriesColor = (s: Series) => (s.fill && s.fill !== 'none' ? s.fill : s.line?.color ?? s.marker?.fill ?? '#4472c4');

// ---------- layout ----------

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface LegendEntry {
  label: string;
  color: string;
  kind: 'box' | 'line';
  series?: Series;
}

function legendEntries(model: ChartModel): LegendEntry[] {
  const plots = model.plots;
  // Pies (and single-series varyColors charts) list categories; everything else lists series.
  const byCategory = plots.length === 1 && plots[0]!.varyColors && (plots[0]!.type === 'pie' || plots[0]!.type === 'doughnut' || plots[0]!.series.length === 1);
  if (byCategory) {
    const s = plots[0]!.series[0];
    if (!s) return [];
    return s.categories.map((c, i) => ({ label: c, color: s.pointFills.get(i) ?? seriesColor(s), kind: 'box' }));
  }
  return plots.flatMap((p) =>
    p.series.map((s) => ({
      label: s.name,
      color: seriesColor(s),
      kind: p.type === 'line' || p.type === 'radar' || (p.type === 'scatter' && p.lines) ? ('line' as const) : ('box' as const),
      series: s,
    })),
  );
}

export interface ChartViewProps {
  chart: ChartModel;
  width: number;
  height: number;
  /** Accessible name. */
  label?: string;
  /** Search reads the title, axis titles and data labels (default true; C0C). */
  searchable?: boolean;
}

/** Draw a DrawingML chart as SVG. */
export function ChartView({ chart, width, height, label, searchable = true }: ChartViewProps) {
  const content = useMemo(() => renderChart(chart, width, height), [chart, width, height]);
  const { m } = useI18n();
  return (
    <svg className="dp-chart" data-search-skip={searchable ? undefined : ''} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? chart.title?.text ?? m.chart} style={{ display: 'block', overflow: 'hidden' }}>
      {content}
    </svg>
  );
}

type Ordered = ReactElement<{ order: number[] }>;
const ordered = (n: ReactNode): n is Ordered => isValidElement(n) && Array.isArray((n.props as { order?: unknown }).order);
const before = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) - (b[i] ?? -1);
  return 0;
};

/**
 * The chart's elements with the labels search reads moved to the end, in reading order (C0C), so
 * search sees title, axis titles, then data labels, as `chartText` lists them. Labels draw on top
 * of shapes anyway.
 */
function renderChart(model: ChartModel, width: number, height: number): ReactNode {
  const all = drawChart(model, width, height);
  const labels = all.filter(ordered).sort((a, b) => before(a.props.order, b.props.order));
  return [...all.filter((n) => !ordered(n)), ...labels];
}

function drawChart(model: ChartModel, width: number, height: number): ReactNode[] {
  const out: ReactNode[] = [];
  const pad = Math.max(6, Math.min(width, height) * 0.03);
  let area: Rect = { x: pad, y: pad, w: width - pad * 2, h: height - pad * 2 };

  if (model.background) out.push(<rect key="bg" x={0} y={0} width={width} height={height} fill={model.background} />);
  if (model.border) out.push(<rect key="border" x={0.5} y={0.5} width={width - 1} height={height - 1} fill="none" stroke={model.border.color} strokeWidth={model.border.width} />);

  // Title.
  if (model.title) {
    const lh = lineHeight(model.title);
    const lines = model.title.text.split('\n');
    lines.forEach((t, i) => out.push(<Label key={`title${i}`} x={width / 2} y={area.y + lh * (i + 0.5)} text={t} style={model.title!} order={[0, i]} />));
    area = { ...area, y: area.y + lh * lines.length + pad / 2, h: area.h - lh * lines.length - pad / 2 };
  }

  // Legend.
  const entries = model.legend ? legendEntries(model) : [];
  if (model.legend && entries.length) {
    const t = model.legend.text;
    const lh = lineHeight(t);
    const sw = t.size * PT * 1.6;
    const pos = model.legend.position;
    if (pos === 'r' || pos === 'l' || pos === 'tr') {
      const w = Math.min(area.w * 0.4, Math.max(...entries.map((e) => measure(e.label, t))) + sw + 8);
      const totalH = entries.length * lh;
      const x = pos === 'l' ? area.x : area.x + area.w - w;
      const y0 = pos === 'tr' ? area.y : area.y + Math.max(0, (area.h - totalH) / 2);
      entries.forEach((e, i) => out.push(<LegendItem key={`lg${i}`} e={e} x={x} y={y0 + lh * (i + 0.5)} sw={sw} t={t} />));
      if (!model.legend.overlay) area = pos === 'l' ? { ...area, x: area.x + w + pad, w: area.w - w - pad } : { ...area, w: area.w - w - pad };
    } else {
      // Top / bottom: wrap entries into rows.
      const widths = entries.map((e) => measure(e.label, t) + sw + 14);
      const rows: number[][] = [[]];
      let rowW = 0;
      widths.forEach((w, i) => {
        if (rowW + w > area.w && rows[rows.length - 1]!.length) {
          rows.push([]);
          rowW = 0;
        }
        rows[rows.length - 1]!.push(i);
        rowW += w;
      });
      const totalH = rows.length * lh;
      const y0 = pos === 't' ? area.y : area.y + area.h - totalH;
      rows.forEach((row, r) => {
        const rw = row.reduce((a, i) => a + widths[i]!, 0);
        let x = area.x + (area.w - rw) / 2;
        for (const i of row) {
          out.push(<LegendItem key={`lg${i}`} e={entries[i]!} x={x} y={y0 + lh * (r + 0.5)} sw={sw} t={t} />);
          x += widths[i]!;
        }
      });
      if (!model.legend.overlay) area = pos === 't' ? { ...area, y: area.y + totalH + pad / 2, h: area.h - totalH - pad / 2 } : { ...area, h: area.h - totalH - pad / 2 };
    }
  }

  // Manual plot-area layout from the file, when present.
  if (model.plotLayout) {
    const l = model.plotLayout;
    const manual = { x: l.x * width, y: l.y * height, w: l.w * width, h: l.h * height };
    if (manual.w > 20 && manual.h > 20) area = manual;
  }

  const pies = model.plots.filter((p) => p.type === 'pie' || p.type === 'doughnut');
  if (pies.length) out.push(...renderPie(pies[0]!, area, model.plots.indexOf(pies[0]!)));
  const radars = model.plots.filter((p) => p.type === 'radar');
  if (radars.length) out.push(...renderRadar(radars, model, area));
  const cartesian = model.plots.filter((p) => p.type !== 'pie' && p.type !== 'doughnut' && p.type !== 'radar');
  if (cartesian.length) out.push(...renderCartesian(cartesian, model, area, !!model.plotLayout?.inner));
  return out;
}

function LegendItem({ e, x, y, sw, t }: { e: LegendEntry; x: number; y: number; sw: number; t: ChartText }) {
  const s = t.size * PT * 0.7;
  return (
    <g>
      {e.kind === 'line' ? (
        <>
          <line x1={x} x2={x + sw} y1={y} y2={y} stroke={e.color} strokeWidth={Math.min(3, e.series?.line?.width ?? 2)} strokeDasharray={e.series?.line?.dash?.join(' ')} />
          {e.series?.marker && <Marker x={x + sw / 2} y={y} m={{ ...e.series.marker, size: Math.min(e.series.marker.size, 7) }} />}
        </>
      ) : (
        <rect x={x + (sw - s) / 2} y={y - s / 2} width={s} height={s} fill={e.color} />
      )}
      <Label x={x + sw + 4} y={y} text={e.label} style={t} anchor="start" />
    </g>
  );
}

// ---------- pie / doughnut ----------

function renderPie(plot: PlotGroup, area: Rect, plotIndex: number): ReactNode[] {
  const out: ReactNode[] = [];
  const s = plot.series[0];
  if (!s) return out;
  const { values, total } = pieValues(s);
  const labels = s.labels;
  const labelRoom = labels && (labels.position === 'outEnd' || labels.position === 'bestFit' || !labels.position) ? lineHeight(labels.text) * 1.6 : 0;
  const r = Math.max(4, Math.min(area.w, area.h) / 2 - labelRoom);
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  const inner = plot.type === 'doughnut' ? (r * plot.holeSize) / 100 : 0;
  let angle = ((plot.firstSliceAngle - 90) * Math.PI) / 180;

  values.forEach((v, i) => {
    const sweep = (v / total) * Math.PI * 2;
    if (sweep <= 0) return;
    const mid = angle + sweep / 2;
    const explode = ((s.explosion || 0) / 100) * r;
    const ox = Math.cos(mid) * explode;
    const oy = Math.sin(mid) * explode;
    const pt = (rad: number, a: number) => `${cx + ox + Math.cos(a) * rad} ${cy + oy + Math.sin(a) * rad}`;
    const large = sweep > Math.PI ? 1 : 0;
    const fill = s.pointFills.get(i) ?? seriesColor(s);
    const d =
      sweep >= Math.PI * 2 - 1e-6
        ? inner
          ? `M${pt(r, 0)} A${r} ${r} 0 1 1 ${pt(r, Math.PI)} A${r} ${r} 0 1 1 ${pt(r, 0)} M${pt(inner, 0)} A${inner} ${inner} 0 1 0 ${pt(inner, Math.PI)} A${inner} ${inner} 0 1 0 ${pt(inner, 0)} Z`
          : `M${pt(r, 0)} A${r} ${r} 0 1 1 ${pt(r, Math.PI)} A${r} ${r} 0 1 1 ${pt(r, 0)} Z`
        : inner
          ? `M${pt(r, angle)} A${r} ${r} 0 ${large} 1 ${pt(r, angle + sweep)} L${pt(inner, angle + sweep)} A${inner} ${inner} 0 ${large} 0 ${pt(inner, angle)} Z`
          : `M${cx + ox} ${cy + oy} L${pt(r, angle)} A${r} ${r} 0 ${large} 1 ${pt(r, angle + sweep)} Z`;
    out.push(<path key={`slice${i}`} d={d} fill={fill} stroke="#ffffff" strokeWidth={1} fillRule="evenodd" />);

    if (labels) {
      const inside = labels.position === 'ctr' || labels.position === 'inEnd' || (labels.position === 'bestFit' && sweep > 0.5);
      const lr = inside ? (inner ? (r + inner) / 2 : r * 0.62) : r + lineHeight(labels.text) * 0.9;
      out.push(
        <Label
          key={`pl${i}`}
          x={cx + ox + Math.cos(mid) * lr}
          y={cy + oy + Math.sin(mid) * lr}
          text={pieLabelText(s, i, v, total)}
          style={inside && labels.text.color === '#595959' ? { ...labels.text, color: '#ffffff' } : labels.text}
          anchor={inside ? 'middle' : Math.cos(mid) >= 0 ? 'start' : 'end'}
          order={[3, plotIndex, 0, i]}
        />,
      );
    }
    angle += sweep;
  });
  return out;
}

// ---------- radar ----------

function renderRadar(plots: PlotGroup[], model: ChartModel, area: Rect): ReactNode[] {
  const out: ReactNode[] = [];
  const series = plots.flatMap((p) => p.series);
  const n = Math.max(...series.map((s) => s.values.length), 3);
  const cats = series[0]?.categories ?? [];
  const labelStyle = model.categoryAxis?.labels ?? model.text;
  const r = Math.min(area.w, area.h) / 2 - lineHeight(labelStyle) * 1.5;
  const cx = area.x + area.w / 2;
  const cy = area.y + area.h / 2;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const scale = makeScale(all, model.valueAxis, 0, r);
  const at = (i: number, v: number): [number, number] => {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    const d = scale.map(v);
    return [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
  };
  for (const t of ticks(scale)) {
    const poly = Array.from({ length: n }, (_, i) => at(i, t).join(' ')).join(' L');
    out.push(<path key={`rg${t}`} d={`M${poly} Z`} fill="none" stroke="#d9d9d9" strokeWidth={0.75} />);
  }
  for (let i = 0; i < n; i++) {
    const [x, y] = at(i, scale.max);
    out.push(<line key={`rs${i}`} x1={cx} y1={cy} x2={x} y2={y} stroke="#d9d9d9" strokeWidth={0.75} />);
    const [lx, ly] = at(i, scale.max + (scale.max - scale.min) * 0.12);
    out.push(<Label key={`rl${i}`} x={lx} y={ly} text={cats[i] ?? ''} style={labelStyle} />);
  }
  series.forEach((s, si) => {
    const pts = s.values.map((v, i) => at(i, v ?? 0));
    const color = seriesColor(s);
    out.push(<path key={`rp${si}`} d={`M${pts.map((p) => p.join(' ')).join(' L')} Z`} fill="none" stroke={color} strokeWidth={s.line?.width ?? 2} />);
    if (s.marker) pts.forEach(([x, y], i) => out.push(<Marker key={`rm${si}-${i}`} x={x} y={y} m={s.marker!} />));
  });
  return out;
}

// ---------- bar / line / area / scatter ----------

function renderCartesian(plots: PlotGroup[], model: ChartModel, area: Rect, innerLayout: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  const horizontal = plots.some((p) => p.type === 'bar' && p.barDirection === 'bar');
  const scatter = plots.every((p) => p.type === 'scatter');
  const catAxis = scatter ? model.xValueAxis : model.categoryAxis;
  const valAxis = model.valueAxis;
  const secAxis = model.secondaryValueAxis;
  const categories = plots.flatMap((p) => p.series)[0]?.categories ?? [];
  const nCats = Math.max(1, ...plots.flatMap((p) => p.series.map((s) => s.values.length)));

  // Collect values per axis (stacked groups contribute their sums).
  const valuesFor = (secondary: boolean) =>
    plots
      .filter((p) => p.secondary === secondary)
      .flatMap((p) => {
        if (p.grouping === 'stacked') {
          const pos = new Array(nCats).fill(0);
          const neg = new Array(nCats).fill(0);
          for (const s of p.series) s.values.forEach((v, i) => (v !== null && v >= 0 ? (pos[i] += v) : (neg[i] += v ?? 0)));
          return [...pos, ...neg];
        }
        return p.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
      });
  const percent = plots.some((p) => p.grouping === 'percentStacked');
  const valueFormat = valAxis?.numFmt ?? (percent ? '0%' : plots[0]?.series[0]?.numFmt);

  // Reserve room for axis labels.
  const valLabelStyle = valAxis?.labels ?? model.text;
  const catLabelStyle = catAxis?.labels ?? model.text;
  const prelim = makeScale(valuesFor(false), valAxis, 0, horizontal ? area.w : area.h, percent);
  const valLabelW = valAxis?.visible === false ? 0 : Math.max(...ticks(prelim).map((t) => measure(fmt(t, valueFormat), valLabelStyle))) + 6;
  const secLabelW = secAxis && secAxis.visible ? Math.max(...ticks(makeScale(valuesFor(true), secAxis, 0, area.h)).map((t) => measure(fmt(t, secAxis.numFmt), secAxis.labels))) + 6 : 0;
  const catLabelH = catAxis?.visible === false ? 0 : lineHeight(catLabelStyle) + 4;
  const catLabelW = horizontal && catAxis?.visible !== false ? Math.min(area.w * 0.35, Math.max(...categories.map((c) => measure(c, catLabelStyle))) + 6) : 0;
  const valTitleH = valAxis?.title?.text ? lineHeight(valAxis.title) : 0;
  const catTitleH = catAxis?.title?.text ? lineHeight(catAxis.title) : 0;

  const plot: Rect = innerLayout
    ? area
    : horizontal
      ? { x: area.x + catLabelW + catTitleH, y: area.y, w: area.w - catLabelW - catTitleH, h: area.h - lineHeight(valLabelStyle) - 4 - valTitleH }
      : { x: area.x + valLabelW + valTitleH, y: area.y, w: area.w - valLabelW - valTitleH - secLabelW, h: area.h - catLabelH - catTitleH };
  if (plot.w < 10 || plot.h < 10) return out;
  if (model.plotBackground) out.push(<rect key="pbg" x={plot.x} y={plot.y} width={plot.w} height={plot.h} fill={model.plotBackground} />);

  const vScale = horizontal ? makeScale(valuesFor(false), valAxis, plot.x, plot.x + plot.w, percent) : makeScale(valuesFor(false), valAxis, plot.y + plot.h, plot.y, percent);
  const sScale = secAxis ? makeScale(valuesFor(true), secAxis, plot.y + plot.h, plot.y) : undefined;

  // Category positions.
  const between = catAxis?.between ?? true;
  const catReversed = catAxis?.reversed ?? false;
  const band = (horizontal ? plot.h : plot.w) / (between ? nCats : Math.max(1, nCats - 1));
  const catPos = (i: number) => {
    const k = catReversed ? nCats - 1 - i : i;
    if (horizontal) return plot.y + plot.h - (between ? (k + 0.5) * band : k * band); // first category at the bottom, as in Excel
    return plot.x + (between ? (k + 0.5) * band : k * band);
  };

  // Scatter: numeric x axis.
  const xVals = scatter ? plots.flatMap((p) => p.series.flatMap((s) => (s.xValues ?? []).filter((v): v is number => v !== null))) : [];
  const xScale = scatter ? makeScale(xVals.length ? [Math.min(...xVals), Math.max(...xVals)] : [0, 1], model.xValueAxis, plot.x, plot.x + plot.w) : undefined;

  // Gridlines and value labels.
  if (valAxis?.gridlines) {
    for (const t of ticks(vScale)) {
      const p = vScale.map(t);
      out.push(
        horizontal ? (
          <line key={`g${t}`} x1={p} x2={p} y1={plot.y} y2={plot.y + plot.h} stroke={valAxis.gridlines.color} strokeWidth={valAxis.gridlines.width} />
        ) : (
          <line key={`g${t}`} x1={plot.x} x2={plot.x + plot.w} y1={p} y2={p} stroke={valAxis.gridlines.color} strokeWidth={valAxis.gridlines.width} />
        ),
      );
    }
  }
  if (scatter && model.xValueAxis?.gridlines && xScale) {
    for (const t of ticks(xScale)) out.push(<line key={`gx${t}`} x1={xScale.map(t)} x2={xScale.map(t)} y1={plot.y} y2={plot.y + plot.h} stroke={model.xValueAxis.gridlines.color} strokeWidth={model.xValueAxis.gridlines.width} />);
  }
  if (valAxis?.visible !== false) {
    for (const t of ticks(vScale)) {
      const p = vScale.map(t);
      out.push(
        horizontal ? (
          <Label key={`vl${t}`} x={p} y={plot.y + plot.h + 4} text={fmt(t, valueFormat)} style={valLabelStyle} baseline="hanging" />
        ) : (
          <Label key={`vl${t}`} x={plot.x - 4} y={p} text={fmt(t, valueFormat)} style={valLabelStyle} anchor="end" />
        ),
      );
    }
  }
  if (sScale && secAxis?.visible) {
    for (const t of ticks(sScale)) out.push(<Label key={`sl${t}`} x={plot.x + plot.w + 4} y={sScale.map(t)} text={fmt(t, secAxis.numFmt)} style={secAxis.labels} anchor="start" />);
  }
  if (valAxis?.title?.text) {
    out.push(
      horizontal ? (
        <Label key="vt" x={plot.x + plot.w / 2} y={area.y + area.h - valTitleH / 2} text={valAxis.title.text} style={valAxis.title} order={[2]} />
      ) : (
        <Label key="vt" x={area.x + valTitleH / 2} y={plot.y + plot.h / 2} text={valAxis.title.text} style={valAxis.title} rotate={-90} order={[2]} />
      ),
    );
  }
  if (catAxis?.title?.text) {
    out.push(
      horizontal ? (
        <Label key="ct" x={area.x + catTitleH / 2} y={plot.y + plot.h / 2} text={catAxis.title.text} style={catAxis.title} rotate={-90} order={[1]} />
      ) : (
        <Label key="ct" x={plot.x + plot.w / 2} y={area.y + area.h - catTitleH / 2} text={catAxis.title.text} style={catAxis.title} order={[1]} />
      ),
    );
  }

  // Category labels (skip some when they would overlap).
  if (catAxis?.visible !== false && !scatter) {
    const widest = Math.max(1, ...categories.map((c) => (horizontal ? lineHeight(catLabelStyle) : measure(c, catLabelStyle))));
    const every = Math.max(1, Math.ceil(widest / Math.max(1, band - 4)));
    categories.forEach((c, i) => {
      if (i % every) return;
      out.push(
        horizontal ? (
          <Label key={`cl${i}`} x={plot.x - 4} y={catPos(i)} text={c} style={catLabelStyle} anchor="end" />
        ) : (
          <Label key={`cl${i}`} x={catPos(i)} y={plot.y + plot.h + 4} text={c} style={catLabelStyle} baseline="hanging" />
        ),
      );
    });
  }
  if (scatter && xScale && model.xValueAxis?.visible !== false) {
    for (const t of ticks(xScale)) out.push(<Label key={`xl${t}`} x={xScale.map(t)} y={plot.y + plot.h + 4} text={fmt(t, model.xValueAxis?.numFmt)} style={catLabelStyle} baseline="hanging" />);
  }

  // Axis lines: the category axis sits where values are zero (autoZero).
  const zero = vScale.map(Math.min(Math.max(0, vScale.min), vScale.max));
  if (catAxis?.line && !scatter) {
    out.push(
      horizontal ? (
        <line key="cax" x1={zero} x2={zero} y1={plot.y} y2={plot.y + plot.h} stroke={catAxis.line.color} strokeWidth={catAxis.line.width} />
      ) : (
        <line key="cax" x1={plot.x} x2={plot.x + plot.w} y1={zero} y2={zero} stroke={catAxis.line.color} strokeWidth={catAxis.line.width} />
      ),
    );
  }
  if (scatter && model.xValueAxis?.line) out.push(<line key="xax" x1={plot.x} x2={plot.x + plot.w} y1={zero} y2={zero} stroke={model.xValueAxis.line.color} strokeWidth={model.xValueAxis.line.width} />);
  if (valAxis?.line && valAxis.visible !== false) {
    out.push(
      horizontal ? (
        <line key="vax" x1={plot.x} x2={plot.x + plot.w} y1={plot.y + plot.h} y2={plot.y + plot.h} stroke={valAxis.line.color} strokeWidth={valAxis.line.width} />
      ) : (
        <line key="vax" x1={plot.x} x2={plot.x} y1={plot.y} y2={plot.y + plot.h} stroke={valAxis.line.color} strokeWidth={valAxis.line.width} />
      ),
    );
  }

  const labelsOut: ReactNode[] = [];
  const pushLabel = (key: string, x: number, y: number, s: Series, v: number, i: number, anchor: 'start' | 'middle' | 'end' = 'middle') => {
    const l = s.labels;
    if (!l) return;
    // Reading order: plot in file order, series, point (C0C).
    const p = plots.find((g) => g.series.includes(s));
    const order = [3, p ? model.plots.indexOf(p) : 0, p ? p.series.indexOf(s) : 0, i];
    labelsOut.push(<Label key={key} x={x} y={y} text={dataLabelText(s, i, v)} style={l.text} anchor={anchor} order={order} />);
  };

  // Plots in file order: areas first so lines and bars draw on top.
  const ordered = [...plots].sort((a, b) => (a.type === 'area' ? -1 : 0) - (b.type === 'area' ? -1 : 0));
  for (const [pi, p] of ordered.entries()) {
    const scale = p.secondary && sScale ? sScale : vScale;
    const totals = p.grouping === 'percentStacked' ? Array.from({ length: nCats }, (_, i) => p.series.reduce((a, s) => a + Math.abs(s.values[i] ?? 0), 0) || 1) : undefined;
    const norm = (v: number, i: number) => (totals ? v / totals[i]! : v);

    if (p.type === 'bar') {
      const stacked = p.grouping !== 'clustered' && p.grouping !== 'standard';
      const n = stacked ? 1 : p.series.length;
      const gap = p.gapWidth / 100;
      const overlap = stacked ? 1 : p.overlap / 100;
      const barW = band / (n - (n - 1) * overlap + gap);
      const groupW = barW * (n - (n - 1) * overlap);
      const posAcc = new Array(nCats).fill(0);
      const negAcc = new Array(nCats).fill(0);
      p.series.forEach((s, si) => {
        s.values.forEach((raw, i) => {
          if (raw === null) return;
          const v = norm(raw, i);
          const start = stacked ? (v >= 0 ? posAcc[i] : negAcc[i]) : 0;
          const end = start + v;
          if (stacked) {
            if (v >= 0) posAcc[i] = end;
            else negAcc[i] = end;
          }
          const offset = -groupW / 2 + (stacked ? 0 : si * barW * (1 - overlap));
          const a = scale.map(start);
          const b = scale.map(end);
          const fill = s.pointFills.get(i) ?? (s.fill === 'none' ? 'none' : seriesColor(s));
          const stroke = s.line?.color;
          if (horizontal) {
            const y = catPos(i) + groupW / 2 - (stacked ? barW : (si + 1) * barW * (1 - overlap) + barW * overlap);
            out.push(<rect key={`b${pi}-${si}-${i}`} x={Math.min(a, b)} y={y} width={Math.abs(b - a)} height={barW} fill={fill} stroke={stroke} strokeWidth={s.line?.width} />);
            if (s.labels) pushLabel(`bl${pi}-${si}-${i}`, stacked || s.labels.position === 'ctr' ? (a + b) / 2 : b + (v >= 0 ? 4 : -4), y + barW / 2, s, raw, i, stacked || s.labels.position === 'ctr' ? 'middle' : v >= 0 ? 'start' : 'end');
          } else {
            const x = catPos(i) + offset;
            out.push(<rect key={`b${pi}-${si}-${i}`} x={x} y={Math.min(a, b)} width={barW} height={Math.abs(b - a)} fill={fill} stroke={stroke} strokeWidth={s.line?.width} />);
            if (s.labels) pushLabel(`bl${pi}-${si}-${i}`, x + barW / 2, stacked || s.labels.position === 'ctr' ? (a + b) / 2 : b - (v >= 0 ? 8 : -8), s, raw, i);
          }
        });
      });
    } else if (p.type === 'line' || p.type === 'area') {
      const stacked = p.grouping === 'stacked' || p.grouping === 'percentStacked';
      const acc = new Array(nCats).fill(0);
      const series = p.series.map((s) => {
        const base = [...acc];
        const top = s.values.map((v, i) => {
          if (v === null) return null;
          const val = norm(v, i) + (stacked ? acc[i] : 0);
          if (stacked) acc[i] = val;
          return val;
        });
        return { s, base, top };
      });
      // Areas draw back to front so the first series isn't hidden.
      const drawOrder = p.type === 'area' && !stacked ? [...series].reverse() : series;
      drawOrder.forEach(({ s, base, top }, k) => {
        const si = p.type === 'area' && !stacked ? series.length - 1 - k : k;
        const pts = top.map((v, i) => (v === null ? null : ([catPos(i), scale.map(v)] as [number, number])));
        if (p.type === 'area') {
          const valid = pts.map((pt, i) => [pt, i] as const).filter((x): x is [[number, number], number] => !!x[0]);
          if (valid.length) {
            const upper = valid.map(([pt]) => pt.join(' ')).join(' L');
            const lower = [...valid].reverse().map(([, i]) => `${catPos(i)} ${scale.map(stacked ? base[i] : Math.max(scale.min, Math.min(0, scale.max)))}`).join(' L');
            out.push(<path key={`a${pi}-${si}`} d={`M${upper} L${lower} Z`} fill={seriesColor(s)} stroke={s.line?.color} strokeWidth={s.line?.width} />);
          }
        } else {
          // Break the line at missing values.
          const runs: Array<Array<[number, number]>> = [[]];
          pts.forEach((pt) => (pt ? runs[runs.length - 1]!.push(pt) : runs[runs.length - 1]!.length && runs.push([])));
          runs.filter((r) => r.length).forEach((r, ri) => {
            if (!s.line) return;
            out.push(<path key={`l${pi}-${si}-${ri}`} d={s.smooth ? smoothPath(r) : `M${r.map((q) => q.join(' ')).join(' L')}`} fill="none" stroke={s.line.color} strokeWidth={s.line.width} strokeDasharray={s.line.dash?.map((d) => d * s.line!.width).join(' ')} strokeLinejoin="round" strokeLinecap="round" />);
          });
          if (s.marker) pts.forEach((pt, i) => pt && out.push(<Marker key={`m${pi}-${si}-${i}`} x={pt[0]} y={pt[1]} m={s.marker!} />));
        }
        if (s.labels) pts.forEach((pt, i) => pt && pushLabel(`ll${pi}-${si}-${i}`, pt[0], pt[1] - 10, s, s.values[i]!, i));
      });
    } else if (p.type === 'scatter' && xScale) {
      p.series.forEach((s, si) => {
        const pts = s.values
          .map((v, i) => (v === null || s.xValues?.[i] == null ? null : ([xScale.map(s.xValues[i]!), scale.map(v)] as [number, number])))
          .filter((x): x is [number, number] => !!x);
        if (p.lines && s.line && pts.length > 1) out.push(<path key={`sl${pi}-${si}`} d={s.smooth ? smoothPath(pts) : `M${pts.map((q) => q.join(' ')).join(' L')}`} fill="none" stroke={s.line.color} strokeWidth={s.line.width} />);
        if (s.marker) pts.forEach(([x, y], i) => out.push(<Marker key={`sm${pi}-${si}-${i}`} x={x} y={y} m={s.marker!} />));
      });
    }
  }
  return [...out, ...labelsOut];
}
