/**
 * The project plan: one Markdown file per item in `plan/items/`, with a small front matter block
 * (id, title, status, priority, …) and free text below. Pure functions here; the CLI is `cli.mjs`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    lines.push(`${key}: ${/(?:^[\s"[])|:\s|(?:\s$)/.test(text) && !Array.isArray(v) ? JSON.stringify(text) : text}`);
  }
  lines.push('---');
  const body = (item.body ?? '').replace(/^\n+/, '');
  return `${lines.join('\n')}\n${body ? `\n${body.replace(/\n*$/, '\n')}` : ''}`;
}

/** File names in UTF-16 code-unit order, as `sort()` without a compare function: the same on every locale. */
const byCodeUnit = (a, b) => (a < b ? -1 : Number(a > b));

export function loadItems(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md'))
    .sort(byCodeUnit)
    .map((f) => ({ ...parseItem(readFileSync(join(dir, f), 'utf8'), f), file: f }));
}

export function saveItem(dir, item) {
  const file = item.file ?? `${item.id}.md`;
  writeFileSync(join(dir, file), formatItem(item));
}

/**
 * Problems with the plan: bad fields, unknown or circular dependencies, unowned work.
 * `archived` (from `loadArchive`) are done items whose files were moved to `plan/archive/`:
 * a dependency on one is satisfied, and an open item may not reuse an archived id.
 */
export function check(items, archived = []) {
  const errors = [];
  const byId = new Map();
  const archivedIds = new Map();
  for (const a of archived) {
    if (archivedIds.has(a.id)) errors.push(`${a.file}: ${a.id} is archived twice (also in ${archivedIds.get(a.id).file})`);
    else archivedIds.set(a.id, a);
  }
  for (const it of items) {
    const where = it.file ?? it.id;
    if (!it.id || !ID.test(it.id)) errors.push(`${where}: id "${it.id}" must be like X1, XE1 or PF-2`);
    else if (byId.has(it.id)) errors.push(`${where}: duplicate id ${it.id}`);
    else byId.set(it.id, it);
    if (archivedIds.has(it.id)) errors.push(`${where}: id ${it.id} is already used by an archived item (${archivedIds.get(it.id).file})`);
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
  for (const it of items) for (const d of it.depends ?? []) if (!byId.has(d) && !archivedIds.has(d)) errors.push(`${it.file ?? it.id}: depends on unknown ${d}`);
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

/** Dependencies of an item that are not done yet. Archived items (`archived`) count as done. */
export function waitingOn(item, items, archived = []) {
  const done = new Set([...items.filter((i) => i.status === 'done'), ...archived].map((i) => i.id));
  return (item.depends ?? []).filter((d) => !done.has(d));
}

/** Items that can be started now, best first: to do, unowned, every dependency done (or archived). */
export function nextItems(items, { count = 3, area, archived = [] } = {}) {
  return sortItems(items.filter((i) => i.status === 'todo' && !i.owner && (!area || i.area === area) && !waitingOn(i, items, archived).length)).slice(0, count);
}

/** Text for a Markdown table cell: backslashes and pipes escaped, line breaks flattened. */
const cell = (s) => String(s ?? '').replace(/[\\|]/g, '\\$&').replace(/\s*\n\s*/g, ' ');

/** A Markdown board: work in flight, what can start next, what waits, and counts. */
export function board(items, { done = 10, archived = [] } = {}) {
  const sorted = sortItems(items);
  const row = (i) => `| ${i.id} | ${cell(i.title)} | ${i.priority} | ${i.size ?? ''} | ${i.area} | ${[i.owner, i.pr ? `#${i.pr}` : ''].filter(Boolean).join(' ')} |`;
  const table = (title, list) =>
    list.length ? [`### ${title} (${list.length})`, '', '| Id | Title | Priority | Size | Area | Owner / PR |', '| --- | --- | --- | --- | --- | --- |', ...list.map(row), ''] : [];
  const ready = nextItems(items, { count: Infinity, archived });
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

// ---------------------------------------------------------------------------------------------
// The archive: done items moved out of `plan/items/` into one Markdown file per month,
// `plan/archive/YYYY-MM.md`, one `## ID: title` section per item, sorted by id.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Archive section fields, in the order they are written. */
export const ARCHIVE_FIELDS = ['area', 'priority', 'size', 'prs', 'done', 'owner', 'commit'];
const byId = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true });

export const isDate = (s) => typeof s === 'string' && DATE.test(s) && !Number.isNaN(Date.parse(s));

/** The first day of the month of `date` (YYYY-MM-DD): the default `archive --before`. */
export const startOfMonth = (date = today()) => `${date.slice(0, 7)}-01`;

/** When an item was done: the last "done" line of its log, else its `updated` (or `created`) date. */
export function doneDate(item) {
  const dates = [...(item.body ?? '').matchAll(/^- (\d{4}-\d{2}-\d{2}): done\b/gm)].map((m) => m[1]);
  return dates.at(-1) ?? item.updated ?? item.created;
}

/** Every PR an item names: its `pr` field and the PRs of its review and done log lines, in order. */
export function itemPrs(item) {
  const fromLog = [...(item.body ?? '').matchAll(/^- [\d-]+: (?:in review|done) \(#(\d+)\)/gm)].map((m) => Number(m[1]));
  return [...new Set([...fromLog, ...(item.pr ? [item.pr] : [])])].sort((a, b) => a - b);
}

/** The first paragraph of an item's body (headings and the log left out), on one line. */
export function summary(body = '') {
  for (const para of body.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    const text = lines.filter((l) => !l.startsWith('#')).join(' ');
    if (lines[0]?.startsWith('## Log')) break;
    if (text) return text;
  }
  return '';
}

/**
 * The archive entry for a done item. `commit` (full hash) and `repoUrl` (https://github.com/o/r)
 * are optional: with both, the entry links to the commit.
 */
export function toArchived(item, { commit, repoUrl } = {}) {
  const prs = itemPrs(item);
  return {
    id: item.id,
    title: item.title,
    status: 'done',
    area: item.area,
    priority: item.priority,
    size: item.size,
    depends: [],
    owner: item.owner,
    pr: prs.at(-1),
    prs,
    done: doneDate(item),
    commit,
    commitUrl: commit && repoUrl ? `${repoUrl.replace(/\.git$/, '').replace(/\/$/, '')}/commit/${commit}` : undefined,
    summary: summary(item.body),
  };
}

/** One archived item as a Markdown section. */
export function formatArchiveSection(a) {
  const value = {
    prs: a.prs?.length ? a.prs.map((n) => `#${n}`).join(', ') : '',
    commit: a.commitUrl ? `[${a.commit.slice(0, 7)}](${a.commitUrl})` : (a.commit ?? ''),
  };
  const meta = ARCHIVE_FIELDS.map((k) => [k, value[k] ?? a[k]]).filter(([, v]) => v !== undefined && v !== '');
  return [`## ${a.id}: ${a.title.replace(/\s*\n\s*/g, ' ')}`, '', ...meta.map(([k, v]) => `- ${k}: ${v}`), ...(a.summary ? ['', a.summary] : []), ''].join('\n');
}

/** A month's archive file: a heading, a note, then one section per item sorted by id. */
export function formatArchive(month, entries) {
  const head = [
    `# Plan archive: ${month}`,
    '',
    `Items done in ${month}, moved out of [\`items/\`](../items) by \`npm run plan -- archive\`. One section per item, sorted by id; \`npm run plan -- show <ID>\` prints one.`,
    '',
  ].join('\n');
  return [head, ...[...entries].sort(byId).map(formatArchiveSection)].join('\n');
}

/** Read a month's archive file back into entries (`file` is the name to report in errors). */
export function parseArchive(text, file = '') {
  const month = /(\d{4}-\d{2})\.md$/.exec(file)?.[1];
  const entries = [];
  for (const chunk of text.replace(/\r\n/g, '\n').split(/^(?=## )/m).slice(1)) {
    const [heading, ...rest] = chunk.split('\n');
    const h = /^## ([^:\s]+): (.*)$/.exec(heading);
    if (!h) throw new Error(`${file}: bad archive heading: ${heading}`);
    const a = { id: h[1], title: h[2].trim(), status: 'done', depends: [], prs: [] };
    let i = 0;
    while (rest[i] === '') i++;
    for (; i < rest.length && rest[i].startsWith('- '); i++) {
      const kv = /^- ([a-z]+): (.*)$/.exec(rest[i]);
      if (!kv || !ARCHIVE_FIELDS.includes(kv[1])) throw new Error(`${file}: ${a.id}: bad archive line: ${rest[i]}`);
      const [, key, value] = kv;
      if (key === 'prs') a.prs = [...value.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
      else if (key === 'commit') {
        const link = /^\[[0-9a-f]+\]\((.*\/commit\/([0-9a-f]+))\)$/.exec(value);
        a.commit = link ? link[2] : value;
        if (link) a.commitUrl = link[1];
      } else a[key] = value;
    }
    a.pr = a.prs.at(-1);
    a.summary = rest.slice(i).join('\n').trim();
    entries.push({ ...a, ...(month ? { archived: month } : {}), ...(file ? { file } : {}) });
  }
  return entries;
}

/** Every archived item in `dir` (plan/archive), oldest month first, by id within a month. */
export function loadArchive(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}\.md$/.test(f))
    .sort(byCodeUnit)
    .flatMap((f) => parseArchive(readFileSync(join(dir, f), 'utf8'), `archive/${f}`));
}

/**
 * Every item of the plan in `planDir` (the `plan` folder): open and done items from `items/`,
 * then archived ones from `archive/` (status done, with `archived: 'YYYY-MM'`). For tools such
 * as the public roadmap page.
 */
export function loadAllItems(planDir) {
  const items = existsSync(join(planDir, 'items')) ? loadItems(join(planDir, 'items')) : [];
  return [...items, ...loadArchive(join(planDir, 'archive'))];
}

/** Done items finished before `before` (YYYY-MM-DD), the ones `archive` moves. */
export const archivable = (items, before) => sortItems(items.filter((i) => i.status === 'done' && String(doneDate(i)) < before));

/**
 * Add entries to a month's existing ones: one section per id (a new entry replaces an old one
 * with the same id), sorted by id. Running it twice with the same entries changes nothing.
 */
export function mergeArchive(existing, added) {
  const map = new Map(existing.map((a) => [a.id, a]));
  for (const a of added) map.set(a.id, a);
  return [...map.values()].sort(byId);
}

/** Group archive entries by the month each was done in (YYYY-MM). */
export function byMonth(entries) {
  const months = new Map();
  for (const a of entries) {
    const m = String(a.done).slice(0, 7);
    months.set(m, [...(months.get(m) ?? []), a]);
  }
  return months;
}
