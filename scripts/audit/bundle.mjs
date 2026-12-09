// What the bundle is made of: bundles the same consumer app as `npm run size`
// (scripts/bundle-size/entry.js, React left out) and says which source files and packages make up
// each chunk, the base (what loads with <DocViewer>) and each worker.
//
//   node scripts/audit/bundle.mjs              Markdown summary
//   node scripts/audit/bundle.mjs --json       everything as JSON
//   node scripts/audit/bundle.mjs --top 15     more rows per chunk
//
// Needs the built packages, like `npm run size`. Bytes are minified bytes as bundled. A source's
// share of one of our dist chunks comes from that chunk's source map (generated characters per
// source), so the split inside a chunk is close but not exact; the chunk totals are exact.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const { values: args } = parseArgs({ options: { json: { type: 'boolean', default: false }, top: { type: 'string', default: '8' } } });
const TOP = Number(args.top);

for (const pkg of ['core', 'react']) {
  if (!existsSync(join(root, `packages/${pkg}/dist/index.js`))) {
    console.error(`packages/${pkg}/dist is missing. Build first: npm run build -w @anypreview/core && npm run build -w @anypreview/react`);
    process.exit(1);
  }
}

// ---- source maps ------------------------------------------------------------------------------

const B64 = new Map([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));
/** Decode one VLQ segment into numbers. */
function vlq(seg) {
  const out = [];
  let value = 0, shift = 0;
  for (const c of seg) {
    const d = B64.get(c);
    value += (d & 31) << shift;
    if (d & 32) shift += 5;
    else {
      out.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return out;
}
/** Generated characters per source of a source map: Map(source path → share 0–1). */
const shareCache = new Map();
function sourceShares(mapFile, code) {
  if (shareCache.has(mapFile)) return shareCache.get(mapFile);
  const map = JSON.parse(readFileSync(mapFile, 'utf8'));
  const lines = code.split('\n');
  const chars = new Map();
  let src = 0;
  map.mappings.split(';').forEach((line, li) => {
    if (!line) return;
    let col = 0;
    const segs = line.split(',').map((s) => {
      const v = vlq(s);
      col += v[0];
      if (v.length >= 4) src += v[1];
      return { col, src: v.length >= 4 ? src : -1 };
    });
    const len = lines[li]?.length ?? 0;
    segs.forEach((s, i) => {
      if (s.src < 0) return;
      const end = i + 1 < segs.length ? segs[i + 1].col : len;
      const name = map.sources[s.src];
      chars.set(name, (chars.get(name) ?? 0) + Math.max(0, end - s.col));
    });
  });
  const total = [...chars.values()].reduce((a, b) => a + b, 0) || 1;
  const dir = dirname(mapFile);
  const shares = new Map([...chars].map(([s, n]) => [label(join(dir, s)), n / total]));
  shareCache.set(mapFile, shares);
  return shares;
}

/** A readable name for a module: a source file of ours, or an npm package. */
function label(id) {
  const clean = id.replace(/\?.*$/, '').replace(/^\0/, '');
  const nm = clean.lastIndexOf('node_modules/');
  if (nm >= 0) {
    const rest = clean.slice(nm + 'node_modules/'.length).split('/');
    return `npm:${rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]}`;
  }
  const r = relative(root, clean);
  // Core's dist keeps one file per source file.
  const core = /^packages\/core\/dist\/(.*)\.js$/.exec(r);
  if (core) return `core/src/${core[1]}.ts`;
  return r.replace(/^packages\//, '');
}

/** Bytes per source for one bundled module. */
function attribute(id, bytes, into) {
  const clean = id.replace(/\?.*$/, '');
  const add = (k, n) => into.set(k, (into.get(k) ?? 0) + n);
  if (/packages\/react\/dist\/.*\.js$/.test(clean) && existsSync(`${clean}.map`)) {
    for (const [s, share] of sourceShares(`${clean}.map`, readFileSync(clean, 'utf8'))) add(s, bytes * share);
  } else add(label(clean), bytes);
}

// ---- bundle -----------------------------------------------------------------------------------

/** chunk file → { modules: Map(id → bytes), imports, dynamicImports, isEntry, code } */
const chunks = new Map();
const capture = () => ({
  name: 'audit:capture',
  generateBundle(_o, bundle) {
    for (const c of Object.values(bundle)) {
      if (c.type !== 'chunk') continue;
      chunks.set(c.fileName, {
        modules: new Map(Object.entries(c.modules).map(([id, m]) => [id, m.renderedLength])),
        imports: c.imports,
        dynamicImports: c.dynamicImports,
        isEntry: c.isEntry,
        code: c.code,
      });
    }
  },
});

const outDir = mkdtempSync(join(tmpdir(), 'anypreview-audit-'));
try {
  await build({
    root: join(root, 'scripts/bundle-size'),
    configFile: false,
    logLevel: 'error',
    plugins: [capture()],
    worker: { format: 'es', plugins: () => [capture()] },
    build: {
      outDir,
      emptyOutDir: true,
      chunkSizeWarningLimit: Infinity,
      rollupOptions: { input: join(root, 'scripts/bundle-size/entry.js'), external: [/^react($|\/)/, /^react-dom($|\/)/] },
    },
  });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

const describe = (files) => {
  const by = new Map();
  let raw = 0, gzip = 0;
  for (const f of files) {
    const c = chunks.get(f);
    raw += Buffer.byteLength(c.code);
    gzip += gzipSync(c.code, { level: 9 }).length;
    for (const [id, n] of c.modules) attribute(id, n, by);
  }
  const rendered = [...by.values()].reduce((a, b) => a + b, 0) || 1;
  const sources = [...by].sort((a, b) => b[1] - a[1]).map(([s, n]) => ({ source: s, bytes: Math.round(n), percent: Math.round((n / rendered) * 1000) / 10 }));
  return { files: [...files], raw, gzip, sources };
};

const entry = [...chunks].find(([, c]) => c.isEntry && !/worker/.test(c.modules.keys().next().value ?? ''))?.[0];
const closure = (f, into = new Set()) => {
  if (into.has(f) || !chunks.has(f)) return into;
  into.add(f);
  for (const i of chunks.get(f).imports) closure(i, into);
  return into;
};
const baseFiles = closure(entry);
const result = { base: describe(baseFiles), chunks: [] };
for (const [f] of [...chunks].sort((a, b) => Buffer.byteLength(b[1].code) - Buffer.byteLength(a[1].code))) {
  if (baseFiles.has(f)) continue;
  result.chunks.push({ chunk: f.replace(/^assets\//, ''), ...describe([f]) });
}

// Group the base by area so the table says what it is for.
const AREAS = [
  [/^npm:/, (s) => s],
  [/^react\/src\/citations\//, () => 'react: citations'],
  [/^react\/src\/viewer\//, () => 'react: viewer controller'],
  [/^react\/src\/(controller|DocViewer|parts|Toolbar|SearchBar|Sidebar|CopyTab|PasswordForm)\.tsx?$/, () => 'react: viewer UI'],
  [/^react\/src\/messages\.ts$/, () => 'react: messages (i18n)'],
  [/^react\/src\/renderers\//, () => 'react: renderer helpers'],
  [/^react\/src\//, () => 'react: other'],
  [/^core\/src\/detect\//, () => 'core: detect'],
  [/^core\/src\/edit\//, () => 'core: edit'],
  [/^core\/src\//, () => 'core: other'],
];
const areas = new Map();
for (const s of result.base.sources) {
  const [, name] = AREAS.find(([re]) => re.test(s.source)) ?? [null, () => 'other'];
  const k = name(s.source);
  areas.set(k, (areas.get(k) ?? 0) + s.bytes);
}
result.base.areas = [...areas].sort((a, b) => b[1] - a[1]).map(([area, bytes]) => ({ area, bytes }));

if (args.json) console.log(JSON.stringify(result, null, 2));
else {
  const kb = (n) => `${(n / 1000).toFixed(1)} kB`;
  const rows = (list) => list.slice(0, TOP).map((s) => `| ${s.source} | ${kb(s.bytes)} | ${s.percent}% |`).join('\n');
  console.log(`## Base (${result.base.files.length} files, ${kb(result.base.raw)} minified, ${kb(result.base.gzip)} gzip)\n`);
  console.log('| Area | Minified |\n| --- | ---: |');
  console.log(result.base.areas.map((a) => `| ${a.area} | ${kb(a.bytes)} |`).join('\n'));
  console.log(`\n| Source | Minified | Share |\n| --- | ---: | ---: |\n${rows(result.base.sources)}\n`);
  for (const c of result.chunks.filter((c) => c.raw > 8000)) {
    console.log(`## ${c.chunk} (${kb(c.raw)} minified, ${kb(c.gzip)} gzip)\n\n| Source | Minified | Share |\n| --- | ---: | ---: |\n${rows(c.sources)}\n`);
  }
}
