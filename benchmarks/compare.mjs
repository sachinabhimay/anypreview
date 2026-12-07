// Compares two benchmark result files (for example main against a pull request) and prints a
// markdown table of medians with the change for each metric.
//
//   npm run bench:compare -- base.json head.json [--threshold 10] [--fail]
//
// A change counts only when it is above both the threshold (percent, default 10) and the metric's
// noise floor (for example 20 ms for first content, 2 MB for heap). With --fail the command exits
// with code 1 if anything got worse, which is handy in a manual workflow but never gates CI.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fmt, METRICS, table } from './report.mjs';

const { values: opts, positionals } = parseArgs({ allowPositionals: true, options: { threshold: { type: 'string', default: '10' }, fail: { type: 'boolean', default: false } } });
if (positionals.length !== 2) {
  console.error('usage: node benchmarks/compare.mjs <base.json> <head.json> [--threshold 10] [--fail]');
  process.exit(1);
}
const [base, head] = positionals.map((f) => JSON.parse(readFileSync(f, 'utf8')));
const threshold = Number(opts.threshold) / 100;

/** 'better', 'worse' or 'same' for one metric. */
function verdict(metric, a, b) {
  if (a === null || b === null || a === undefined || b === undefined) return 'same';
  const diff = b - a;
  if (Math.abs(diff) < metric.min) return 'same';
  if (a !== 0 && Math.abs(diff) / Math.abs(a) < threshold) return 'same';
  return (diff < 0) === (metric.better === 'lower') ? 'better' : 'worse';
}

const cell = (metric, a, b) => {
  const v = verdict(metric, a, b);
  if (a === null || a === undefined || b === null || b === undefined) return `${fmt(a, metric.unit)} → ${fmt(b, metric.unit)}`;
  const pct = a === 0 ? '' : ` (${b >= a ? '+' : ''}${Math.round(((b - a) / a) * 100)}%)`;
  const mark = v === 'better' ? ' ✅' : v === 'worse' ? ' 🔺' : '';
  return `${fmt(a, metric.unit)} → ${fmt(b, metric.unit)}${v === 'same' ? '' : pct}${mark}`;
};

const baseCases = new Map(base.cases.map((c) => [c.id, c]));
let worse = 0;
let better = 0;
const rows = [];
for (const h of head.cases) {
  const b = baseCases.get(h.id);
  if (!b) continue;
  if (b.error || h.error) {
    rows.push([h.label, h.size, ...METRICS.map((m, i) => (i === 0 ? `${b.error ? 'error' : 'ok'} → ${h.error ? 'error' : 'ok'}` : '—'))]);
    continue;
  }
  rows.push([
    h.label,
    h.size,
    ...METRICS.map((m) => {
      const v = verdict(m, b.median[m.key], h.median[m.key]);
      if (v === 'worse') worse++;
      if (v === 'better') better++;
      return cell(m, b.median[m.key], h.median[m.key]);
    }),
  ]);
}

const short = (r) => `\`${r.meta.commit.slice(0, 7)}\` (${r.meta.branch}, ${r.meta.date.slice(0, 10)})`;
console.log(`Base ${short(base)} → head ${short(head)}. Medians; ✅ better, 🔺 worse (changes over ${opts.threshold}% and above each metric's noise floor).\n`);
if (base.meta.machine.cpu !== head.meta.machine.cpu || base.meta.browser !== head.meta.browser) {
  console.log(`> ⚠️ Different machines or browsers: ${base.meta.machine.cpu} / Chromium ${base.meta.browser} vs ${head.meta.machine.cpu} / Chromium ${head.meta.browser}.\n`);
}
console.log(table(['Format', 'Size', ...METRICS.map((m) => m.label)], rows));
console.log(`\n${better} better, ${worse} worse.`);
if (opts.fail && worse > 0) process.exit(1);
