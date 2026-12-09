import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addLog,
  archivable,
  board,
  byMonth,
  check,
  doneDate,
  formatArchive,
  formatItem,
  itemPrs,
  loadAllItems,
  mergeArchive,
  nextItems,
  parseArchive,
  parseItem,
  startOfMonth,
  summary,
  toArchived,
  waitingOn,
} from './lib.mjs';

const item = (id, extra = {}) => ({ id, title: `Item ${id}`, status: 'todo', priority: 'P1', area: 'excel', depends: [], file: `${id}.md`, body: '', ...extra });

test('reads and writes an item without changing it', () => {
  const text = '---\nid: X1\ntitle: "Text overflow: as in Excel"\nstatus: todo\npriority: P0\nrank: 1\nsize: M\narea: excel\ndepends: [T1, C0]\nspec: docs/specs/excel.spec.md\n---\n\nBody text.\n';
  const it = parseItem(text, 'X1.md');
  assert.equal(it.title, 'Text overflow: as in Excel');
  assert.deepEqual(it.depends, ['T1', 'C0']);
  assert.equal(it.rank, 1);
  assert.equal(formatItem(it), text);
});

test('keeps quotes and colons in titles', () => {
  const it = { id: 'T3', title: 'Fix the flaky "keyboard: Tab" test', status: 'todo', priority: 'P0', area: 'testing', depends: [], body: '' };
  assert.equal(parseItem(formatItem(it)).title, it.title);
});

test('rejects a file without front matter', () => {
  assert.throws(() => parseItem('no front matter', 'A.md'), /missing front matter/);
});

test('check finds bad fields, unknown and circular dependencies', () => {
  const errors = check([
    item('A', { depends: ['B'] }),
    item('B', { depends: ['A'] }),
    item('C', { status: 'doing', depends: ['Z'] }),
    item('D', { status: 'in-progress' }),
    item('E', { status: 'review', owner: 'me' }),
    item('A', {}),
  ]);
  assert.ok(errors.some((e) => e.includes('duplicate id A')));
  assert.ok(errors.some((e) => e.startsWith('dependency cycle')));
  assert.ok(errors.some((e) => e.includes('status "doing"')));
  assert.ok(errors.some((e) => e.includes('unknown Z')));
  assert.ok(errors.some((e) => e.includes('D.md: in-progress needs an owner')));
  assert.ok(errors.some((e) => e.includes('E.md: review needs a pr')));
  assert.deepEqual(check([item('A'), item('B', { depends: ['A'] })]), []);
});

test('next picks unowned to-do items whose dependencies are done, by priority then rank', () => {
  const items = [
    item('C0', { priority: 'P0', rank: 2 }),
    item('X1', { priority: 'P0', rank: 1 }),
    item('C1', { priority: 'P0', depends: ['C0'] }),
    item('T2', { priority: 'P0', owner: 'someone', status: 'in-progress' }),
    item('X2', { priority: 'P2' }),
    item('T1', { priority: 'P1', depends: ['D'] }),
    item('D', { status: 'done' }),
  ];
  assert.deepEqual(nextItems(items).map((i) => i.id), ['X1', 'C0', 'T1']);
  assert.deepEqual(nextItems(items, { count: 10 }).map((i) => i.id), ['X1', 'C0', 'T1', 'X2']);
});

test('log lines go under one Log heading', () => {
  const it = item('A', { body: 'Text.\n' });
  addLog(it, 'claimed by s1', '2026-12-07');
  addLog(it, 'in review (#30)', '2026-12-08');
  assert.equal(it.body, 'Text.\n\n## Log\n\n- 2026-12-07: claimed by s1\n- 2026-12-08: in review (#30)\n');
});

test('board shows work in flight and what is ready', () => {
  const md = board([item('A', { status: 'in-progress', owner: 's1' }), item('B'), item('C', { depends: ['A'] })]);
  assert.match(md, /### In progress \(1\)/);
  assert.match(md, /### Ready to start \(1\)\n[\s\S]*\| B \|/);
  assert.match(md, /### Waiting on other items \(1\)/);
});

test('board escapes backslashes and pipes in titles', () => {
  const md = board([item('A', { title: 'a | b \\ c\nd' })]);
  assert.ok(md.includes('| a \\| b \\\\ c d |'));
});

// ---- archive ---------------------------------------------------------------------------------

const doneItem = (id, date, extra = {}) =>
  item(id, { status: 'done', owner: 'me', pr: 30, updated: date, body: `What ${id} was.\nSecond line.\n\nMore detail.\n\n## Log\n\n- ${date}: claimed by me\n- ${date}: in review (#29)\n- ${date}: done (#30)\n`, ...extra });

test('done date, PRs and summary come from the item', () => {
  const it = doneItem('A', '2026-11-20', { updated: '2026-12-02' });
  assert.equal(doneDate(it), '2026-11-20');
  assert.equal(doneDate(item('B', { updated: '2026-11-03' })), '2026-11-03');
  assert.deepEqual(itemPrs(it), [29, 30]);
  assert.equal(summary(it.body), 'What A was. Second line.');
  assert.equal(summary('## Notes\n\nFirst.\n'), 'First.');
  assert.equal(summary('## Log\n\n- 2026-12-01: done\n'), '');
  assert.equal(startOfMonth('2026-12-10'), '2026-12-01');
});

test('archivable takes done items finished before the date', () => {
  const items = [doneItem('A', '2026-11-30'), doneItem('B', '2026-12-01'), item('C', { updated: '2026-11-01' })];
  assert.deepEqual(archivable(items, '2026-12-01').map((i) => i.id), ['A']);
});

test('an archive section round-trips, with a link to the last commit', () => {
  const a = toArchived(doneItem('X1', '2026-11-20', { title: 'Overflow: as in Excel', size: 'M' }), { commit: 'abcdef0123456789', repoUrl: 'https://github.com/o/r.git' });
  assert.equal(a.commitUrl, 'https://github.com/o/r/commit/abcdef0123456789');
  const text = formatArchive('2026-11', [a]);
  assert.match(text, /^## X1: Overflow: as in Excel\n\n- area: excel\n- priority: P1\n- size: M\n- prs: #29, #30\n- done: 2026-11-20\n- owner: me\n- commit: \[abcdef0\]\(https:\/\/github.com\/o\/r\/commit\/abcdef0123456789\)\n\nWhat X1 was. Second line.\n/m);
  const [back] = parseArchive(text, 'archive/2026-11.md');
  assert.equal(back.title, 'Overflow: as in Excel');
  assert.equal(back.archived, '2026-11');
  assert.equal(back.pr, 30);
  assert.equal(formatArchive('2026-11', [back]), text);
});

test('merging into a month is sorted by id and idempotent', () => {
  const [a, b, c] = ['X10', 'X2', 'A1'].map((id) => toArchived(doneItem(id, '2026-11-05')));
  const once = formatArchive('2026-11', mergeArchive([a], [b, c]));
  const parsed = parseArchive(once, 'archive/2026-11.md');
  assert.deepEqual(parsed.map((x) => x.id), ['A1', 'X2', 'X10']);
  assert.equal(formatArchive('2026-11', mergeArchive(parsed, [b])), once);
  assert.deepEqual([...byMonth([a, toArchived(doneItem('Z', '2026-10-31'))]).keys()], ['2026-11', '2026-10']);
});

test('archived ids satisfy dependencies and cannot be reused', () => {
  const archived = [{ ...toArchived(doneItem('A', '2026-11-01')), file: 'archive/2026-11.md' }];
  const items = [item('B', { depends: ['A'] })];
  assert.deepEqual(check(items, archived), []);
  assert.ok(check(items).some((e) => e.includes('unknown A')));
  assert.deepEqual(waitingOn(items[0], items, archived), []);
  assert.deepEqual(nextItems(items, { archived }).map((i) => i.id), ['B']);
  assert.match(board(items, { archived }), /### Ready to start \(1\)/);
  assert.ok(check([...items, item('A')], archived).some((e) => e.includes('id A is already used by an archived item (archive/2026-11.md)')));
  assert.ok(check(items, [...archived, { ...archived[0], file: 'archive/2026-12.md' }]).some((e) => e.includes('archived twice')));
});

test('the CLI archives, then show, list, check, add and claim know the archived ids', () => {
  const root = mkdtempSync(join(tmpdir(), 'plan-'));
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    cpSync(import.meta.dirname, join(root, 'scripts', 'plan'), { recursive: true });
    const items = join(root, 'plan', 'items');
    mkdirSync(items, { recursive: true });
    const write = (it) => writeFileSync(join(items, `${it.id}.md`), formatItem(it));
    [doneItem('A', '2026-11-20'), doneItem('B', '2026-10-02'), doneItem('C', '2026-12-03'), item('D', { depends: ['A'] })].forEach((it) => write({ ...it, file: undefined }));
    const plan = (...args) => execFileSync(process.execPath, [join(root, 'scripts', 'plan', 'cli.mjs'), ...args], { encoding: 'utf8', stdio: 'pipe' });
    const fails = (message, ...args) => assert.throws(() => plan(...args), (e) => e.status === 1 && message.test(e.stderr));

    assert.match(plan('archive', '--before', '2026-12-01', '--dry-run'), /Would archive 2 done item/);
    assert.equal(existsSync(join(root, 'plan', 'archive')), false);
    assert.match(plan('archive', '--before', '2026-12-01'), /Archived 2 done item/);
    assert.deepEqual(readdirSync(join(root, 'plan', 'archive')), ['2026-10.md', '2026-11.md']);
    assert.deepEqual(readdirSync(items).sort(), ['C.md', 'D.md']);
    const nov = readFileSync(join(root, 'plan', 'archive', '2026-11.md'), 'utf8');
    assert.match(plan('archive', '--before', '2026-12-01'), /Nothing to archive/);
    assert.equal(readFileSync(join(root, 'plan', 'archive', '2026-11.md'), 'utf8'), nov);

    assert.match(plan('check'), /Plan OK: 2 items, 2 archived/);
    assert.match(plan('show', 'a'), /## A: Item A[\s\S]*What A was/);
    assert.match(plan('list', '--all'), /^A .*done.*archived 2026-11/m);
    assert.doesNotMatch(plan('list'), /^A /m);
    assert.match(plan('next'), /^D /m);
    fails(/A exists already: it is done and archived in plan\/archive\/2026-11.md/, 'add', 'A', '--title', 'Clash', '--area', 'x');
    fails(/A is done and archived/, 'claim', 'A', '--owner', 'me');
    fails(/--before needs a date/, 'archive', '--before', '2026-13-45');
    assert.equal(loadAllItems(join(root, 'plan')).length, 4);

    // A later run adds to an existing month and keeps it sorted.
    write({ ...doneItem('AA', '2026-11-25'), file: undefined });
    plan('archive', '--before', '2026-12-01');
    assert.deepEqual(parseArchive(readFileSync(join(root, 'plan', 'archive', '2026-11.md'), 'utf8'), 'archive/2026-11.md').map((x) => x.id), ['A', 'AA']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
