/**
 * Chart model shared by DOCX, XLSX and PPTX (DrawingML charts, ECMA-376 Part 1 §21.2).
 * Values come from the cached data stored in the chart part, so no spreadsheet engine is needed.
 * Colours are CSS strings; sizes are points (text) or px (lines).
 */

export type ChartType = 'bar' | 'line' | 'area' | 'pie' | 'doughnut' | 'scatter' | 'radar';

export interface ChartText {
  text: string;
  size: number;
  bold: boolean;
  color: string;
}

export interface ChartLine {
  color: string;
  width: number;
  dash?: number[];
}

export interface ChartMarker {
  symbol: 'circle' | 'square' | 'diamond' | 'triangle' | 'x' | 'plus' | 'star' | 'dash' | 'dot' | 'none';
  size: number;
  fill?: string;
  line?: string;
}

export interface DataLabels {
  showValue: boolean;
  showCategory: boolean;
  showSeries: boolean;
  showPercent: boolean;
  position?: 'outEnd' | 'inEnd' | 'ctr' | 'inBase' | 't' | 'b' | 'l' | 'r' | 'bestFit';
  numFmt?: string;
  text: ChartText;
}

export interface Series {
  name: string;
  categories: string[];
  values: Array<number | null>;
  /** Scatter charts: numeric x values. */
  xValues?: Array<number | null>;
  numFmt?: string;
  fill?: string;
  line?: ChartLine;
  marker?: ChartMarker;
  smooth: boolean;
  /** Per-point fill overrides (pie slices, highlighted bars). */
  pointFills: Map<number, string>;
  /** Pie slice explosion in percent of the radius. */
  explosion: number;
  labels?: DataLabels;
}

export interface PlotGroup {
  type: ChartType;
  /** Bars: vertical columns or horizontal bars. */
  barDirection: 'col' | 'bar';
  grouping: 'clustered' | 'stacked' | 'percentStacked' | 'standard';
  /** Each data point gets its own colour (pies, or bars with varyColors). */
  varyColors: boolean;
  /** Space between bar clusters, % of a bar width. */
  gapWidth: number;
  /** Bar overlap within a cluster, -100..100. */
  overlap: number;
  /** Doughnut hole, % of the radius. */
  holeSize: number;
  /** Pie start angle, degrees clockwise from 12 o'clock. */
  firstSliceAngle: number;
  /** Scatter: draw lines between points. */
  lines: boolean;
  series: Series[];
  /** Plotted against the secondary value axis. */
  secondary: boolean;
  labels?: DataLabels;
}

export interface Axis {
  kind: 'category' | 'value' | 'date';
  position: 'b' | 'l' | 'r' | 't';
  visible: boolean;
  reversed: boolean;
  min?: number;
  max?: number;
  majorUnit?: number;
  numFmt?: string;
  gridlines?: ChartLine;
  line?: ChartLine;
  labels: ChartText;
  title?: ChartText;
  /** Where the perpendicular axis crosses this one: 'autoZero' | 'min' | 'max'. */
  crosses: 'autoZero' | 'min' | 'max';
  /** Category axis: categories between tick marks (bars) or on them (lines/areas). */
  between: boolean;
}

export interface ManualLayout {
  /** Fractions of the chart area. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Whether the rectangle is the plot area's inner (axes excluded) box. */
  inner: boolean;
}

export interface ChartModel {
  title?: ChartText;
  plots: PlotGroup[];
  categoryAxis?: Axis;
  valueAxis?: Axis;
  secondaryValueAxis?: Axis;
  /** Scatter charts: horizontal value axis. */
  xValueAxis?: Axis;
  legend?: { position: 'r' | 'l' | 't' | 'b' | 'tr'; overlay: boolean; text: ChartText };
  background?: string;
  border?: ChartLine;
  plotBackground?: string;
  plotLayout?: ManualLayout;
  /** Base text style. */
  text: ChartText;
  /** Chart kinds present in the file that are drawn approximately or not at all. */
  unsupported: string[];
}
