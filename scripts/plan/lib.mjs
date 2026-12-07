/**
 * The project plan: one Markdown file per item in `plan/items/`, with a small front matter block
 * (id, title, status, priority, …) and free text below. Pure functions here; the CLI is `cli.mjs`.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STATUSES = ['todo', 'in-progress', 'review', 'blocked', 'deferred', 'done'];
export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
export const SIZES = ['S', 'S-M', 'M', 'L', 'XL'];
/** Front matter keys, in the order they are written. */
export const FIELDS = ['id', 'title', 'status', 'priority', 'rank', 'size', 'area', 'depends', 'spec', 'owner', 'branch', 'pr', 'created', 'updated'];
const LISTS = new Set(['depends']);
const NUMBERS = new Set(['rank', 'pr']);
const ID = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*$/;

/** Read one item file: front matter between `---` lines, then the body. */
export function parseItem(text, file = '') {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) throw new Error(`${file}: missing front matter`);
  const item = { body: m[2] };
  for (const line of m[1].split('\n')) {
    if (!line.trim()) continue;
    const kv = /^([a-z]+):\s?(.*)$/.exec(line);
    if (!kv) throw new Error(`${file}: bad front matter line: ${line}`);
    const [, key, raw] = kv;
    const value = raw.trim();
    if (LISTS.has(key)) {
      const inner = /^\[(.*)\]$/.exec(value);
      item[key] = (inner ? inner[1] : value).split(',').map((s) => s.trim()).filter(Boolean);
    } else if (NUMBERS.has(key)) item[key] = value === '' ? undefined : Number(value);
    else item[key] = /^".*"$/.test(value) ? JSON.parse(value) : value;
  }
  item.depends ??= [];
  return item;
}

/** Write an item back, fields in a fixed order (empty ones left out). */
export function formatItem(item) {
  const lines = ['---'];
  for (const key of FIELDS) {
    const v = item[key];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
    const text = Array.isArray(v) ? `[${v.join(', ')}]` : String(v);
    lines.push(`${key}: ${/^[\s"[]|:\s|\s$/.test(text) && !Array.isArray(v) ? JSON.stringify(text) : text}`);
  }
  lines.push('---');
  const body = (item.body ?? '').replace(/^\n+/, '');
  return `${lines.join('\n')}\n${body ? `\n${body.replace(/\n*$/, '\n')}` : ''}`;
}

export function loadItems(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => ({ ...parseItem(readFileSync(join(dir, f), 'utf8'), f), file: f }));
}

export function saveItem(dir, item) {
  const file = item.file ?? `${item.id}.md`;
  writeFileSync(join(dir, file), formatItem(item));
}

/** Problems with the plan: bad fields, unknown or circular dependencies, unowned work. */
export function check(items) {
  const errors = [];
  const byId = new Map();
  for (const it of items) {
    const where = it.file ?? it.id;
    if (!it.id || !ID.test(it.id)) errors.push(`${where}: id "${it.id}" must be like X1, XE1 or PF-2`);
    else if (byId.has(it.id)) errors.push(`${where}: duplicate id ${it.id}`);
    else byId.set(it.id, it);
    if (it.file && it.id && it.file !== `${it.id}.md`) errors.push(`${where}: file name must be ${it.id}.md`);
    if (!it.title) errors.push(`${where}: title missing`);
    if (!STATUSES.includes(it.status)) errors.push(`${where}: status "${it.status}" must be one of ${STATUSES.join(', ')}`);
    if (!PRIORITIES.includes(it.priority)) errors.push(`${where}: priority "${it.priority}" must be one of ${PRIORITIES.join(', ')}`);
    if (it.size && !SIZES.includes(it.size)) errors.push(`${where}: size "${it.size}" must be one of ${SIZES.join(', ')}`);
    if (!it.area) errors.push(`${where}: area missing`);
    if ((it.status === 'in-progress' || it.status === 'review') && !it.owner) errors.push(`${where}: ${it.status} needs an owner`);
    if (it.status === 'review' && !it.pr) errors.push(`${where}: review needs a pr`);
    for (const k of ['rank', 'pr']) if (it[k] !== undefined && !Number.isFinite(it[k])) errors.push(`${where}: ${k} must be a number`);
  }
  for (const it of items) for (const d of it.depends ?? []) if (!byId.has(d)) errors.push(`${it.file ?? it.id}: depends on unknown ${d}`);
  // Dependency cycles.
  const state = new Map();
  const visit = (id, path) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') {
      errors.push(`dependency cycle: ${[...path, id].join(' → ')}`);
      return;
    }
    state.set(id, 'open');
    for (const d of byId.get(id)?.depends ?? []) if (byId.has(d)) visit(d, [...path, id]);
    state.set(id, 'done');
  };
  for (const id of byId.keys()) visit(id, []);
  return errors;
}

const order = (a, b) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || (a.rank ?? 999) - (b.rank ?? 999) || a.id.localeCompare(b.id, 'en', { numeric: true });

export const sortItems = (items) => [...items].sort(order);

/** Dependencies of an item that are not done yet. */
export function waitingOn(item, items) {
  const done = new Set(items.filter((i) => i.status === 'done').map((i) => i.id));
  return (item.depends ?? []).filter((d) => !done.has(d));
}

/** Items that can be started now, best first: to do, unowned, every dependency done. */
export function nextItems(items, { count = 3, area } = {}) {
  return sortItems(items.filter((i) => i.status === 'todo' && !i.owner && (!area || i.area === area) && !waitingOn(i, items).length)).slice(0, count);
}

/** Text for a Markdown table cell: backslashes and pipes escaped, line breaks flattened. */
const cell = (s) => String(s ?? '').replace(/[\\|]/g, '\\$&').replace(/\s*\n\s*/g, ' ');

/** A Markdown board: work in flight, what can start next, what waits, and counts. */
export function board(items, { done = 10 } = {}) {
  const sorted = sortItems(items);
  const row = (i) => `| ${i.id} | ${cell(i.title)} | ${i.priority} | ${i.size ?? ''} | ${i.area} | ${[i.owner, i.pr ? `#${i.pr}` : ''].filter(Boolean).join(' ')} |`;
  const table = (title, list) =>
    list.length ? [`### ${title} (${list.length})`, '', '| Id | Title | Priority | Size | Area | Owner / PR |', '| --- | --- | --- | --- | --- | --- |', ...list.map(row), ''] : [];
  const ready = nextItems(items, { count: Infinity });
  const waiting = sorted.filter((i) => i.status === 'todo' && !ready.includes(i));
  const counts = STATUSES.map((s) => `${s}: ${items.filter((i) => i.status === s).length}`).join(' · ');
  return [
    `**${items.length} items** — ${counts}`,
    '',
    ...table('In progress', sorted.filter((i) => i.status === 'in-progress')),
    ...table('In review', sorted.filter((i) => i.status === 'review')),
    ...table('Blocked', sorted.filter((i) => i.status === 'blocked')),
    ...table('Ready to start', ready),
    ...table('Waiting on other items', waiting),
    ...table(`Recently done (last ${done})`, items.filter((i) => i.status === 'done').sort((a, b) => String(b.updated).localeCompare(String(a.updated))).slice(0, done)),
  ].join('\n');
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Append a dated line to the item's "## Log" section (created when missing). */
export function addLog(item, message, date = today()) {
  const line = `- ${date}: ${message}`;
  const body = item.body ?? '';
  if (/^## Log$/m.test(body)) item.body = body.replace(/(^## Log\n(?:\n)?(?:- .*\n?)*)/m, (s) => `${s.replace(/\n*$/, '\n')}${line}\n`);
  else item.body = `${body.replace(/\n*$/, '')}\n\n## Log\n\n${line}\n`.replace(/^\n+/, '');
  return item;
}
