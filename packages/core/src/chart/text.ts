import { formatValue } from '../xlsx/numfmt';
import type { ChartModel, PlotGroup, Series } from './types';

/**
 * A chart's searchable text (C0C), in a fixed reading order: the title's lines, the category axis
 * title, the value axis title, then each data label, plot by plot (file order), series by series,
 * point by point. The viewer draws these labels in the same order at the end of the chart's SVG,
 * so search reads the same text, and extractText adds these lines where the chart sits.
 *
 * Axis numbers, category labels and the legend are left out: they repeat the data and have no
 * reading order of their own.
 */

const fmt = (v: number, code: string | undefined) => formatValue(v, code ?? 'General').text.trim();

/** The text of a bar, line or area point's data label (`series, category, value`). */
export function dataLabelText(s: Series, i: number, v: number): string {
  const l = s.labels;
  if (!l) return '';
  const parts: string[] = [];
  if (l.showSeries) parts.push(s.name);
  if (l.showCategory) parts.push(s.categories[i] ?? '');
  if (l.showValue) parts.push(fmt(v, l.numFmt ?? s.numFmt));
  return parts.join(', ');
}

/** The values of a pie's slices as drawn (negative and missing values are empty slices), and their total. */
export function pieValues(s: Series): { values: number[]; total: number } {
  const values = s.values.map((v) => Math.max(0, v ?? 0));
  return { values, total: values.reduce((a, b) => a + b, 0) || 1 };
}

/** The text of a pie slice's data label (`category, value, percent`). */
export function pieLabelText(s: Series, i: number, v: number, total: number): string {
  const l = s.labels;
  if (!l) return '';
  const parts: string[] = [];
  if (l.showCategory) parts.push(s.categories[i] ?? '');
  if (l.showValue) parts.push(fmt(v, l.numFmt ?? s.numFmt));
  if (l.showPercent) parts.push(`${Math.round((v / total) * 100)}%`);
  return parts.join(', ');
}

const isPie = (p: PlotGroup) => p.type === 'pie' || p.type === 'doughnut';
const isCartesian = (p: PlotGroup) => !isPie(p) && p.type !== 'radar';

/** Each searchable label of a chart, in reading order. Empty labels are left out. */
export function chartText(model: ChartModel): string[] {
  const out: string[] = [];
  const add = (s: string | undefined) => {
    if (s) out.push(s);
  };
  if (model.title) for (const line of model.title.text.split('\n')) add(line);
  const cartesian = model.plots.filter(isCartesian);
  if (cartesian.length) {
    const scatter = cartesian.every((p) => p.type === 'scatter');
    add((scatter ? model.xValueAxis : model.categoryAxis)?.title?.text);
    add(model.valueAxis?.title?.text);
  }
  // The viewer draws the first pie only, and labels on bars, lines and areas.
  const pie = model.plots.find(isPie);
  for (const p of model.plots) {
    if (p === pie) {
      const s = p.series[0];
      if (!s?.labels) continue;
      const { values, total } = pieValues(s);
      values.forEach((v, i) => v > 0 && add(pieLabelText(s, i, v, total)));
    } else if (p.type === 'bar' || p.type === 'line' || p.type === 'area') {
      for (const s of p.series) if (s.labels) s.values.forEach((v, i) => v !== null && add(dataLabelText(s, i, v)));
    }
  }
  return out;
}
