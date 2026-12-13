#!/usr/bin/env node
// Per-format bundle-size budgets.
//
//   node scripts/bundle-size/check.mjs            measure and compare with budgets.json (exit 1 if over)
//   node scripts/bundle-size/check.mjs --update   measure and rewrite budgets.json (size + headroom)
//
// Needs the built packages (`npm run build -w @anypreview/core && npm run build -w @anypreview/react`).
//
// What it measures: what a consumer's browser downloads. entry.js is a minimal app that renders
// <DocViewer> from the built @anypreview/react dist. Vite bundles it the way a consumer's bundler
// would (minified, code-split, third-party dependencies included, React left out because the host
// app already ships it), and its manifest gives the chunk graph. From that graph:
//
//   base           the entry chunk and everything it imports statically, plus the CSS and the
//                  workers those chunks start: what loads before any document opens
//   <format>       a lazy-loaded renderer and what it imports statically, minus base, plus its
//                  workers: what opening that kind of file adds
//   <format>+<x>   a lazy chunk of ours that a renderer loads on demand (editing, for example),
//                  minus base and that renderer
//   <name>.worker  a worker that several formats share (the parse worker), counted once here and
//                  not in each format; it only loads for large files
//
// A renderer's parsers are a chunk of their own, `<format>-parsers`, which the registry loads
// together with the renderer (see packages/react/src/parser-loaders.ts); they count in <format>.
// A format read into another format's renderer (.ppt) has its parsers as a unit of its own: what
// opening such a file adds on top of that renderer.
//
// Each file is compressed on its own (each is a separate request) with gzip level 9 and brotli
// quality 11, and the sizes are added up. Content hashes in file names (the consumer build's and
// @anypreview/react's own chunk names) are swapped for stand-ins of the same length that depend only
// on the file's name, so a change to one chunk doesn't move the measured size of the chunks that
// name it (base names every lazy chunk; SIZE2). Dynamic imports into third-party packages (Shiki's
// per-language grammars and themes) depend on the file and are not counted.
import { createHash } from 'node:crypto';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const budgetsPath = join(here, 'budgets.json');
const update = process.argv.includes('--update');

/** Sort order by UTF-16 code units, as `sort()` without a compare function, but stated. */
const byCodeUnit = (a, b) => (a < b ? -1 : Number(a > b));

/** Budget = size plus 5% (at least 512 bytes), rounded up to 100 bytes. */
const HEADROOM = 0.05;
const MIN_HEADROOM = 512;
const withHeadroom = (n) => Math.ceil(Math.max(n * (1 + HEADROOM), n + MIN_HEADROOM) / 100) * 100;

for (const pkg of ['core', 'react']) {
  if (!existsSync(join(root, `packages/${pkg}/dist/index.js`))) {
    console.error(`packages/${pkg}/dist is missing. Build first: npm run build -w @anypreview/core && npm run build -w @anypreview/react`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------------------------
// Bundle the consumer app.
const outDir = mkdtempSync(join(tmpdir(), 'anypreview-size-'));
try {
  await build({
    root: here,
    configFile: false,
    logLevel: 'error',
    build: {
      outDir,
      emptyOutDir: true,
      manifest: true,
      chunkSizeWarningLimit: Infinity,
      rollupOptions: { input: join(here, 'entry.js'), external: [/^react($|\/)/, /^react-dom($|\/)/] },
    },
  });
  measure(JSON.parse(readFileSync(join(outDir, '.vite/manifest.json'), 'utf8')));
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------
/**
 * Stable stand-ins for the content hashes in output file names: `name-HASH.ext`, where name may
 * itself end in @anypreview/react's chunk hash. Each hash maps to 8 base64url characters derived
 * from the file's name without its hashes (and the source module, for chunks with the same name).
 */
function hashStandIns(manifest) {
  const HASH = /-([\w-]{8})(?=\.[\w.]+$)/;
  const files = (dir, prefix = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name), `${prefix}${e.name}/`) : [prefix + e.name]));
  const inner = new Set(
    files(join(root, 'packages/react/dist'))
      .map((f) => HASH.exec(f)?.[1])
      .filter(Boolean),
  );
  const source = new Map(Object.entries(manifest).map(([key, e]) => [e.file, key]));
  const out = new Map();
  for (const file of files(outDir).filter((f) => !f.startsWith('.vite/'))) {
    const outer = HASH.exec(file)?.[1];
    if (!outer) continue;
    let bare = file.replace(`-${outer}`, '');
    const own = bare.match(/-([\w-]{8})(?=\.[\w.]+$)/)?.[1];
    if (own && inner.has(own)) bare = bare.replace(`-${own}`, '');
    const id = `${bare} ${(source.get(file) ?? '').replace(/-[\w-]{8}(?=\.)/g, '')}`;
    const stand = (role) => createHash('sha256').update(`${role} ${id}`).digest('base64url').slice(0, 8);
    out.set(outer, stand('outer'));
    if (own && inner.has(own)) out.set(own, stand('inner'));
  }
  return out;
}

function measure(manifest) {
  const standIns = hashStandIns(manifest);
  const hashes = new RegExp([...standIns.keys()].map((h) => h.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|'), 'g');
  const sizeCache = new Map();
  const sizes = (file) => {
    let s = sizeCache.get(file);
    if (!s) {
      const buf = Buffer.from(
        readFileSync(join(outDir, file), 'latin1').replace(hashes, (h) => standIns.get(h)),
        'latin1',
      );
      s = {
        raw: buf.length,
        gzip: gzipSync(buf, { level: 9 }).length,
        brotli: brotliCompressSync(buf, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length },
        }).length,
      };
      sizeCache.set(file, s);
    }
    return s;
  };

  /** Output files a manifest entry needs: its chunk, static imports, CSS and assets (workers). */
  const closure = (key, into = new Set(), seen = new Set()) => {
    if (seen.has(key)) return into;
    seen.add(key);
    const e = manifest[key];
    if (!e) throw new Error(`manifest has no entry ${key}`);
    into.add(e.file);
    for (const f of [...(e.css ?? []), ...(e.assets ?? [])]) into.add(f);
    for (const k of e.imports ?? []) closure(k, into, seen);
    return into;
  };
  const ours = (key) => /(^|\/)packages\/(react|core)\/dist\//.test(key);
  const chunkName = (key) =>
    key
      .split('/')
      .pop()
      .replace(/-[\w-]{8}\.js$/, '');
  const formatName = (key) =>
    chunkName(key)
      .replace(/Renderer$/, '')
      .toLowerCase();
  const subtract = (a, b) => new Set([...a].filter((f) => !b.has(f)));

  const entryKey = Object.keys(manifest).find((k) => manifest[k].isEntry);
  const base = closure(entryKey);
  const units = [{ name: 'base', files: base }];

  // Renderers: our dynamic imports from base chunks.
  const renderers = new Set();
  for (const k of Object.keys(manifest)) {
    if (!base.has(manifest[k].file)) continue;
    for (const d of manifest[k].dynamicImports ?? []) if (ours(d) && !base.has(manifest[d].file)) renderers.add(d);
  }
  for (const r of [...renderers].sort((a, b) => formatName(a).localeCompare(formatName(b)))) {
    const files = subtract(closure(r), base);
    units.push({ name: formatName(r), files });
    // On-demand chunks of ours that this renderer loads (and that are not already loaded).
    const parentFiles = new Set([...base, ...files]);
    const extras = new Set();
    for (const f of files) {
      const k = Object.keys(manifest).find((key) => manifest[key].file === f);
      for (const d of manifest[k]?.dynamicImports ?? []) if (ours(d) && !parentFiles.has(manifest[d].file)) extras.add(d);
    }
    for (const x of [...extras].sort(byCodeUnit)) units.push({ name: `${formatName(r)}+${chunkName(x)}`, files: subtract(closure(x), parentFiles) });
  }

  // Parser chunks belong to the renderer that loads them. extractText's parsers are loaded by
  // extractText alone, so they keep a unit (and a budget) of their own.
  const OWN_UNIT = new Set(['extract-parsers']);
  // Parsers of a format another renderer draws (.ppt in the PowerPoint renderer) load only when
  // that format opens: they are a unit of their own, what such a file adds on top of its renderer.
  // Their unit leaves out what the renderer that draws them already loads.
  const FORMAT_PARSERS = new Map([
    ['ppt-parsers', { name: 'ppt', renderer: 'pptx' }],
    ['xls-parsers', { name: 'xls', renderer: 'xlsx' }],
    ['doc-parsers', { name: 'doc', renderer: 'docx' }],
    ['rtf-parsers', { name: 'rtf', renderer: 'docx' }],
  ]);
  const formatUnits = [];
  for (const p of units.filter((u) => FORMAT_PARSERS.has(u.name))) {
    formatUnits.push([p, FORMAT_PARSERS.get(p.name).renderer]);
    p.name = FORMAT_PARSERS.get(p.name).name;
  }
  for (const p of units.filter((u) => u.name.endsWith('-parsers') && !OWN_UNIT.has(u.name))) {
    const owner = units.find((u) => u.name === p.name.slice(0, -'-parsers'.length));
    if (!owner) throw new Error(`${p.name}: no renderer unit named ${p.name.slice(0, -'-parsers'.length)}`);
    for (const f of p.files) owner.files.add(f);
    units.splice(units.indexOf(p), 1);
  }
  for (const [p, renderer] of formatUnits) {
    const owner = units.find((u) => u.name === renderer);
    if (!owner) throw new Error(`${p.name}: no renderer unit named ${renderer}`);
    for (const f of owner.files) p.files.delete(f);
  }
  // What opening the format already loaded (its parsers too, which have just joined it) is not
  // downloaded again by its on-demand chunks.
  for (const u of units.filter((x) => x.name.includes('+'))) {
    const owner = units.find((x) => x.name === u.name.slice(0, u.name.indexOf('+')));
    if (owner) u.files = subtract(u.files, owner.files);
  }
  // A worker that several formats start is its own unit.
  const isWorker = (f) => /\.worker-[\w-]+\.js$/.test(f);
  const workerUsers = new Map();
  for (const u of units) for (const f of u.files) if (u.name !== 'base' && isWorker(f)) workerUsers.set(f, [...(workerUsers.get(f) ?? []), u]);
  for (const [f, users] of [...workerUsers].sort(([a], [b]) => a.localeCompare(b))) {
    if (users.length < 2) continue;
    for (const u of users) u.files.delete(f);
    units.push({
      name: f
        .split('/')
        .pop()
        .replace(/\.worker-.*$/, '.worker'),
      files: new Set([f]),
    });
  }

  for (const u of units) {
    u.size = { raw: 0, gzip: 0, brotli: 0 };
    for (const f of u.files) {
      const s = sizes(f);
      for (const k of ['raw', 'gzip', 'brotli']) u.size[k] += s[k];
    }
  }

  if (update) return writeBudgets(units);
  report(units);
}

function writeBudgets(units) {
  const budgets = {
    $comment: 'Bundle-size budgets in bytes, per format (see scripts/bundle-size/check.mjs). Regenerate with: npm run size:update',
    units: Object.fromEntries(units.map((u) => [u.name, { gzip: withHeadroom(u.size.gzip), brotli: withHeadroom(u.size.brotli) }])),
  };
  writeFileSync(budgetsPath, JSON.stringify(budgets, null, 2) + '\n');
  printTable(units, budgets.units);
  console.log(`\nWrote ${units.length} budgets to ${budgetsPath.slice(root.length + 1)}.`);
}

function report(units) {
  const budgets = existsSync(budgetsPath) ? JSON.parse(readFileSync(budgetsPath, 'utf8')).units : {};
  const rows = printTable(units, budgets);
  const failures = rows.filter((r) => r.status !== 'ok');
  const stale = Object.keys(budgets).filter((n) => !units.some((u) => u.name === n));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = [
      '### Bundle size per format',
      '',
      'What a consumer downloads (each file compressed on its own). `base` loads with `<DocViewer>`; each format is what opening that kind of file adds.',
      '',
      '| Unit | Files | Minified | gzip | Budget (gzip) | brotli | Budget (brotli) | |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
      ...rows.map(
        (r) =>
          `| \`${r.name}\` | ${r.files} | ${kb(r.raw)} | ${kb(r.gzip)} | ${r.budget ? kb(r.budget.gzip) : '—'} | ${kb(r.brotli)} | ${r.budget ? kb(r.budget.brotli) : '—'} | ${r.status === 'ok' ? '✅' : `❌ ${r.status}`} |`,
      ),
      ...(stale.length ? ['', `Budgets with nothing to measure (remove them): ${stale.map((s) => `\`${s}\``).join(', ')}`] : []),
      '',
    ].join('\n');
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  }

  if (stale.length) console.log(`\nBudgets with nothing to measure (remove them): ${stale.join(', ')}`);
  if (failures.length) {
    console.error(`\n${failures.length} over budget or without one: ${failures.map((r) => `${r.name} (${r.status})`).join(', ')}`);
    console.error('If the growth is intended, run `npm run size:update` and commit scripts/bundle-size/budgets.json.');
    process.exit(1);
  }
  console.log('\nAll formats are within budget.');
}

function printTable(units, budgets) {
  const rows = units.map((u) => {
    const budget = budgets[u.name];
    let status = 'ok';
    if (!budget) status = 'no budget';
    else if (u.size.gzip > budget.gzip || u.size.brotli > budget.brotli) {
      const over = [];
      if (u.size.gzip > budget.gzip) over.push(`gzip +${kb(u.size.gzip - budget.gzip)}`);
      if (u.size.brotli > budget.brotli) over.push(`brotli +${kb(u.size.brotli - budget.brotli)}`);
      status = `over: ${over.join(', ')}`;
    }
    return { name: u.name, files: u.files.size, ...u.size, budget, status };
  });
  const head = ['unit', 'files', 'minified', 'gzip', 'budget', 'brotli', 'budget', ''];
  const body = rows.map((r) => [r.name, String(r.files), kb(r.raw), kb(r.gzip), r.budget ? kb(r.budget.gzip) : '-', kb(r.brotli), r.budget ? kb(r.budget.brotli) : '-', r.status]);
  const widths = head.map((_, i) => Math.max(...[head, ...body].map((row) => row[i].length)));
  const line = (row) =>
    row
      .map((c, i) => (i === 0 || i === row.length - 1 ? c.padEnd(widths[i]) : c.padStart(widths[i])))
      .join('  ')
      .trimEnd();
  console.log(line(head));
  for (const row of body) console.log(line(row));
  return rows;
}

function kb(n) {
  return `${(n / 1024).toFixed(1)} kB`;
}
