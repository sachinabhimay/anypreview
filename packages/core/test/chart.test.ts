import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chartText, parseChartXml, parsePptx, parseXlsx, parseXml, type ChartElement, type ChartModel } from '../src';
import { slideText } from '../src/extract/slides';
// @ts-expect-error -- plain JS modules without types
import { chartXml } from '../../../apps/demo/scripts/chart-sample.mjs';
// @ts-expect-error -- plain JS modules without types
import { buildSamplePptx } from '../../../apps/demo/scripts/pptx-sample.mjs';
// @ts-expect-error -- plain JS modules without types
import { buildSampleXlsx } from '../../../apps/demo/scripts/xlsx-sample.mjs';

const theme = {
  scheme: { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47' },
  clrMap: { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' },
};
const parse = (xml: string): ChartModel => parseChartXml(parseXml(xml), theme);

describe('parseChartXml', () => {
  const combo = parse(
    chartXml({
      title: 'Combo',
      categories: ['Q1', 'Q2', 'Q3'],
      plots: [
        { type: 'bar', series: [{ name: 'Sales', values: [10, 20, 15], fmt: '0.0', labels: '0' }, { name: 'Costs', values: [8, null, 9] }] },
        { type: 'line', secondary: true, series: [{ name: 'Margin', values: [0.2, 0.35, 0.4], color: 'ED7D31', fmt: '0%' }] },
      ],
    }),
  );

  it('reads plots, series, categories and cached values', () => {
    expect(combo.title?.text).toBe('Combo');
    expect(combo.plots.map((p) => [p.type, p.barDirection, p.grouping, p.secondary])).toEqual([
      ['bar', 'col', 'clustered', false],
      ['line', 'col', 'standard', true],
    ]);
    const [sales, costs] = combo.plots[0]!.series;
    expect(sales).toMatchObject({ name: 'Sales', categories: ['Q1', 'Q2', 'Q3'], values: [10, 20, 15], numFmt: '0.0' });
    expect(costs!.values).toEqual([8, null, 9]); // missing point stays a gap
    expect(combo.plots[0]!.gapWidth).toBe(80);
  });

  it('assigns automatic theme colours and explicit ones', () => {
    expect(combo.plots[0]!.series[0]!.fill).toBe('#4472c4'); // accent1
    expect(combo.plots[0]!.series[1]!.fill).toBe('#ed7d31'); // accent2
    expect(combo.plots[1]!.series[0]!.line).toMatchObject({ color: '#ed7d31', width: 3 });
    expect(combo.plots[1]!.series[0]!.marker).toMatchObject({ symbol: 'circle', size: 6 });
  });

  it('reads axes, including a secondary value axis, and gridlines', () => {
    expect(combo.categoryAxis).toMatchObject({ kind: 'category', position: 'b', between: true });
    expect(combo.valueAxis).toMatchObject({ kind: 'value', position: 'l', numFmt: '0.0' });
    expect(combo.valueAxis!.gridlines).toBeDefined();
    expect(combo.valueAxis!.line).toBeUndefined(); // <a:ln><a:noFill/>
    expect(combo.secondaryValueAxis).toMatchObject({ position: 'r', numFmt: '0%' });
  });

  it('reads data labels, legend and base text', () => {
    expect(combo.plots[0]!.series[0]!.labels).toMatchObject({ showValue: true, numFmt: '0', text: { size: 9, bold: true } });
    expect(combo.legend).toMatchObject({ position: 'b', overlay: false });
    expect(combo.text).toMatchObject({ size: 10, color: '#595959' });
  });

  it('colours pie slices individually', () => {
    const pie = parse(chartXml({ categories: ['A', 'B', 'C'], plots: [{ type: 'doughnut', series: [{ name: 'Mix', values: [1, 2, 3] }] }] }));
    const s = pie.plots[0]!.series[0]!;
    expect(pie.plots[0]).toMatchObject({ type: 'doughnut', holeSize: 55, varyColors: true });
    expect([...s.pointFills.values()]).toEqual(['#4472c4', '#ed7d31', '#a5a5a5']);
    // No explicit title and one series: Office uses the series name... unless the title is deleted.
    expect(pie.title).toBeUndefined();
  });

  it('cycles colours past six series with darker variants', () => {
    const many = parse(chartXml({ categories: ['x'], plots: [{ type: 'bar', series: Array.from({ length: 7 }, (_, i) => ({ name: `S${i}`, values: [i] })) }] }));
    const fills = many.plots[0]!.series.map((s) => s.fill);
    expect(fills[6]).not.toBe(fills[0]);
    expect(fills[6]).toBe('#264478'); // accent1 at 60% luminance: Excel's own 7th series colour
  });

  it('flags 3D and other approximated chart kinds', () => {
    const xml = chartXml({ categories: ['a'], plots: [{ type: 'bar', series: [{ name: 's', values: [1] }] }] }).replace(/barChart>/g, 'bar3DChart>');
    expect(parse(xml).unsupported).toContain('3D charts (drawn flat)');
  });
});

describe('charts in documents', () => {
  it('PPTX: chart graphic frames become chart elements', () => {
    const pres = parsePptx(buildSamplePptx() as Uint8Array);
    const chart = pres.slides[4]!.elements.find((e): e is ChartElement => e.type === 'chart');
    expect(chart?.chart.title?.text).toBe('Documents opened vs. median open time');
    expect(chart?.chart.plots).toHaveLength(2);
    expect(pres.unsupported).not.toContain('charts');
  });

  it('XLSX: anchored charts and chart sheets', () => {
    const wb = parseXlsx(buildSampleXlsx() as Uint8Array);
    const summary = wb.sheets.find((s) => s.name === 'Summary')!;
    expect(summary.drawings).toHaveLength(1);
    expect(summary.drawings[0]).toMatchObject({ kind: 'chart', from: { col: 0, row: 17 }, to: { col: 5, row: 34 } });
    expect(summary.drawings[0]!.chart!.plots[0]!.series[0]!.values).toEqual([48200, 51900, 39800, 56300, 61250.75, 58900]);
    const mix = wb.sheets.find((s) => s.name === 'Cost mix')!;
    expect(mix.isChartSheet).toBe(true);
    expect(mix.drawings[0]).toMatchObject({ kind: 'chart', pos: { x: 0, y: 0 } });
    expect(summary.unsupported).not.toContain('images and charts');
  });
});

const corpus = (f: string) => join(import.meta.dirname, '../../../corpus/files', f);
describe.skipIf(!existsSync(corpus('poi/bar-chart.pptx')))('charts from real Office files', () => {
  it('reads a PowerPoint horizontal bar chart', () => {
    const pres = parsePptx(new Uint8Array(readFileSync(corpus('poi/bar-chart.pptx'))));
    const chart = pres.slides.flatMap((s) => s.elements).find((e): e is ChartElement => e.type === 'chart')!.chart;
    expect(chart.plots[0]).toMatchObject({ type: 'bar', barDirection: 'bar', gapWidth: 100 });
    expect(chart.plots[0]!.series[0]).toMatchObject({ name: 'Sales', categories: ['1st Qtr', '2nd Qtr', '3rd Qtr', '4th Qtr'], values: [8.200000000000001, 3.2, 1.4, 1.2] });
    expect(chart.title?.text).toBe('Sales'); // automatic title from the single series
    expect(chart.text.size).toBe(18);
  });

  it('reads Excel area, line, pie and scatter charts', () => {
    const three = parseXlsx(new Uint8Array(readFileSync(corpus('poi/WithThreeCharts.xlsx'))));
    const types = three.sheets.flatMap((s) => s.drawings.flatMap((d) => d.chart?.plots.map((p) => p.type) ?? []));
    expect(types.sort()).toEqual(['area', 'line', 'pie']);
    const scatter = parseXlsx(new Uint8Array(readFileSync(corpus('poi/SimpleScatterChart.xlsx'))));
    const sc = scatter.sheets.flatMap((s) => s.drawings).find((d) => d.chart)!.chart!;
    expect(sc.plots[0]!.type).toBe('scatter');
    expect(sc.plots[0]!.series[0]!.xValues!.length).toBeGreaterThan(1);
    expect(sc.xValueAxis).toBeDefined();
  });
});

describe('chartText (C0C)', () => {
  it('reads the title, then data labels plot by plot, series by series, point by point', () => {
    const model = parse(
      chartXml({
        title: 'Combo',
        categories: ['Q1', 'Q2', 'Q3'],
        plots: [
          { type: 'bar', series: [{ name: 'Sales', values: [10, 20, 15], labels: '0.0' }, { name: 'Costs', values: [8, null, 9], labels: '0' }] },
          { type: 'line', secondary: true, series: [{ name: 'Margin', values: [0.2, 0.35, 0.4], fmt: '0%' }] },
        ],
      }),
    );
    // Missing points have no label; series without labels add nothing.
    expect(chartText(model)).toEqual(['Combo', '10.0', '20.0', '15.0', '8', '9']);
  });

  it('labels the first pie by slice, leaving out empty slices', () => {
    const model = parse(chartXml({ title: 'Share', categories: ['A', 'B', 'C'], plots: [{ type: 'pie', series: [{ name: 'S', values: [3, 0, 1], labels: '0' }] }] }));
    expect(chartText(model)).toEqual(['Share', '3', '1']);
  });

  it('adds axis titles between the title and the labels, category first', () => {
    const model = parse(chartXml({ categories: ['Q1'], plots: [{ type: 'bar', series: [{ name: 'S', values: [5], labels: '0' }] }] }));
    model.categoryAxis!.title = { ...model.text, text: 'Quarter' };
    model.valueAxis!.title = { ...model.text, text: 'Revenue' };
    expect(chartText(model)).toEqual(['Quarter', 'Revenue', '5']);
  });
});

describe('extractText with charts (C0C)', () => {
  it('a slide with a chart has its title and data labels as lines', () => {
    const pres = parsePptx(buildSamplePptx());
    const withChart = pres.slides.findIndex((s) => s.elements.some((e) => e.type === 'chart'));
    expect(withChart).toBeGreaterThanOrEqual(0);
    const chart = pres.slides[withChart]!.elements.find((e): e is ChartElement => e.type === 'chart')!.chart;
    const text = slideText(pres.slides[withChart]!);
    expect(text.split('\n')).toEqual(expect.arrayContaining(chartText(chart)));
    expect(text).toContain(chartText(chart).join('\n'));
  });
});
