import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLog, board, check, formatItem, nextItems, parseItem } from './lib.mjs';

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
