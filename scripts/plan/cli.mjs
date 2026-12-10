#!/usr/bin/env node
/**
 * The project plan from the command line (`npm run plan -- <command>`). Items live in
 * `plan/items/<ID>.md`; see `plan/README.md` for the workflow.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addLog,
  archivable,
  board,
  byMonth,
  check,
  FIELDS,
  formatArchive,
  formatArchiveSection,
  isDate,
  loadArchive,
  loadItems,
  mergeArchive,
  nextItems,
  parseArchive,
  PRIORITIES,
  saveItem,
  SIZES,
  sortItems,
  startOfMonth,
  STATUSES,
  toArchived,
  today,
  waitingOn,
} from './lib.mjs';

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const dir = join(root, 'plan', 'items');
const archiveDir = join(root, 'plan', 'archive');

const HELP = `Usage: npm run plan -- <command>

  list [--status s,s] [--area a] [--all]   Items (open ones unless --all), best first
  next [--count n] [--area a]              What can start now: to do, unowned, dependencies done
  board                                    Markdown board: in progress, review, ready, waiting, done
  show <ID>                                One item in full
  add <ID> --title t --area a [--priority P2] [--size M] [--depends A,B] [--spec path] [--body text]
  claim <ID> --owner name [--branch b]     Start an item (status in-progress)
  review <ID> --pr n                       A PR is open for it
  done <ID> [--pr n]                       Finished (set it in the PR that finishes the item)
  set <ID> key=value [key=value …]         Change fields (${FIELDS.filter((f) => f !== 'id').join(', ')})
  log <ID> <message>                       Add a dated line to the item's log
  check                                    Validate every item (runs in CI)
  archive [--before YYYY-MM-DD] [--dry-run]
                                           Move done items finished before the date (default: the
                                           1st of this month) into plan/archive/YYYY-MM.md

Statuses: ${STATUSES.join(', ')}. Priorities: ${PRIORITIES.join(', ')} (P0 first, P3 someday). Sizes: ${SIZES.join(', ')}.`;

function parseArgs(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opts[key] = true;
      else {
        opts[key] = next;
        i++;
      }
    } else pos.push(a);
  }
  return { pos, opts };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const items = existsSync(dir) ? loadItems(dir) : [];
const archived = loadArchive(archiveDir);
const findArchived = (id) => archived.find((a) => a.id === id?.toUpperCase());
const find = (id) =>
  items.find((i) => i.id === id?.toUpperCase()) ??
  fail(findArchived(id) ? `${findArchived(id).id} is done and archived in plan/${findArchived(id).file}: it can't change.` : `No item ${id}. Try: npm run plan -- list --all`);
/** Save one changed item, refusing a change that would break the plan. */
function save(item) {
  item.updated = today();
  const errors = check(items, archived).filter((e) => e.includes(item.id));
  if (errors.length) fail(errors.join('\n'));
  saveItem(dir, item);
}
const line = (i) => {
  const wait = i.status === 'todo' ? waitingOn(i, items, archived) : [];
  const extra = [i.owner && `@${i.owner}`, i.pr && `#${i.pr}`, i.archived && `archived ${i.archived}`, wait.length && `waits on ${wait.join(', ')}`].filter(Boolean).join(' ');
  return `${i.id.padEnd(6)} ${i.priority} ${(i.size ?? '').padEnd(3)} ${i.status.padEnd(11)} ${i.area.padEnd(10)} ${i.title}${extra ? `  (${extra})` : ''}`;
};

/** A git command's trimmed output, or undefined when git is missing or fails. */
function git(args) {
  try {
    // A developer tool run from the developer's own shell: git from their PATH is the one they trust.
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined; // NOSONAR javascript:S4036
  } catch {
    return undefined;
  }
}

const { pos, opts } = parseArgs(process.argv.slice(2));
const [cmd, id, ...rest] = pos;

switch (cmd) {
  case 'list': {
    const statuses = typeof opts.status === 'string' ? opts.status.split(',') : undefined;
    const shown = sortItems(opts.all || statuses?.includes('done') ? [...items, ...archived] : items).filter((i) => (statuses ? statuses.includes(i.status) : opts.all || !['done', 'deferred'].includes(i.status)) && (!opts.area || i.area === opts.area));
    console.log(shown.map(line).join('\n') || 'Nothing to show.');
    break;
  }
  case 'next': {
    const list = nextItems(items, { count: Number(opts.count) || 3, area: opts.area, archived });
    console.log(list.map(line).join('\n') || 'Nothing is ready: everything open is owned or waiting on other items.');
    break;
  }
  case 'board':
    console.log(board(items, { archived }));
    break;
  case 'show': {
    const old = items.some((i) => i.id === id?.toUpperCase()) ? undefined : findArchived(id);
    if (old) {
      console.log(`${line(old)}\nfile: plan/${old.file}\n`);
      console.log(formatArchiveSection(old).trim());
      break;
    }
    const it = find(id);
    console.log(line(it));
    console.log(`file: plan/items/${it.file}${it.spec ? `\nspec: ${it.spec}` : ''}${it.depends.length ? `\ndepends: ${it.depends.join(', ')}` : ''}${it.branch ? `\nbranch: ${it.branch}` : ''}\n`);
    console.log(it.body.trim());
    break;
  }
  case 'add': {
    if (!id || typeof opts.title !== 'string' || typeof opts.area !== 'string') fail('add needs <ID> --title "…" --area name');
    if (items.some((i) => i.id === id.toUpperCase())) fail(`${id} exists already`);
    if (findArchived(id)) fail(`${id.toUpperCase()} exists already: it is done and archived in plan/${findArchived(id).file}. Pick another id.`);
    const it = {
      id: id.toUpperCase(),
      title: opts.title,
      status: 'todo',
      priority: typeof opts.priority === 'string' ? opts.priority : 'P2',
      size: typeof opts.size === 'string' ? opts.size : undefined,
      area: opts.area,
      depends: typeof opts.depends === 'string' ? opts.depends.split(',').map((s) => s.trim().toUpperCase()) : [],
      spec: typeof opts.spec === 'string' ? opts.spec : undefined,
      created: today(),
      body: typeof opts.body === 'string' ? `${opts.body}\n` : '',
    };
    items.push(it);
    save(it);
    console.log(`Added plan/items/${it.id}.md`);
    break;
  }
  case 'claim': {
    const it = find(id);
    if (typeof opts.owner !== 'string') fail('claim needs --owner <session or person>');
    if (it.owner && it.owner !== opts.owner) fail(`${it.id} is owned by ${it.owner}`);
    const wait = waitingOn(it, items, archived);
    if (wait.length && !opts.force) fail(`${it.id} waits on ${wait.join(', ')} (use --force to start anyway)`);
    Object.assign(it, { status: 'in-progress', owner: opts.owner, branch: typeof opts.branch === 'string' ? opts.branch : it.branch });
    addLog(it, `claimed by ${opts.owner}`);
    save(it);
    console.log(line(it));
    break;
  }
  case 'review':
  case 'done': {
    const it = find(id);
    const pr = opts.pr === undefined ? it.pr : Number(opts.pr);
    if (cmd === 'review' && !pr) fail('review needs --pr <number>');
    Object.assign(it, { status: cmd, pr });
    addLog(it, cmd === 'done' ? `done${pr ? ` (#${pr})` : ''}` : `in review (#${pr})`);
    save(it);
    console.log(line(it));
    break;
  }
  case 'set': {
    const it = find(id);
    if (!rest.length) fail('set needs key=value pairs');
    for (const pair of rest) {
      const eq = pair.indexOf('=');
      const key = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (eq < 1 || !FIELDS.includes(key) || key === 'id') fail(`Unknown field in "${pair}"`);
      it[key] = key === 'depends' ? value.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean) : key === 'rank' || key === 'pr' ? (value ? Number(value) : undefined) : value || undefined;
    }
    save(it);
    console.log(line(it));
    break;
  }
  case 'log': {
    const it = find(id);
    if (!rest.length) fail('log needs a message');
    addLog(it, rest.join(' '));
    save(it);
    console.log(`Logged on ${it.id}`);
    break;
  }
  case 'check': {
    const errors = check(items, archived);
    if (errors.length) fail(`Plan has ${errors.length} problem(s):\n${errors.join('\n')}`);
    console.log(`Plan OK: ${items.length} items${archived.length ? `, ${archived.length} archived` : ''}.`);
    break;
  }
  case 'archive': {
    if (id) fail('archive takes no id: npm run plan -- archive [--before YYYY-MM-DD] [--dry-run]');
    const before = opts.before === undefined ? startOfMonth() : opts.before;
    if (!isDate(before)) fail(`--before needs a date like 2026-12-01, not "${before}"`);
    const moving = archivable(items, before);
    if (!moving.length) {
      console.log(`Nothing to archive: no item was done before ${before}.`);
      break;
    }
    const errors = check(
      items.filter((i) => !moving.includes(i)),
      [...archived, ...moving.map((i) => ({ ...i, file: 'archive' }))],
    );
    if (errors.length) fail(`Archiving would break the plan:\n${errors.join('\n')}`);
    const repoUrl = git(['remote', 'get-url', 'origin'])?.replace(/^git@([^:]+):/, 'https://$1/');
    const entries = moving.map((i) => toArchived(i, { commit: git(['log', '-1', '--format=%H', '--', join(dir, i.file)]), repoUrl }));
    for (const [month, added] of byMonth(entries)) {
      const file = join(archiveDir, `${month}.md`);
      const existing = existsSync(file) ? parseArchive(readFileSync(file, 'utf8'), `archive/${month}.md`) : [];
      const ids = added.map((a) => a.id).join(', ');
      if (opts['dry-run']) {
        console.log(`Would move ${added.length} to plan/archive/${month}.md: ${ids}`);
        continue;
      }
      mkdirSync(archiveDir, { recursive: true });
      writeFileSync(file, formatArchive(month, mergeArchive(existing, added)));
      console.log(`Moved ${added.length} to plan/archive/${month}.md: ${ids}`);
    }
    if (!opts['dry-run']) for (const i of moving) unlinkSync(join(dir, i.file));
    console.log(`${opts['dry-run'] ? 'Would archive' : 'Archived'} ${moving.length} done item(s) finished before ${before}; ${items.length - moving.length} item files left.`);
    break;
  }
  default:
    console.log(HELP);
    if (cmd && cmd !== 'help') process.exit(1);
}
