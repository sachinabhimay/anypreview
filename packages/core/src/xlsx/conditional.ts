/**
 * Conditional formatting: reads the rules of a worksheet (including the Excel 2010 `x14` extension
 * that carries data-bar details and some rules) and evaluates them against the cached cell values.
 */
import { attr, boolAttr, element, elements, numAttr, textContent, type XmlElement } from '../xml/parse';
import { resolveColor, type ColorContext } from './colors';
import { compareValues, evaluateFormula, FormulaUnsupported, formulaToBool, isErrorValue, type Scalar } from './formula';
import { formatValue } from './numfmt';
import { cellAt, textAt } from './cells';
import type { Cell, CfResult, CfRule, Cfvo, ConditionalFormat, DiffStyle, MergeRange, Sheet } from './types';

const CFVO_TYPES = new Set(['min', 'max', 'num', 'percent', 'percentile', 'formula', 'autoMin', 'autoMax']);

function readCfvo(el: XmlElement): Cfvo {
  const type = (attr(el, 'type') ?? 'num') as Cfvo['type'];
  // x14 writes the value as a child <xm:f>.
  const value = attr(el, 'val') ?? (element(el, 'f') ? textContent(element(el, 'f')) : undefined);
  return { type: CFVO_TYPES.has(type) ? type : 'num', value, gte: boolAttr(el, 'gte', true) };
}

function readRule(el: XmlElement, ctx: ColorContext): CfRule {
  const rule: CfRule = {
    type: attr(el, 'type') ?? 'expression',
    priority: numAttr(el, 'priority') ?? 1e9,
    stopIfTrue: boolAttr(el, 'stopIfTrue'),
    dxf: numAttr(el, 'dxfId'),
    operator: attr(el, 'operator'),
    formulas: [...elements(el, 'formula'), ...elements(el, 'f')].map((f) => textContent(f)),
    text: attr(el, 'text'),
    rank: numAttr(el, 'rank'),
    percent: boolAttr(el, 'percent'),
    bottom: boolAttr(el, 'bottom'),
    aboveAverage: boolAttr(el, 'aboveAverage', true),
    equalAverage: boolAttr(el, 'equalAverage'),
    stdDev: numAttr(el, 'stdDev'),
    timePeriod: attr(el, 'timePeriod'),
  };
  const scale = element(el, 'colorScale');
  if (scale) {
    rule.colorScale = {
      cfvo: elements(scale, 'cfvo').map(readCfvo),
      colors: elements(scale, 'color').map((c) => resolveColor(c, ctx) ?? '#ffffff'),
    };
  }
  const bar = element(el, 'dataBar');
  if (bar) {
    rule.dataBar = {
      cfvo: elements(bar, 'cfvo').map(readCfvo),
      color: resolveColor(element(bar, 'color'), ctx) ?? '#638ec6',
      gradient: true,
      showValue: boolAttr(bar, 'showValue', true),
      minLength: numAttr(bar, 'minLength') ?? 10,
      maxLength: numAttr(bar, 'maxLength') ?? 90,
    };
  }
  const icons = element(el, 'iconSet');
  if (icons) {
    rule.iconSet = {
      set: attr(icons, 'iconSet') ?? '3TrafficLights1',
      cfvo: elements(icons, 'cfvo').map(readCfvo),
      reverse: boolAttr(icons, 'reverse'),
      showValue: boolAttr(icons, 'showValue', true),
    };
  }
  return rule;
}

/** The `x14:id` that links a 2007 rule to its 2010 extension. */
function extId(el: XmlElement): string | undefined {
  for (const ext of elements(element(el, 'extLst'), 'ext')) {
    const id = element(ext, 'id');
    if (id) return textContent(id).trim();
  }
  return undefined;
}

export function readConditionalFormats(
  doc: XmlElement,
  ctx: ColorContext,
  parseRange: (ref: string) => MergeRange | undefined,
): ConditionalFormat[] {
  const ranges = (sqref: string) => sqref.split(/\s+/).map(parseRange).filter((r): r is MergeRange => !!r);
  const out: ConditionalFormat[] = [];
  const byId = new Map<string, CfRule>();

  for (const cf of elements(doc, 'conditionalFormatting')) {
    const rules = elements(cf, 'cfRule').map((el) => {
      const rule = readRule(el, ctx);
      const id = extId(el);
      if (id) byId.set(id, rule);
      return rule;
    });
    out.push({ ranges: ranges(attr(cf, 'sqref') ?? ''), rules });
  }

  // Excel 2010 extension: data-bar details for rules above, and rules only it can express.
  for (const ext of elements(element(doc, 'extLst'), 'ext')) {
    for (const cf of elements(element(ext, 'conditionalFormattings'), 'conditionalFormatting')) {
      const rules: CfRule[] = [];
      for (const el of elements(cf, 'cfRule')) {
        const id = attr(el, 'id');
        const base = id ? byId.get(id) : undefined;
        const bar = element(el, 'dataBar');
        if (base?.dataBar && bar) {
          base.dataBar.gradient = boolAttr(bar, 'gradient', true);
          if (boolAttr(bar, 'border')) base.dataBar.borderColor = resolveColor(element(bar, 'borderColor'), ctx);
          base.dataBar.negativeColor = resolveColor(element(bar, 'negativeFillColor'), ctx) ?? '#ff0000';
          base.dataBar.minLength = numAttr(bar, 'minLength') ?? 0;
          base.dataBar.maxLength = numAttr(bar, 'maxLength') ?? 100;
          const cfvos = elements(bar, 'cfvo').map(readCfvo);
          if (cfvos.length === 2) base.dataBar.cfvo = cfvos;
          continue;
        }
        if (base) continue;
        const rule = readRule(el, ctx);
        // x14 rules keep their formatting inline rather than by dxfId.
        rules.push(rule);
      }
      const sqref = element(cf, 'sqref');
      if (rules.length && sqref) out.push({ ranges: ranges(textContent(sqref)), rules });
    }
  }
  return out;
}

// ---------- evaluation ----------

function cellScalar(cell: Cell | undefined): Scalar {
  if (!cell) return null;
  switch (cell.type) {
    case 'number':
    case 'date':
      return cell.value as number;
    case 'boolean':
      return cell.value as boolean;
    case 'error':
      return { error: String(cell.value) };
    default:
      return cell.value === '' ? null : String(cell.value);
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const k = (sorted.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (k - lo);
}

function mixColor(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Number of icons in a set ("3Arrows" → 3). */
export function iconCount(set: string): number {
  return Number(/^\d/.exec(set)?.[0] ?? 3);
}

function mergeStyle(into: DiffStyle | undefined, from: DiffStyle): DiffStyle {
  // `into` came from a higher-priority rule, so its properties win.
  if (!into) return { ...from };
  return {
    font: from.font || into.font ? { ...from.font, ...into.font } : undefined,
    fill: into.fill ?? from.fill,
    border: from.border || into.border ? { ...from.border, ...stripUndefined(into.border) } : undefined,
    numFmt: into.numFmt ?? from.numFmt,
  };
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  if (!o) return {};
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Start of the week (Sunday) containing serial `d`. Serial 1 (1900-01-01) is a Sunday. */
const weekStart = (d: number) => d - ((Math.floor(d) - 1) % 7);

function inTimePeriod(serial: number, period: string, today: number): boolean {
  const d = Math.floor(serial);
  const monthOf = (s: number) => {
    const dt = new Date(Math.round((s - 25569) * 86400000));
    return dt.getUTCFullYear() * 12 + dt.getUTCMonth();
  };
  switch (period) {
    case 'today':
      return d === today;
    case 'yesterday':
      return d === today - 1;
    case 'tomorrow':
      return d === today + 1;
    case 'last7Days':
      return d > today - 7 && d <= today;
    case 'thisWeek':
      return weekStart(d) === weekStart(today);
    case 'lastWeek':
      return weekStart(d) === weekStart(today) - 7;
    case 'nextWeek':
      return weekStart(d) === weekStart(today) + 7;
    case 'thisMonth':
      return monthOf(d) === monthOf(today);
    case 'lastMonth':
      return monthOf(d) === monthOf(today) - 1;
    case 'nextMonth':
      return monthOf(d) === monthOf(today) + 1;
    default:
      return false;
  }
}

/** Today's date as an Excel serial (1900 system), in local time. */
export function todaySerial(now = new Date()): number {
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000) + 25569);
}

export interface EvaluateOptions {
  dxfs: DiffStyle[];
  date1904?: boolean;
  today?: number;
}

/**
 * Apply a sheet's conditional formats. Returns per-cell results and the names of rule features that
 * couldn't be evaluated (so the viewer can say so).
 */
export function evaluateConditionalFormats(sheet: Sheet, opts: EvaluateOptions): { results: Sheet['conditional']; unsupported: string[] } {
  const results: Sheet['conditional'] = new Map();
  const unsupported = new Set<string>();
  const today = opts.today ?? todaySerial();
  const valueAt = (r: number, c: number) => cellScalar(cellAt(sheet.cells, r, c));
  const stopped = new Set<string>();

  const entries = sheet.conditionalFormats.flatMap((cf) => cf.rules.map((rule) => ({ cf, rule })));
  entries.sort((a, b) => a.rule.priority - b.rule.priority);

  const resultFor = (r: number, c: number): CfResult => {
    let row = results.get(r);
    if (!row) results.set(r, (row = new Map()));
    let res = row.get(c);
    if (!res) row.set(c, (res = {}));
    return res;
  };

  for (const { cf, rule } of entries) {
    // Cells covered by this format, clamped to the used range (ranges like A:A cover a million rows).
    const cells: Array<[number, number]> = [];
    for (const rg of cf.ranges) {
      const r2 = Math.min(rg.r2, sheet.rowCount - 1);
      const c2 = Math.min(rg.c2, sheet.colCount - 1);
      for (let r = rg.r1; r <= r2; r++) for (let c = rg.c1; c <= c2; c++) cells.push([r, c]);
    }
    if (!cells.length) continue;
    const base = cf.ranges[0]!;
    const fctx = (r: number, c: number) => ({ value: valueAt, row: r, col: c, baseRow: base.r1, baseCol: base.c1, today });
    const evalAt = (formula: string | undefined, r: number, c: number): Scalar => (formula === undefined ? null : evaluateFormula(formula, fctx(r, c)));

    const values = cells.map(([r, c]) => valueAt(r, c));
    const nums = values.filter((v): v is number => typeof v === 'number');
    const sorted = [...nums].sort((a, b) => a - b);
    const min = sorted[0] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;

    const threshold = (v: Cfvo): number => {
      switch (v.type) {
        case 'min':
          return min;
        case 'max':
          return max;
        case 'autoMin':
          return Math.min(0, min);
        case 'autoMax':
          return Math.max(0, max);
        case 'percent':
          return min + ((max - min) * Number(v.value ?? 0)) / 100;
        case 'percentile':
          return percentile(sorted, Number(v.value ?? 0) / 100);
        default: {
          const n = Number(v.value);
          if (v.value !== undefined && Number.isFinite(n)) return n;
          const f = evalAt(v.value, base.r1, base.c1);
          return typeof f === 'number' ? f : 0;
        }
      }
    };

    try {
      // ----- visual rules -----
      if (rule.colorScale && rule.colorScale.cfvo.length >= 2) {
        const pts = rule.colorScale.cfvo.map(threshold);
        const colors = rule.colorScale.colors;
        cells.forEach(([r, c], i) => {
          const v = values[i];
          if (typeof v !== 'number' || stopped.has(`${r},${c}`)) return;
          const res = resultFor(r, c);
          if (res.scaleColor) return;
          let color = colors[colors.length - 1]!;
          if (v <= pts[0]!) color = colors[0]!;
          else {
            for (let k = 1; k < pts.length; k++) {
              if (v <= pts[k]!) {
                const span = pts[k]! - pts[k - 1]!;
                color = mixColor(colors[k - 1]!, colors[k]!, span ? (v - pts[k - 1]!) / span : 1);
                break;
              }
            }
          }
          res.scaleColor = color;
        });
        continue;
      }
      if (rule.dataBar && rule.dataBar.cfvo.length === 2) {
        const bar = rule.dataBar;
        const lo = threshold(bar.cfvo[0]!);
        const hi = threshold(bar.cfvo[1]!);
        const minLen = bar.minLength / 100;
        const maxLen = bar.maxLength / 100;
        cells.forEach(([r, c], i) => {
          const v = values[i];
          if (typeof v !== 'number' || stopped.has(`${r},${c}`)) return;
          const res = resultFor(r, c);
          if (res.dataBar) return;
          let start = 0;
          let end: number;
          if (lo < 0 && hi > 0) {
            // Mixed signs: bars grow both ways from an axis.
            const axis = -lo / (hi - lo);
            if (v >= 0) {
              start = axis;
              end = axis + (Math.min(v, hi) / hi) * (1 - axis);
            } else {
              end = axis;
              start = axis - (Math.max(v, lo) / lo) * axis;
            }
          } else {
            const t = hi === lo ? 1 : Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
            end = minLen + t * (maxLen - minLen);
          }
          const negative = v < 0;
          res.dataBar = {
            start,
            end,
            color: negative ? (bar.negativeColor ?? '#ff0000') : bar.color,
            gradient: bar.gradient,
            borderColor: bar.borderColor,
            negative,
          };
          if (!bar.showValue) res.showValue = false;
        });
        continue;
      }
      if (rule.iconSet) {
        const set = rule.iconSet;
        const n = iconCount(set.set);
        const pts = set.cfvo.map((v) => (v.type === 'num' || v.type === 'formula' ? threshold(v) : threshold({ ...v, type: v.type === 'percentile' ? 'percentile' : 'percent' })));
        cells.forEach(([r, c], i) => {
          const v = values[i];
          if (typeof v !== 'number' || stopped.has(`${r},${c}`)) return;
          const res = resultFor(r, c);
          if (res.icon) return;
          let index = 0;
          for (let k = 1; k < Math.min(n, pts.length); k++) {
            if (set.cfvo[k]!.gte ? v >= pts[k]! : v > pts[k]!) index = k;
          }
          res.icon = { set: set.set, index: set.reverse ? n - 1 - index : index };
          if (!set.showValue) res.showValue = false;
        });
        continue;
      }

      // ----- style rules -----
      const style = rule.dxf !== undefined ? opts.dxfs[rule.dxf] : undefined;
      let test: (v: Scalar, r: number, c: number) => boolean;
      const textOf = (v: Scalar, r: number, c: number) => {
        if (v === null) return '';
        if (typeof v === 'string') return v;
        return textAt(sheet.cells, r, c) ?? String(v);
      };
      switch (rule.type) {
        case 'cellIs': {
          const op = rule.operator ?? 'equal';
          test = (v, r, c) => {
            if (isErrorValue(v)) return false;
            const a = evalAt(rule.formulas[0], r, c);
            const cmp = compareValues(v, a);
            switch (op) {
              case 'between':
              case 'notBetween': {
                const b = evalAt(rule.formulas[1], r, c);
                const [x, y] = compareValues(a, b) <= 0 ? [a, b] : [b, a];
                const inside = compareValues(v, x) >= 0 && compareValues(v, y) <= 0;
                return op === 'between' ? inside : !inside;
              }
              case 'notEqual':
                return cmp !== 0;
              case 'greaterThan':
                return cmp > 0;
              case 'lessThan':
                return cmp < 0;
              case 'greaterThanOrEqual':
                return cmp >= 0;
              case 'lessThanOrEqual':
                return cmp <= 0;
              default:
                return cmp === 0;
            }
          };
          break;
        }
        case 'expression':
          test = (_v, r, c) => formulaToBool(evalAt(rule.formulas[0], r, c)) === true;
          break;
        case 'containsText':
        case 'notContainsText':
        case 'beginsWith':
        case 'endsWith': {
          const needle = (rule.text ?? '').toLowerCase();
          test = (v, r, c) => {
            const t = textOf(v, r, c).toLowerCase();
            if (rule.type === 'beginsWith') return t.startsWith(needle);
            if (rule.type === 'endsWith') return t.endsWith(needle);
            const has = t.includes(needle);
            return rule.type === 'containsText' ? has : !has;
          };
          break;
        }
        case 'containsBlanks':
          test = (v) => v === null || (typeof v === 'string' && !v.trim());
          break;
        case 'notContainsBlanks':
          test = (v) => !(v === null || (typeof v === 'string' && !v.trim()));
          break;
        case 'containsErrors':
          test = (v) => isErrorValue(v);
          break;
        case 'notContainsErrors':
          test = (v) => !isErrorValue(v);
          break;
        case 'duplicateValues':
        case 'uniqueValues': {
          const key = (v: Scalar) => (typeof v === 'string' ? `s${v.toLowerCase()}` : `${typeof v}${String(v)}`);
          const counts = new Map<string, number>();
          for (const v of values) if (v !== null) counts.set(key(v), (counts.get(key(v)) ?? 0) + 1);
          test = (v) => v !== null && (rule.type === 'duplicateValues' ? counts.get(key(v))! > 1 : counts.get(key(v)) === 1);
          break;
        }
        case 'top10': {
          const rank = rule.rank ?? 10;
          const k = Math.max(1, rule.percent ? Math.floor((nums.length * rank) / 100) : rank);
          const desc = [...sorted].reverse();
          const cut = rule.bottom ? sorted[Math.min(k, sorted.length) - 1] : desc[Math.min(k, desc.length) - 1];
          test = (v) => typeof v === 'number' && cut !== undefined && (rule.bottom ? v <= cut : v >= cut);
          break;
        }
        case 'aboveAverage': {
          const avg = nums.reduce((a, b) => a + b, 0) / (nums.length || 1);
          const sd = nums.length > 1 ? Math.sqrt(nums.reduce((a, b) => a + (b - avg) ** 2, 0) / (nums.length - 1)) : 0;
          const shift = (rule.stdDev ?? 0) * sd;
          test = (v) => {
            if (typeof v !== 'number') return false;
            if (rule.aboveAverage !== false) return rule.equalAverage ? v >= avg + shift : v > avg + shift;
            return rule.equalAverage ? v <= avg - shift : v < avg - shift;
          };
          break;
        }
        case 'timePeriod':
          test = (v) => typeof v === 'number' && inTimePeriod(v, rule.timePeriod ?? 'today', today);
          break;
        default:
          unsupported.add(`conditional format "${rule.type}"`);
          continue;
      }

      cells.forEach(([r, c], i) => {
        const key = `${r},${c}`;
        if (stopped.has(key)) return;
        let hit = false;
        try {
          hit = test(values[i]!, r, c);
        } catch (err) {
          if (!(err instanceof FormulaUnsupported)) throw err;
          unsupported.add('some conditional-format formulas');
          return;
        }
        if (!hit) return;
        if (style) {
          const res = resultFor(r, c);
          res.style = mergeStyle(res.style, style);
        }
        if (rule.stopIfTrue) stopped.add(key);
      });
    } catch (err) {
      if (!(err instanceof FormulaUnsupported)) throw err;
      unsupported.add('some conditional-format formulas');
    }
  }

  // A number format from a rule changes the displayed text.
  for (const [r, row] of results) {
    for (const [c, res] of row) {
      const fmt = res.style?.numFmt;
      const cell = cellAt(sheet.cells, r, c);
      if (!fmt || !cell || (cell.type !== 'number' && cell.type !== 'date')) continue;
      const f = formatValue(cell.value as number, fmt, { date1904: opts.date1904 });
      res.text = f.text;
      if (f.color) res.textColor = f.color;
    }
  }
  return { results, unsupported: [...unsupported] };
}

