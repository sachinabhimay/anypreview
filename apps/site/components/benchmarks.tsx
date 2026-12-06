// Benchmark results, read at build time from the committed results file (benchmarks/baseline.json),
// so the docs page always shows the numbers in the repository. Server component: no JSON ships to
// the browser. Refresh with `npm run bench -- --out benchmarks/baseline.json`.
import results from '../../../benchmarks/baseline.json';

type Stats = Record<string, number | null>;
type Case = { id: string; format: string; label: string; size: string; description: string; bytes: number; error?: string; median: Stats };
type Results = {
  meta: {
    date: string;
    commit: string;
    runs: number;
    warmup: number;
    browser: string;
    node: string;
    viewport: { width: number; height: number };
    machine: { cpu: string; cores: number; memoryGB: number; os: string; loadavg: number[] };
  };
  cases: Case[];
};

const data = results as Results;

const METRICS: { key: string; label: string; unit: 'ms' | 'MB' | '' }[] = [
  { key: 'firstContent', label: 'First content', unit: 'ms' },
  { key: 'idle', label: 'Idle', unit: 'ms' },
  { key: 'heapPeak', label: 'Peak heap', unit: 'MB' },
  { key: 'scrollP95', label: 'Scroll p95 frame', unit: 'ms' },
  { key: 'longFrames', label: 'Long frames', unit: '' },
  { key: 'maxFrame', label: 'Worst frame', unit: 'ms' },
];

function fmt(value: number | null | undefined, unit: string) {
  if (value === null || value === undefined) return '—';
  if (unit === 'ms') return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
  if (unit === 'MB') return `${value.toFixed(value < 10 ? 1 : 0)} MB`;
  return String(Math.round(value * 10) / 10);
}

function fmtBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** Machine, browser and run details for the results below. */
export function BenchmarkMachine() {
  const { meta } = data;
  const m = meta.machine;
  return (
    <ul>
      <li>
        <strong>Machine</strong>: {m.cpu} ({m.cores} cores), {m.memoryGB} GB RAM, {m.os}
      </li>
      <li>
        <strong>Browser</strong>: Chromium {meta.browser}, headless, {meta.viewport.width}×{meta.viewport.height}
      </li>
      <li>
        <strong>Build</strong>: demo production build at commit <code>{meta.commit.slice(0, 7)}</code>, {meta.date.slice(0, 10)}
      </li>
      <li>
        <strong>Runs</strong>: {meta.runs} per file after {meta.warmup} warm-up run{meta.warmup === 1 ? '' : 's'}, medians shown. Load average at the start: {m.loadavg.map((x) => x.toFixed(1)).join(', ')}
      </li>
    </ul>
  );
}

/** One table per format: sizes as rows, metrics as columns. */
export function BenchmarkResults() {
  const formats = [...new Set(data.cases.map((c) => c.format))];
  return (
    <>
      {formats.map((format) => {
        const cases = data.cases.filter((c) => c.format === format);
        return (
          <section key={format} data-benchmark={format}>
            <h3 id={`bench-${format}`}>{cases[0]!.label}</h3>
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>Size</th>
                    <th>File</th>
                    {METRICS.map((m) => (
                      <th key={m.key}>{m.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cases.map((c) => (
                    <tr key={c.id}>
                      <td>{c.size}</td>
                      <td>
                        {c.description} ({fmtBytes(c.bytes)})
                      </td>
                      {METRICS.map((m, i) => (
                        <td key={m.key} className="whitespace-nowrap">{c.error ? (i === 0 ? `error: ${c.error}` : '—') : fmt(c.median[m.key], m.unit)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
