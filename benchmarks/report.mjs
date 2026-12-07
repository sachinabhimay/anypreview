// Turns a results file into markdown tables.
//
//   node benchmarks/report.mjs benchmarks/results/latest.json                 print the tables
//   node benchmarks/report.mjs benchmarks/results/latest.json --update docs/benchmarks.md
//       replace the text between <!-- bench:results:start --> and <!-- bench:results:end -->
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The metrics shown in the tables, in order. `better` says which direction is an improvement. */
export const METRICS = [
  { key: 'firstContent', label: 'First content', unit: 'ms', better: 'lower', min: 20 },
  { key: 'idle', label: 'Idle', unit: 'ms', better: 'lower', min: 50 },
  { key: 'heapPeak', label: 'Peak heap', unit: 'MB', better: 'lower', min: 2 },
  { key: 'scrollP95', label: 'Scroll p95 frame', unit: 'ms', better: 'lower', min: 4 },
  { key: 'longFrames', label: 'Long frames', unit: '', better: 'lower', min: 1 },
  { key: 'maxFrame', label: 'Worst frame', unit: 'ms', better: 'lower', min: 10 },
];

export function quantile(values, q) {
  const v = values.filter((x) => x !== null && x !== undefined && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

export function fmt(value, unit) {
  if (value === null || value === undefined) return '—';
  if (unit === 'ms') return value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
  if (unit === 'MB') return `${value.toFixed(value < 10 ? 1 : 0)} MB`;
  return String(Math.round(value * 10) / 10);
}

export function machineLines(meta) {
  const m = meta.machine;
  return [
    `- **Machine**: ${m.cpu} (${m.cores} cores), ${m.memoryGB} GB RAM, ${m.os}`,
    `- **Browser**: Chromium ${meta.browser} (headless, ${meta.viewport.width}×${meta.viewport.height}, device scale 1)`,
    `- **Build**: demo production build, commit \`${meta.commit.slice(0, 7)}\`${meta.dirty ? ' (with local changes)' : ''} on \`${meta.branch}\``,
    `- **Runs**: ${meta.runs} per file after ${meta.warmup} warm-up run${meta.warmup === 1 ? '' : 's'}; medians shown. Load average at start: ${m.loadavg.map((x) => x.toFixed(1)).join(', ')}`,
    `- **Date**: ${meta.date.slice(0, 10)}, Node ${meta.node}`,
  ];
}

export function resultsTable(results) {
  const head = ['Format', 'Size', 'File', ...METRICS.map((m) => m.label)];
  const rows = results.cases.map((c) => [
    c.label,
    c.size,
    `${c.description} (${fmtBytes(c.bytes)})`,
    ...METRICS.map((m) => (c.error ? (m === METRICS[0] ? `error: ${c.error}` : '—') : fmt(c.median[m.key], m.unit))),
  ]);
  return table(head, rows);
}

export function fmtBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

export function table(head, rows) {
  return [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

export function markdown(results) {
  return [...machineLines(results.meta), '', resultsTable(results)].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, flag, target] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node benchmarks/report.mjs <results.json> [--update <file.md>]');
    process.exit(1);
  }
  const md = markdown(JSON.parse(readFileSync(file, 'utf8')));
  if (flag === '--update' && target) {
    const doc = readFileSync(target, 'utf8');
    const start = '<!-- bench:results:start -->';
    const end = '<!-- bench:results:end -->';
    const a = doc.indexOf(start);
    const b = doc.indexOf(end);
    if (a < 0 || b < a) throw new Error(`${target} has no ${start} … ${end} markers`);
    writeFileSync(target, `${doc.slice(0, a + start.length)}\n${md}\n${doc.slice(b)}`);
    console.log(`Updated ${target}`);
  } else {
    console.log(md);
  }
}
