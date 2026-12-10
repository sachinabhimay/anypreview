// Static audit numbers for packages/core and packages/react, in plain Node (no dependencies):
//
//   node scripts/audit/static.mjs            summary as Markdown
//   node scripts/audit/static.mjs --json     everything as JSON
//
// - size: lines per file, the largest files;
// - duplication: blocks of at least 8 significant lines (blank lines, comments, imports and lone
//   brackets left out; whitespace ignored) that appear more than once;
// - imports: the module graph (static and dynamic imports), import cycles, files with the most
//   importers, and which core entry points react uses;
// - exports: exported names that nothing outside their own file uses and that are not part of a
//   package's public entry points.
//
// Used for docs/REFACTOR-AUDIT-2026-12.md. Run oxlint and tsc for the lint and type numbers.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { values: args } = parseArgs({
  options: {
    json: { type: 'boolean', default: false },
    window: { type: 'string', default: '8' },
    // Also find copies with renamed identifiers and changed literals (type-2 clones).
    loose: { type: 'boolean', default: false },
  },
});
const WINDOW = Number(args.window);

/** Every .ts/.tsx file under `dir`, test files left out. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const PACKAGES = ['core', 'react'];
const files = PACKAGES.flatMap((p) => walk(join(root, 'packages', p, 'src')));
const text = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));
const rel = (f) => relative(root, f);
const pkgOf = (f) => rel(f).split('/')[1];

// ---- size -------------------------------------------------------------------------------------

const size = files.map((f) => ({ file: rel(f), lines: text.get(f).split('\n').length })).sort((a, b) => b.lines - a.lines);
const totals = Object.fromEntries(PACKAGES.map((p) => {
  const mine = size.filter((s) => s.file.startsWith(`packages/${p}/`));
  return [p, { files: mine.length, lines: mine.reduce((n, s) => n + s.lines, 0) }];
}));

// ---- duplication ------------------------------------------------------------------------------

/** Significant lines of a file: [normalised text, 1-based line number]. */
function significant(src) {
  const out = [];
  let inBlock = false;
  src.split('\n').forEach((raw, i) => {
    let line = raw.trim();
    if (inBlock) {
      if (line.includes('*/')) inBlock = false;
      return;
    }
    if (line.startsWith('/*')) {
      if (!line.includes('*/')) inBlock = true;
      return;
    }
    if (!line || line.startsWith('//') || line.startsWith('*') || /^(import|export \* from|export \{[^}]*\} from)\b/.test(line)) return;
    if (/^[\])};,]+$/.test(line)) return;
    line = line.replace(/\s+/g, ' ');
    if (args.loose) line = loosen(line);
    out.push([line, i + 1]);
  });
  return out;
}

const KEYWORDS = new Set('break case catch class const continue default do else export extends false finally for function if in instanceof let new null of return switch this throw true try typeof undefined var void while yield async await type interface as'.split(' '));
/** A line with its literals and identifiers replaced, so renamed copies compare equal. */
function loosen(line) {
  return line
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, 'S')
    .replace(/\b\d[\d_.xa-fA-FeE]*\b/g, '0')
    .replace(/[A-Za-z_$][\w$]*/g, (w) => (KEYWORDS.has(w) ? w : 'x'));
}

const sig = new Map(files.map((f) => [f, significant(text.get(f))]));
/** window hash → [{ file, index }] */
const windows = new Map();
for (const f of files) {
  const s = sig.get(f);
  for (let i = 0; i + WINDOW <= s.length; i++) {
    const key = s.slice(i, i + WINDOW).map((x) => x[0]).join('\n');
    if (key.length < WINDOW * 12) continue; // windows of trivial lines
    let list = windows.get(key);
    if (!list) windows.set(key, (list = []));
    list.push({ file: f, index: i });
  }
}
// Mark duplicated significant lines, and merge windows into clone pairs (first two places).
const dupLines = new Map(files.map((f) => [f, new Set()]));
const pairs = new Map(); // "fileA|fileB" → [{ a, b }] window starts
for (const list of windows.values()) {
  if (list.length < 2) continue;
  for (const { file, index } of list) for (let k = 0; k < WINDOW; k++) dupLines.get(file).add(index + k);
  const [a, b] = list;
  const key = `${a.file}|${b.file}`;
  if (!pairs.has(key)) pairs.set(key, []);
  pairs.get(key).push({ a: a.index, b: b.index, copies: list.length });
}
const clones = [];
for (const [key, starts] of pairs) {
  const [fa, fb] = key.split('|');
  starts.sort((x, y) => x.a - y.a);
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const sa = sig.get(fa), sb = sig.get(fb);
    clones.push({
      a: `${rel(fa)}:${sa[cur.a][1]}-${sa[cur.aEnd + WINDOW - 1][1]}`,
      b: `${rel(fb)}:${sb[cur.b][1]}-${sb[cur.bEnd + WINDOW - 1][1]}`,
      lines: cur.aEnd - cur.a + WINDOW,
      copies: cur.copies,
      crossPackage: pkgOf(fa) !== pkgOf(fb),
    });
  };
  for (const s of starts) {
    if (cur && s.a === cur.aEnd + 1 && s.b === cur.bEnd + 1) {
      cur.aEnd = s.a;
      cur.bEnd = s.b;
      cur.copies = Math.max(cur.copies, s.copies);
    } else {
      flush();
      cur = { a: s.a, aEnd: s.a, b: s.b, bEnd: s.b, copies: s.copies };
    }
  }
  flush();
}
clones.sort((x, y) => y.lines - x.lines);
const sigTotal = [...sig.values()].reduce((n, s) => n + s.length, 0);
const dupTotal = [...dupLines.values()].reduce((n, s) => n + s.size, 0);

// ---- imports ----------------------------------------------------------------------------------

const SPEC = /(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
function resolveSpec(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec.replace(/\?.*$/, ''));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (text.has(c)) return c;
  }
  return null;
}
const graph = new Map(); // file → [{ to, dynamic, typeOnly }]
const external = new Map(); // specifier → count of importing files
for (const f of files) {
  const edges = [];
  for (const m of text.get(f).matchAll(SPEC)) {
    const spec = m[1] ?? m[2];
    const dynamic = m[2] !== undefined;
    const typeOnly = /^(import|export)\s+type\b/.test(m[0]);
    const to = resolveSpec(f, spec);
    if (to) edges.push({ to, dynamic, typeOnly });
    else if (!spec.startsWith('.')) {
      const name = spec.startsWith('@') ? spec.split('/').slice(0, spec.startsWith('@anypreview/') ? 3 : 2).join('/') : spec.split('/')[0];
      external.set(name, (external.get(name) ?? 0) + 1);
    }
  }
  graph.set(f, edges);
}
// Cycles over static value imports (dynamic imports and type-only imports cannot cause
// initialisation-order problems).
function cycles() {
  let index = 0;
  const idx = new Map(), low = new Map(), stack = [], on = new Set(), out = [];
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index++;
    stack.push(v); on.add(v);
    for (const { to, dynamic, typeOnly } of graph.get(v)) {
      if (dynamic || typeOnly) continue;
      if (!idx.has(to)) { strong(to); low.set(v, Math.min(low.get(v), low.get(to))); }
      else if (on.has(to)) low.set(v, Math.min(low.get(v), idx.get(to)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); on.delete(w); comp.push(rel(w)); } while (w !== v);
      if (comp.length > 1) out.push(comp.sort());
    }
  };
  for (const f of files) if (!idx.has(f)) strong(f);
  return out;
}
const fanIn = new Map(files.map((f) => [f, 0]));
for (const edges of graph.values()) for (const { to } of new Map(edges.map((e) => [e.to, e])).values()) fanIn.set(to, fanIn.get(to) + 1);
const dynamicImports = [...graph].flatMap(([f, edges]) => edges.filter((e) => e.dynamic).map((e) => `${rel(f)} → ${rel(e.to)}`));

// ---- exports ----------------------------------------------------------------------------------

const ENTRIES = [
  'packages/core/src/index.ts', 'packages/core/src/edit/index.ts',
  'packages/react/src/index.ts', 'packages/react/src/office-fonts.ts', 'packages/react/src/drafts-indexeddb.ts', 'packages/react/src/citations/adapters/index.ts',
].map((p) => join(root, p)).filter((p) => text.has(p) || existsSync(p));

const DECL = /^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:const|let|var|function\*?|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm;
const LIST = /^export\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/gm;
/** Names a file exports itself (not re-exports). */
const own = new Map(files.map((f) => {
  const names = new Set();
  const src = text.get(f);
  for (const m of src.matchAll(DECL)) names.add(m[1]);
  for (const m of src.matchAll(LIST)) if (!m[2]) for (const part of m[1].split(',')) {
    const n = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
    if (n) names.add(n);
  }
  return [f, names];
}));
// The public surface: follow `export *` and `export { … } from` out of each entry point.
const publicNames = new Map(); // file → Set of names reachable publicly (or '*')
function publish(f, names) {
  if (!text.has(f)) return;
  const have = publicNames.get(f) ?? new Set();
  const before = have.size;
  for (const n of names) have.add(n);
  publicNames.set(f, have);
  if (have.size === before && before > 0) return;
  const src = text.get(f);
  for (const m of src.matchAll(/^export\s+(?:type\s+)?\*\s+(?:as\s+\w+\s+)?from\s+['"]([^'"]+)['"]/gm)) {
    const to = resolveSpec(f, m[1]);
    if (to) publish(to, ['*']);
  }
  for (const m of src.matchAll(LIST)) if (m[2]) {
    const to = resolveSpec(f, m[2]);
    if (to) publish(to, m[1].split(',').map((p) => p.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim()).filter(Boolean));
  }
}
for (const e of ENTRIES) publish(e, ['*']);
// Word-level uses anywhere in the repo's source, tests, apps and scripts.
const elsewhere = ['packages/core/test', 'packages/react/test', 'apps/demo/src', 'apps/site/app', 'apps/site/components', 'apps/site/lib', 'tests', 'benchmarks']
  .map((d) => join(root, d)).filter(existsSync).flatMap((d) => walkAny(d));
function walkAny(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkAny(p, out);
    else if (/\.(m?[jt]sx?|mdx)$/.test(name)) out.push(p);
  }
  return out;
}
const corpus = [...files.map((f) => [f, text.get(f)]), ...elsewhere.map((f) => [f, readFileSync(f, 'utf8')])];
/** Escapes every character that has a meaning in a regular expression (backslash included). */
const escapeRegExp = (s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
/** A whole identifier: `\b` would treat `$` as a boundary, so look for identifier characters instead. */
const identifierPattern = (name) => new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`);
const unusedExports = [];
const testOnlyExports = [];
for (const f of files) {
  const pub = publicNames.get(f);
  for (const name of own.get(f)) {
    if (pub && (pub.has('*') || pub.has(name))) continue;
    const word = identifierPattern(name);
    const users = corpus.filter(([g, src]) => g !== f && word.test(src)).map(([g]) => rel(g));
    const inOwn = (text.get(f).match(new RegExp(word.source, 'g')) ?? []).length;
    if (users.length === 0) unusedExports.push(`${rel(f)}: ${name}${inOwn <= 1 ? ' (dead: not used in its own file either)' : ''}`);
    else if (users.every((u) => /\/test\/|^tests\//.test(u))) testOnlyExports.push(`${rel(f)}: ${name}`);
  }
}

// ---- report -----------------------------------------------------------------------------------

const result = {
  totals,
  largest: size.slice(0, 25),
  over500: size.filter((s) => s.lines > 500).length,
  duplication: {
    window: WINDOW,
    significantLines: sigTotal,
    duplicatedLines: dupTotal,
    percent: Math.round((dupTotal / sigTotal) * 1000) / 10,
    clones: clones.slice(0, 40),
    crossPackage: clones.filter((c) => c.crossPackage),
  },
  imports: {
    modules: files.length,
    edges: [...graph.values()].reduce((n, e) => n + e.length, 0),
    cycles: cycles(),
    mostImported: [...fanIn].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([f, n]) => ({ file: rel(f), importers: n })),
    dynamicImports,
    external: Object.fromEntries([...external].sort((a, b) => b[1] - a[1])),
  },
  exports: { unused: unusedExports, testOnly: testOnlyExports },
};

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const t = result;
  console.log(`## Size\n\n${PACKAGES.map((p) => `- ${p}: ${t.totals[p].lines} lines in ${t.totals[p].files} files`).join('\n')}\n- files over 500 lines: ${t.over500}\n`);
  console.log(t.largest.map((s) => `| ${s.file} | ${s.lines} |`).join('\n'));
  console.log(`\n## Duplication (≥ ${WINDOW} significant lines)\n\n${t.duplication.duplicatedLines} of ${t.duplication.significantLines} significant lines (${t.duplication.percent}%) are in a block that appears more than once.\n`);
  console.log(t.duplication.clones.map((c) => `| ${c.lines} | ${c.a} | ${c.b} | ${c.copies} |`).join('\n'));
  console.log(`\n## Imports\n\n${t.imports.modules} modules, ${t.imports.edges} edges, ${t.imports.cycles.length} cycles over static value imports.\n`);
  for (const c of t.imports.cycles) console.log(`- cycle: ${c.join(' ↔ ')}`);
  console.log('\nMost imported:');
  console.log(t.imports.mostImported.map((m) => `| ${m.file} | ${m.importers} |`).join('\n'));
  console.log(`\nDynamic imports: ${t.imports.dynamicImports.length}\nExternal: ${JSON.stringify(t.imports.external)}`);
  console.log(`\n## Exports\n\nUnused outside their file and not public: ${t.exports.unused.length}`);
  console.log(t.exports.unused.map((u) => `- ${u}`).join('\n'));
  console.log(`\nUsed only by tests: ${t.exports.testOnly.length}`);
  console.log(t.exports.testOnly.map((u) => `- ${u}`).join('\n'));
}
