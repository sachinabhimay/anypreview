/**
 * XE1H: proves that workbooks edited by AnyPreview open cleanly in spreadsheet applications.
 *
 *   npm run build -w @anypreview/core && npm run corpus:fetch
 *   node tests/xlsx-verify/run.ts [--out dir] [--soffice path | --no-soffice] [--validator path/to/OoxmlValidate.dll]
 *
 * 1. Applies the edit matrix (cases.ts) to the corpus workbooks and to built workbooks, and saves each
 *    result under <out>/files/<workbook>/<scenario>.xlsx (the originals under <out>/originals/).
 * 2. Checks every saved package for what Excel repairs (ooxml-check.ts).
 * 3. Opens each one in LibreOffice headless, converts it back to XLSX, and checks that LibreOffice said
 *    nothing but "convert …" and that every cell value survived.
 * 4. Validates every package against the ECMA-376 schemas with the Open XML SDK (validator/).
 *
 * Problems already in an original file are not counted against its edits. Known problems, filed as
 * plan items, are listed in known-issues.ts and reported without failing the run.
 * Writes <out>/report.json and <out>/summary.md (also to $GITHUB_STEP_SUMMARY); exits 1 on a failure.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allCells, decryptOffice, parseXlsx, type Cell, type Workbook } from '@anypreview/core';
import { createEditSession, openXlsxForEditing, XlsxEditError } from '@anypreview/core/edit';
import { frozenWorkbook, planFor, reportWorkbook, runScenario, tablesWorkbook, type CaseResult, type Library, type Source } from './cases.ts';
import { KNOWN_ISSUES, knownIssue } from './known-issues.ts';
import { checkXlsx, type Problem } from './ooxml-check.ts';
import { titlesWorkbook } from '../visual/fixtures/xlsx.ts';
import { strFromU8, unzipSync } from 'fflate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// ---- arguments ----

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = resolve(option('--out') ?? join(root, 'test-results/xlsx-verify'));
const sofficePath = args.includes('--no-soffice') ? undefined : (option('--soffice') ?? findOnPath(['soffice', 'libreoffice']));
const validatorPath = option('--validator');
const requireTools = args.includes('--require-tools');

function findOnPath(names: string[]): string | undefined {
  for (const dir of (process.env.PATH ?? '').split(':')) for (const n of names) if (existsSync(join(dir, n))) return join(dir, n);
  return undefined;
}

if (requireTools && (!sofficePath || !validatorPath)) {
  console.error(`--require-tools: ${!sofficePath ? 'LibreOffice (soffice) not found' : ''}${!sofficePath && !validatorPath ? '; ' : ''}${!validatorPath ? 'no --validator given' : ''}`);
  process.exit(2);
}

// ---- the workbooks ----

async function sources(): Promise<Source[]> {
  const list: Source[] = [
    { name: 'built-report', bytes: reportWorkbook() },
    { name: 'built-tables', bytes: tablesWorkbook() },
    { name: 'built-frozen', bytes: frozenWorkbook() },
    { name: 'built-titles', bytes: titlesWorkbook() },
  ];
  // The demo's samples (plain JavaScript modules).
  const demo = (file: string) => pathToFileURL(join(root, 'apps/demo/scripts', file)).href;
  const { buildSampleXlsx } = (await import(demo('xlsx-sample.mjs'))) as { buildSampleXlsx: () => Uint8Array };
  const { buildTablesXlsx } = (await import(demo('tables-sample.mjs'))) as { buildTablesXlsx: () => Uint8Array };
  list.push({ name: 'demo-sample', bytes: buildSampleXlsx() }, { name: 'demo-tables', bytes: buildTablesXlsx() });

  const manifest = JSON.parse(readFileSync(join(root, 'corpus/manifest.json'), 'utf8')) as { files: Array<{ file: string; format: string; password?: string }> };
  let missing = 0;
  for (const f of manifest.files) {
    if (f.format !== 'xlsx') continue;
    const path = join(root, 'corpus/files', f.file);
    if (!existsSync(path)) {
      missing++;
      continue;
    }
    let bytes: Uint8Array = new Uint8Array(readFileSync(path));
    if (f.password) bytes = await decryptOffice(bytes, f.password);
    list.push({ name: `corpus-${f.file.replace(/\.xlsx$/, '').replace(/[^\w.-]+/g, '-')}`, bytes });
  }
  if (missing) console.warn(`${missing} corpus workbooks are not downloaded (npm run corpus:fetch)`);
  return list;
}

// ---- LibreOffice ----

interface LoResult {
  /** Lines LibreOffice printed other than "convert …" (and known harmless noise). */
  messages: string[];
  converted: Set<string>;
}

/** Harmless output of a headless LibreOffice without Java. */
const LO_NOISE = /javaldx|^\s*$|failed to read path from javaldx/;

function libreOffice(files: string[], outDir: string, profile: string): LoResult {
  mkdirSync(outDir, { recursive: true });
  const res = spawnSync(
    sofficePath!,
    ['--headless', '--norestore', '--nolockcheck', `-env:UserInstallation=${pathToFileURL(profile).href}`, '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', outDir, ...files],
    { encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const messages: string[] = [];
  if (res.error) messages.push(`LibreOffice did not run: ${res.error.message}`);
  if (res.status) messages.push(`LibreOffice exited with ${res.status}`);
  for (const line of `${res.stdout ?? ''}\n${res.stderr ?? ''}`.split('\n')) {
    if (/^convert .* -> .* using filter/.test(line) || LO_NOISE.test(line)) continue;
    messages.push(line.trim());
  }
  const converted = new Set(existsSync(outDir) ? readdirSync(outDir) : []);
  return { messages, converted };
}

// ---- comparing cells ----

const sameNumber = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/**
 * Sheets that hold a pivot table. LibreOffice rebuilds pivot tables from their cache when it saves,
 * so the cells it writes there say nothing about our file; they are not compared.
 */
function pivotSheets(bytes: Uint8Array): Set<string> {
  const files = unzipSync(bytes);
  const text = (path: string) => (files[path] ? strFromU8(files[path]) : '');
  const wbRels = new Map([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/\bId="([^"]*)"/.exec(m[0])?.[1], /\bTarget="([^"]*)"/.exec(m[0])?.[1]]));
  const out = new Set<string>();
  for (const m of text('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[0])?.[1];
    const target = wbRels.get(/\b[\w]+:id="([^"]*)"/.exec(m[0])?.[1]);
    if (!name || !target) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const rels = text(path.replace(/([^/]+)$/, '_rels/$1.rels'));
    if (/relationships\/pivotTable"/.test(rels)) out.add(name.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  }
  return out;
}

/** Differences in cell values between our saved file and LibreOffice's copy of it (at most `max`). */
function compareCells(ours: Workbook, theirs: Workbook, max = 10, skip: Set<string> = new Set()): string[] {
  const diffs: string[] = [];
  const add = (s: string) => diffs.length < max && diffs.push(s);
  const plain = (c: Cell) => c.formula === undefined && c.value !== '';
  for (const sheet of ours.sheets) {
    if (sheet.isChartSheet || skip.has(sheet.name)) continue;
    const other = theirs.sheets.find((s) => s.name === sheet.name);
    if (!other) {
      add(`sheet ${sheet.name} is missing`);
      continue;
    }
    const theirCells = new Map<string, Cell>();
    for (const [r, c, cell] of allCells(other.cells)) theirCells.set(`${r},${c}`, cell);
    for (const [r, c, cell] of allCells(sheet.cells)) {
      const k = `${r},${c}`;
      const t = theirCells.get(k);
      theirCells.delete(k);
      const at = `${sheet.name}!R${r + 1}C${c + 1}`;
      if (cell.formula !== undefined) {
        // LibreOffice may store a formula that only says #REF! as its value.
        if (t?.formula === undefined && !cell.formula.includes('#REF!')) add(`${at}: formula =${cell.formula} lost`);
        continue;
      }
      if (!plain(cell)) continue;
      if (!t) {
        add(`${at}: ${JSON.stringify(cell.value)} lost`);
        continue;
      }
      // LibreOffice may write a boolean as 1 or 0 with a TRUE/FALSE number format.
      const num = (v: Cell['value']) => (typeof v === 'boolean' ? Number(v) : v);
      const a = num(cell.value);
      const b = num(t.value);
      const ok = typeof a === 'number' && typeof b === 'number' ? sameNumber(a, b) : a === b || (cell.type === 'error' && t.type === 'error');
      if (!ok) add(`${at}: ${JSON.stringify(cell.value)} became ${JSON.stringify(t.value)}`);
    }
    for (const [k, t] of theirCells) if (plain(t)) add(`${sheet.name} ${k}: LibreOffice has ${JSON.stringify(t.value)} where we have nothing`);
  }
  return diffs;
}

// ---- the Open XML SDK validator ----

interface ValidatorError {
  id: string;
  type: string;
  description: string;
  part?: string;
  path?: string;
}
type ValidatorResult = { file: string; errors?: ValidatorError[]; exception?: string };

function validate(dir: string, json: string): Map<string, ValidatorResult> {
  const res = spawnSync('dotnet', [validatorPath!, dir, json], { encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`the validator failed: ${res.error?.message ?? ''}${res.stderr}${res.stdout}`);
  const list = JSON.parse(readFileSync(json, 'utf8')) as ValidatorResult[];
  return new Map(list.map((r) => [r.file, r]));
}

/** A validator error's identity, without the numbers that change when cells move. */
const errorKey = (e: ValidatorError) => `${e.part ?? ''}|${e.id}|${e.description.replace(/\d+/g, '#')}`;

// ---- the run ----

interface FileReport {
  source: string;
  scenario: string;
  refused: string[];
  failures: string[];
  known: string[];
}

async function main() {
  rmSync(out, { recursive: true, force: true });
  const lib: Library = { core: { parseXlsx }, edit: { openXlsxForEditing, createEditSession, XlsxEditError } };
  const reports: FileReport[] = [];
  const sourceFailures: string[] = [];
  const notes: string[] = [];
  const knownUsed = new Set<string>();
  const baseline = new Map<string, Set<string>>();
  const list = await sources();
  const t0 = Date.now();
  let files = 0;

  const report = (r: FileReport, problem: Problem | string) => {
    const p = typeof problem === 'string' ? { part: '', message: problem } : problem;
    const known = knownIssue(p);
    const text = p.part ? `${p.part}: ${p.message}` : p.message;
    if (known) {
      knownUsed.add(known.item + known.message.source);
      r.known.push(`${text} (${known.item})`);
    } else r.failures.push(text);
  };

  // 1–2. Edit, save, and check each package.
  const results: Array<{ source: Source; result: CaseResult; report: FileReport }> = [];
  for (const source of list) {
    mkdirSync(join(out, 'originals'), { recursive: true });
    writeFileSync(join(out, 'originals', `${source.name}.xlsx`), source.bytes);
    baseline.set(source.name, new Set(checkXlsx(source.bytes).map((p) => `${p.part}: ${p.message}`)));
    const { scenarios, error } = planFor(lib, source);
    if (error) sourceFailures.push(`${source.name}: ${error}`);
    for (const scenario of scenarios) {
      const result = await runScenario(lib, source, scenario);
      const r: FileReport = { source: source.name, scenario: scenario.name, refused: result.refused, failures: [], known: [] };
      reports.push(r);
      if (result.error) report(r, `exception: ${result.error}`);
      if (!result.saved) continue;
      files++;
      const dir = join(out, 'files', source.name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${scenario.name}.xlsx`), result.saved);
      const before = baseline.get(source.name)!;
      for (const p of checkXlsx(result.saved)) if (!before.has(`${p.part}: ${p.message}`)) report(r, p);
      try {
        parseXlsx(result.saved);
      } catch (e) {
        report(r, `@anypreview/core cannot read it back: ${(e as Error).message}`);
      }
      results.push({ source, result, report: r });
    }
  }
  console.log(`saved ${files} files from ${list.length} workbooks in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

  // 3. LibreOffice.
  let loNote = 'not run (no soffice)';
  if (sofficePath) {
    const t1 = Date.now();
    const profile = join(out, 'lo-profile');
    const loOriginals = libreOffice(
      list.map((s) => join(out, 'originals', `${s.name}.xlsx`)),
      join(out, 'lo', '_originals'),
      profile,
    );
    for (const source of list) {
      const mine = results.filter((x) => x.source === source);
      if (!mine.length) continue;
      if (!loOriginals.converted.has(`${source.name}.xlsx`)) {
        sourceFailures.push(`${source.name}: LibreOffice cannot open the original, so its edits were not checked there`);
        continue;
      }
      const theirOriginal = parseXlsx(new Uint8Array(readFileSync(join(out, 'lo', '_originals', `${source.name}.xlsx`))));
      const pivots = pivotSheets(source.bytes);
      if (pivots.size) notes.push(`${source.name}: sheets with pivot tables (${[...pivots].join(', ')}) are not compared after LibreOffice, which rebuilds pivot tables`);
      const originalDiffs = new Set(compareCells(parseXlsx(source.bytes), theirOriginal, 1000, pivots).map((d) => d.replace(/R\d+C\d+|\d+,\d+/g, '#')));
      const lo = libreOffice(
        mine.map((x) => join(out, 'files', source.name, `${x.result.scenario}.xlsx`)),
        join(out, 'lo', source.name),
        profile,
      );
      for (const m of lo.messages) sourceFailures.push(`${source.name}: LibreOffice said: ${m}`);
      for (const { result, report: r } of mine) {
        const name = `${result.scenario}.xlsx`;
        if (!lo.converted.has(name)) {
          report(r, 'LibreOffice could not open or convert it');
          continue;
        }
        const theirs = parseXlsx(new Uint8Array(readFileSync(join(out, 'lo', source.name, name))));
        // Differences LibreOffice already has with the original file are about LibreOffice, not the edit.
        for (const d of compareCells(parseXlsx(result.saved!), theirs, 10, pivots)) if (!originalDiffs.has(d.replace(/R\d+C\d+|\d+,\d+/g, '#'))) report(r, `after a LibreOffice round trip: ${d}`);
      }
    }
    loNote = `${((Date.now() - t1) / 1000).toFixed(1)} s`;
    rmSync(profile, { recursive: true, force: true });
  }

  // 4. The Open XML SDK validator.
  let validatorNote = 'not run (no --validator)';
  if (validatorPath) {
    const t2 = Date.now();
    const originals = validate(join(out, 'originals'), join(out, 'validator-originals.json'));
    const saved = validate(join(out, 'files'), join(out, 'validator-files.json'));
    for (const { source, result, report: r } of results) {
      const before = originals.get(`${source.name}.xlsx`);
      const known = new Set((before?.errors ?? []).map(errorKey));
      const mine = saved.get(`${source.name}/${result.scenario}.xlsx`);
      if (!mine) report(r, 'the validator did not see it');
      else if (mine.exception && !before?.exception) report(r, `the Open XML SDK cannot open it: ${mine.exception}`);
      for (const e of mine?.errors ?? []) if (!known.has(errorKey(e))) report(r, { part: e.part ?? '', message: `schema: ${e.description}${e.path ? ` (${e.path})` : ''} [${e.id}]` });
    }
    validatorNote = `${((Date.now() - t2) / 1000).toFixed(1)} s`;
  }

  // ---- the report ----
  const failed = reports.filter((r) => r.failures.length);
  const knownHit = reports.filter((r) => r.known.length);
  const refused = reports.reduce((n, r) => n + r.refused.length, 0);
  const stale = KNOWN_ISSUES.filter((k) => !knownUsed.has(k.item + k.message.source));
  const lines = [
    '## Edited workbooks in LibreOffice and the OOXML schemas (XE1H)',
    '',
    `| Workbooks | Scenarios | Saved files | Failing | Known issues | Refused edits | LibreOffice | Schema validator |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- |`,
    `| ${list.length} | ${reports.length} | ${files} | ${failed.length} | ${knownHit.length} | ${refused} | ${loNote} | ${validatorNote} |`,
    '',
  ];
  if (sourceFailures.length) lines.push('### Workbook-level problems', '', ...sourceFailures.map((s) => `- ${s}`), '');
  if (failed.length) {
    lines.push('### Failures', '');
    for (const r of failed.slice(0, 60)) lines.push(`- **${r.source} / ${r.scenario}**`, ...r.failures.slice(0, 8).map((f) => `  - ${f.split('\n')[0]}`));
    if (failed.length > 60) lines.push(`- … and ${failed.length - 60} more (report.json)`);
    lines.push('');
  }
  if (knownHit.length) {
    lines.push('### Known issues (not failing)', '');
    const counts = new Map<string, number>();
    for (const r of knownHit) for (const k of r.known) counts.set(k.replace(/^[^:]+: /, ''), (counts.get(k.replace(/^[^:]+: /, '')) ?? 0) + 1);
    for (const [k, n] of [...counts].slice(0, 30)) lines.push(`- ${k} × ${n}`);
    lines.push('');
  }
  if (notes.length) lines.push('### Notes', '', ...notes.map((s) => `- ${s}`), '');
  if (stale.length) lines.push('### Known issues that no longer happen (remove them from known-issues.ts)', '', ...stale.map((k) => `- ${k.item}: ${k.message.source}`), '');
  const summary = lines.join('\n');
  writeFileSync(join(out, 'summary.md'), summary);
  writeFileSync(join(out, 'report.json'), JSON.stringify({ sourceFailures, reports }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  console.log(summary);
  console.log(`files and report: ${out}`);
  if (failed.length || sourceFailures.length) process.exitCode = 1;
}

await main();
