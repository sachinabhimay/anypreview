#!/usr/bin/env node
/**
 * Lists every test (Playwright in tests/visual, Vitest in packages/core and packages/react) by file,
 * tags each one with the formats and viewer features its file name and title name, and checks the
 * test links in docs/testing/coverage.md. Used to build and re-check that map.
 *
 *   node scripts/coverage-map.mjs                 matrix: tests per format × feature, then per file
 *   node scripts/coverage-map.mjs --list          every test, one per line: kind, file, tags, title
 *   node scripts/coverage-map.mjs --grep print    only tests whose file or title contains the text (any case)
 *   node scripts/coverage-map.mjs --format pdf --feature search
 *   node scripts/coverage-map.mjs --json          everything as JSON
 *   node scripts/coverage-map.mjs --check         each [file › title](…) link in the doc names a real test
 *   node scripts/coverage-map.mjs --cache <dir>   reuse (or write) the raw listings in <dir> (listing is slow)
 *
 * Listing runs `playwright test --list` (no browser, no server) and `vitest list`; nothing is executed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const DOC = join(root, 'docs/testing/coverage.md');

/** Formats, matched against the spec file name and the test title (sample names, extensions, words). */
export const FORMATS = {
  pdf: /\bpdf\b|\.pdf\b|form\.pdf|acroform|pdf\.js/i,
  word: /\bword\b|docx|\.doc\b|\brtf\b|\bodt\b|textutil|review\.docx|tracked/i,
  excel: /xlsx|\bods\b|spreadsheet|\bsheet|workbook|\bcells?\b|\bcsv\b|\btsv\b|formula|name ?box|status bar|\bexcel/i,
  powerpoint: /pptx|\bodp\b|\bslides?\b|\bdeck\b|powerpoint|smartart/i,
  images: /\b(png|jpe?g|gif|bmp|svg|avif|heic|heif|tiff?|webp|emf|wmf)\b|picture|image|photo|metafile|\bscan\b/i,
  email: /\.eml\b|\bemail\b|message\.eml|\bmsg\b/i,
  archives: /\bzip\b|archive/i,
  notebooks: /ipynb|notebook/i,
  markdown: /\bmarkdown\b|\.md\b|readme/i,
  html: /\bhtml\b|page\.html/i,
  'json-xml': /\bjson\b|\bxml\b|feed\.xml/i,
  code: /\bcode\b|\.ts\b|\.py\b|app\.ts|script\.py|highlight|\.log\b|notes\.txt|\btext file/i,
  media: /\bwav\b|\bmp[34]\b|\baudio\b|\bvideo\b|\bmedia\b|tone\.wav/i,
};

/** Viewer features, matched the same way. A test can carry several. */
export const FEATURES = {
  open: /^(sample|feature|realworld) ·|opens?\b|renders?|lays? out|drawn|shows/i,
  robustness: /robustness|corrupt|hostile|invalid|fuzz|crash|bomb|adversarial|malformed|truncated|robust/i,
  password: /password|encrypt/i,
  navigate: /\bgoTo\b|\bpage jump|outline|thumbnail|bookmark|scroll|next and prev|navigat|go(es)? to|name box/i,
  position: /position|remember|restor/i,
  search: /search|find|match/i,
  zoom: /\bzoom|\bfit\b|rotat|\bturn(ed)?\b/i,
  print: /print|paper/i,
  extract: /extract|copied|copy|clipboard|\btext\b.*\border\b|collectText/i,
  citations: /citation|cite|quote|highlight(ed)? exactly|\bregions?\b|fromClaude|fromGemini|fromOpenAI|w3c|CIT-|\bC\d[A-Z]?\b/i,
  editing: /edit|typ(e|ing)|undo|redo|save|insert|delet|paste|accept|reject|annotation|signature|form (field|value)|fill|draft|autosave/i,
  keyboard: /keyboard|\bkeys?\b|Tab\b|Enter|Escape|F2|Ctrl|Cmd|Shift\+|arrow|shortcut/i,
  a11y: /\baxe\b|announce|accessib|aria|screen reader|\brole|focus|contrast|forced colors/i,
  theme: /\btheme|dark|light|forced colors/i,
  i18n: /locale|right-to-left|\brtl\b|language|translat|pseudo-locale|direction/i,
  large: /large|long|windowed|100,000|50,000|30,000|3,000|500 pages|200-slide|worker|range requests|remote/i,
  api: /headless|custom UI|controller|slots?\b|onLinkClick|toolbar can be laid|createMatchWorker|custom renderer|registry/i,
  errors: /error|fails?\b|failed|unsupported|can't|cannot|not found|banner|retry/i,
};

const exec = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** Raw listings, from the cache folder when given and present. */
function listings(cache) {
  const read = (name, make) => {
    const file = cache && join(cache, name);
    if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    const data = make();
    if (file) {
      mkdirSync(cache, { recursive: true });
      writeFileSync(file, JSON.stringify(data));
    }
    return data;
  };
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const pw = read('playwright.json', () => JSON.parse(exec(npx, ['playwright', 'test', '--list', '--reporter=json', '--project=chromium'], root)));
  const vitest = (pkg) =>
    read(`vitest-${pkg}.json`, () => {
      const out = join(root, 'test-results', `vitest-list-${pkg}.json`);
      mkdirSync(dirname(out), { recursive: true });
      exec(npx, ['vitest', 'list', `--json=${out}`], join(root, 'packages', pkg));
      return JSON.parse(readFileSync(out, 'utf8'));
    });
  return { pw, core: vitest('core'), react: vitest('react') };
}

/** Flatten Playwright's suites into tests with their describe path in the title. */
function playwrightTests(report) {
  const out = [];
  const walk = (suite, path, file) => {
    for (const spec of suite.specs ?? []) out.push({ kind: 'e2e', file: `tests/visual/${spec.file ?? file}`, line: spec.line, title: [...path, spec.title].join(' › '), tags: spec.tags ?? [] });
    for (const child of suite.suites ?? []) walk(child, child.file && !suite.file ? path : [...path, child.title], child.file ?? file);
  };
  for (const suite of report.suites ?? []) walk(suite, [], suite.file);
  return out;
}

function vitestTests(list) {
  return list.map((t) => ({ kind: 'unit', file: relative(root, t.file), line: t.location?.line, title: t.name, tags: [] }));
}

export function classify(test) {
  const name = test.file.split('/').pop().replace(/\.(spec|test)\.ts$/, '');
  const text = `${name.replaceAll('-', ' ')} ${test.title}`;
  const formats = Object.keys(FORMATS).filter((k) => FORMATS[k].test(text));
  const features = Object.keys(FEATURES).filter((k) => FEATURES[k].test(text));
  return { ...test, formats, features };
}

export function collect(cache) {
  const { pw, core, react } = listings(cache);
  return [...playwrightTests(pw), ...vitestTests(core), ...vitestTests(react)].map(classify);
}

/** `[file.spec.ts › fragment](…)` links in the doc: the file must hold a test whose title contains the fragment. */
export function checkDoc(tests, doc) {
  const problems = [];
  const re = /\[([\w.-]+\.(?:spec|test)\.ts) › ([^\]]+)\]\(([^)]+)\)/g;
  let count = 0;
  for (const m of doc.matchAll(re)) {
    count++;
    const [, file, fragment, href] = m;
    const inFile = tests.filter((t) => t.file.endsWith(`/${file}`));
    if (!inFile.length) problems.push(`no test file ${file}`);
    else if (!inFile.some((t) => t.title.toLowerCase().includes(fragment.toLowerCase().replaceAll('\\|', '|')))) problems.push(`${file}: no test title contains "${fragment}"`);
    if (!href.split('#')[0].endsWith(file)) problems.push(`${file}: link points at ${href}`);
  }
  return { count, problems };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv) {
  const tests = collect(arg(argv, '--cache'));
  if (argv.includes('--check')) {
    const { count, problems } = checkDoc(tests, readFileSync(DOC, 'utf8'));
    for (const p of problems) console.error(`coverage.md: ${p}`);
    console.log(`coverage.md: ${count} test links, ${problems.length} broken`);
    process.exitCode = problems.length ? 1 : 0;
    return;
  }
  // Plain text, any case: the argument is not turned into a regular expression.
  const grep = arg(argv, '--grep')?.toLowerCase();
  const format = arg(argv, '--format');
  const feature = arg(argv, '--feature');
  const shown = tests.filter((t) => (!grep || `${t.file} ${t.title}`.toLowerCase().includes(grep)) && (!format || t.formats.includes(format)) && (!feature || t.features.includes(feature)));
  if (argv.includes('--json')) return console.log(JSON.stringify(shown, null, 2));
  if (argv.includes('--list') || grep || format || feature) {
    for (const t of shown) console.log(`${t.kind}\t${t.file}:${t.line}\t[${[...t.formats, ...t.features].join(',')}]\t${t.title}`);
    console.log(`${shown.length} tests`);
    return;
  }
  // Matrix of e2e (unit) counts.
  const cell = (fo, fe) => {
    const hits = shown.filter((t) => t.formats.includes(fo) && t.features.includes(fe));
    const e2e = hits.filter((t) => t.kind === 'e2e').length;
    const unit = hits.length - e2e;
    return e2e || unit ? `${e2e}${unit ? `+${unit}u` : ''}` : '·';
  };
  const features = Object.keys(FEATURES);
  console.log(`| format | ${features.join(' | ')} |`);
  console.log(`|---|${features.map(() => '---').join('|')}|`);
  for (const fo of Object.keys(FORMATS)) console.log(`| ${fo} | ${features.map((fe) => cell(fo, fe)).join(' | ')} |`);
  console.log('\nTests per file:');
  const byFile = Map.groupBy(shown, (t) => t.file);
  for (const [file, list] of [...byFile].sort()) console.log(`${String(list.length).padStart(4)}  ${file}`);
  console.log(`\n${shown.filter((t) => t.kind === 'e2e').length} Playwright tests (per browser), ${shown.filter((t) => t.kind === 'unit').length} unit tests`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
