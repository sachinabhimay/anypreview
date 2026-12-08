// Runs the shell steps of .github/workflows/update-screenshots.yml outside GitHub, the way Actions
// runs them (bash -eo pipefail), against good and bad inputs and hand-made artifacts. The workflow
// itself can only run once merged; this checks its input checks, the artifact checks and the commit.
//   node --test scripts/update-screenshots.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const workflow = readFileSync(new URL('../.github/workflows/update-screenshots.yml', import.meta.url), 'utf8');

/** The `run: |` block of the step whose `id:` or `name:` is `step`, unindented. */
function runBlock(step) {
  const lines = workflow.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^\\s*(- )?(id|name): ${step.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(l));
  assert.ok(start >= 0, `step ${step} not found`);
  const run = lines.findIndex((l, i) => i > start && /^\s+run: \|$/.test(l));
  const indent = lines[run + 1].match(/^\s*/)[0].length;
  const body = [];
  for (const l of lines.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)[0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join('\n');
}

/** Runs a step in `cwd` with `env`; returns its status, output and what it wrote to $GITHUB_OUTPUT. */
function runStep(step, env, cwd) {
  const temp = mkdtempSync(join(tmpdir(), 'upd-shots-'));
  const out = join(temp, 'output');
  writeFileSync(out, '');
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', runBlock(step)], {
    cwd: cwd ?? temp,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, RUNNER_TEMP: temp, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: join(temp, 'summary'), ...env },
    encoding: 'utf8',
  });
  const outputs = Object.fromEntries(
    readFileSync(out, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  return { status: r.status, log: r.stdout + r.stderr, outputs, temp };
}

// BRANCH and REF_TYPE are github.ref_name and github.ref_type: the run is started on the branch.
const inputs = (over) => runStep('inputs', { BRANCH: 'feature/x', REF_TYPE: 'branch', SPECS: '', BROWSERS: 'chromium firefox webkit', DEFAULT_BRANCH: 'main', ...over });

test('inputs: a branch, specs and browsers are accepted and normalised', () => {
  const r = inputs({ SPECS: '  tests/visual/docx.spec.ts   pdf ', BROWSERS: 'webkit, chromium,webkit' });
  assert.equal(r.status, 0, r.log);
  assert.equal(r.outputs.browsers, '["webkit","chromium"]');
  assert.equal(r.outputs.specs, 'tests/visual/docx.spec.ts pdf');
  assert.equal(inputs({}).outputs.browsers, '["chromium","firefox","webkit"]');
});

test('inputs: main, the default branch and odd branch names are refused', () => {
  for (const BRANCH of ['main', 'trunk', '', '-f', 'a..b', 'a b', 'x;id', '$(id)', 'feature/', 'a.lock', '.hidden']) {
    const r = inputs({ BRANCH, DEFAULT_BRANCH: 'trunk' });
    assert.notEqual(r.status, 0, `accepted branch '${BRANCH}'`);
    assert.match(r.log, /::error::/);
  }
});

test('inputs: a run started on a tag is refused', () => {
  const r = inputs({ BRANCH: 'v1.0.0', REF_TYPE: 'tag' });
  assert.notEqual(r.status, 0);
  assert.match(r.log, /Run it on a branch/);
});

test('inputs: options, shell syntax and unknown browsers are refused', () => {
  for (const SPECS of ['--config=x.ts', 'a -g', 'a;b', '$(id)', 'a`b`', 'a|b', "a'b", 'a\nb']) assert.notEqual(inputs({ SPECS }).status, 0, `accepted specs ${JSON.stringify(SPECS)}`);
  for (const BROWSERS of ['', ' , ', 'chrome', 'chromium edge', 'chromium;id']) assert.notEqual(inputs({ BROWSERS }).status, 0, `accepted browsers '${BROWSERS}'`);
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'upd-shots-repo-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q', '-b', 'feature/x');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.invalid');
  mkdirSync(join(dir, 'tests/visual/__screenshots__/chromium/linux'), { recursive: true });
  writeFileSync(join(dir, 'tests/visual/__screenshots__/chromium/linux/old.png'), PNG);
  writeFileSync(join(dir, 'README.md'), 'x');
  git('add', '.');
  git('commit', '-qm', 'base');
  return { dir, git, sha: git('rev-parse', 'HEAD').trim() };
}
/** Puts files where the download step would (all artifacts merged), then runs the check-and-copy step. */
function copy(dir, files, browsers = '["chromium","webkit"]') {
  const temp = mkdtempSync(join(tmpdir(), 'upd-shots-art-'));
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(temp, 'baselines', path)), { recursive: true });
    if (data === 'symlink') symlinkSync('/etc/hosts', join(temp, 'baselines', path));
    else writeFileSync(join(temp, 'baselines', path), data);
  }
  const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', runBlock('Check and copy them into the branch')], {
    cwd: dir,
    env: { PATH: process.env.PATH, RUNNER_TEMP: temp, BROWSERS: browsers },
    encoding: 'utf8',
  });
  return { status: r.status, log: r.stdout + r.stderr, temp };
}

test('artifacts: changed baselines are copied, committed, and fast-forward pushed', () => {
  const { dir, git, sha } = repo();
  const c = copy(dir, {
    'tests/visual/__screenshots__/chromium/linux/old.png': Buffer.concat([PNG, Buffer.from([9])]),
    'tests/visual/__screenshots__/webkit/linux/sub/new-1.png': PNG,
  });
  assert.equal(c.status, 0, c.log);
  const env = { RUNNER_TEMP: c.temp, BRANCH: 'feature/x', SHA: sha, RUN_URL: 'https://example.invalid/run/1', BROWSERS: '["chromium","webkit"]', SPECS: 'docx' };
  const r = runStep('Commit', env, dir);
  assert.equal(r.status, 0, r.log);
  assert.equal(git('log', '-1', '--format=%s'), 'Update Linux screenshot baselines (chromium, webkit)\n');
  assert.match(git('log', '-1', '--format=%b'), /for [0-9a-f]{12} \(specs: docx\)\.\n\nRun: https:\/\/example\.invalid\/run\/1/);
  assert.deepEqual(git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), [
    'tests/visual/__screenshots__/chromium/linux/old.png',
    'tests/visual/__screenshots__/webkit/linux/sub/new-1.png',
  ]);
  assert.equal(git('show', '--format=%an', '-s', 'HEAD').trim(), 'github-actions[bot]');

  // Push: to a remote copy of the branch; refused (fast-forward only) once the branch has moved on.
  const remote = mkdtempSync(join(tmpdir(), 'upd-shots-remote-'));
  execFileSync('git', ['clone', '-q', '--bare', dir, remote]);
  execFileSync('git', ['--git-dir', remote, 'update-ref', 'refs/heads/feature/x', sha]);
  git('remote', 'add', 'origin', remote);
  const push = (s) => runStep('push', { BRANCH: 'feature/x', SHA: s, TOKEN: 'not-a-token', SERVER: 'https://example.invalid' }, dir);
  const ok = push(sha);
  if (ok.log.includes('base64: invalid')) return; // BSD base64 without -w (macOS): the push itself is exercised on Linux.
  assert.equal(ok.status, 0, ok.log);
  assert.equal(ok.outputs.pushed, 'true');
  assert.equal(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'refs/heads/feature/x'], { encoding: 'utf8' }), git('rev-parse', 'HEAD'));
  git('reset', '-q', '--hard', sha);
  git('commit', '-q', '--allow-empty', '-m', 'diverged');
  const moved = push(sha);
  assert.notEqual(moved.status, 0, 'a non-fast-forward push went through');
  assert.match(moved.log, /did it move since the run started/);
});

test('artifacts: nothing changed means no commit', () => {
  const { dir, git, sha } = repo();
  const c = copy(dir, {});
  assert.equal(c.status, 0, c.log);
  const r = runStep('Commit', { RUNNER_TEMP: c.temp, BRANCH: 'feature/x', SHA: sha, RUN_URL: 'u', BROWSERS: '["chromium"]', SPECS: '' }, dir);
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /nothing to commit/);
  assert.equal(git('rev-parse', 'HEAD').trim(), sha);
  const p = runStep('push', { BRANCH: 'feature/x', SHA: sha, TOKEN: 't', SERVER: 'https://example.invalid' }, dir);
  assert.equal(p.status, 0, p.log);
  assert.equal(p.outputs.pushed, 'false');
});

test('artifacts: anything but PNG baselines of the tested browsers is refused', () => {
  const bad = {
    'not a PNG': { 'tests/visual/__screenshots__/chromium/linux/a.png': 'hello' },
    'macOS baseline': { 'tests/visual/__screenshots__/chromium/darwin/a.png': PNG },
    'browser not tested': { 'tests/visual/__screenshots__/firefox/linux/a.png': PNG },
    'other file type': { 'tests/visual/__screenshots__/chromium/linux/a.txt': PNG },
    'outside the baselines': { 'packages/react/src/index.png': PNG },
    'workflow file': { '.github/workflows/ci.yml': 'x' },
    'dot-dot name': { 'tests/visual/__screenshots__/chromium/linux/..png': PNG },
    'odd characters': { 'tests/visual/__screenshots__/chromium/linux/a b.png': PNG },
    symlink: { 'tests/visual/__screenshots__/chromium/linux/a.png': 'symlink' },
  };
  for (const [what, files] of Object.entries(bad)) {
    const { dir, git } = repo();
    const c = copy(dir, files);
    assert.notEqual(c.status, 0, `accepted: ${what}`);
    assert.match(c.log, /::error::/, what);
    assert.equal(git('status', '--porcelain'), '', `${what}: the checkout was changed`);
    rmSync(dir, { recursive: true, force: true });
  }
});
