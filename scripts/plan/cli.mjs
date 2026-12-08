#!/usr/bin/env node
/**
 * The project plan from the command line (`npm run plan -- <command>`). Items live in
 * `plan/items/<ID>.md`; see `plan/README.md` for the workflow.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addLog, board, check, FIELDS, loadItems, nextItems, PRIORITIES, saveItem, SIZES, sortItems, STATUSES, today, waitingOn } from './lib.mjs';

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const dir = join(root, 'plan', 'items');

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

Statuses: ${STATUSES.join(', ')}. Priorities: ${PRIORITIES.join(' (now), ')} (someday). Sizes: ${SIZES.join(', ')}.`;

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
const find = (id) => items.find((i) => i.id === id?.toUpperCase()) ?? fail(`No item ${id}. Try: npm run plan -- list --all`);
/** Save one changed item, refusing a change that would break the plan. */
function save(item) {
  item.updated = today();
  const errors = check(items).filter((e) => e.includes(item.id));
  if (errors.length) fail(errors.join('\n'));
  saveItem(dir, item);
}
const line = (i) => {
  const wait = i.status === 'todo' ? waitingOn(i, items) : [];
  const extra = [i.owner && `@${i.owner}`, i.pr && `#${i.pr}`, wait.length && `waits on ${wait.join(', ')}`].filter(Boolean).join(' ');
  return `${i.id.padEnd(6)} ${i.priority} ${(i.size ?? '').padEnd(3)} ${i.status.padEnd(11)} ${i.area.padEnd(10)} ${i.title}${extra ? `  (${extra})` : ''}`;
};

const { pos, opts } = parseArgs(process.argv.slice(2));
const [cmd, id, ...rest] = pos;

switch (cmd) {
  case 'list': {
    const statuses = typeof opts.status === 'string' ? opts.status.split(',') : undefined;
    const shown = sortItems(items).filter((i) => (statuses ? statuses.includes(i.status) : opts.all || !['done', 'deferred'].includes(i.status)) && (!opts.area || i.area === opts.area));
    console.log(shown.map(line).join('\n') || 'Nothing to show.');
    break;
  }
  case 'next': {
    const list = nextItems(items, { count: Number(opts.count) || 3, area: opts.area });
    console.log(list.map(line).join('\n') || 'Nothing is ready: everything open is owned or waiting on other items.');
    break;
  }
  case 'board':
    console.log(board(items));
    break;
  case 'show': {
    const it = find(id);
    console.log(line(it));
    console.log(`file: plan/items/${it.file}${it.spec ? `\nspec: ${it.spec}` : ''}${it.depends.length ? `\ndepends: ${it.depends.join(', ')}` : ''}${it.branch ? `\nbranch: ${it.branch}` : ''}\n`);
    console.log(it.body.trim());
    break;
  }
  case 'add': {
    if (!id || typeof opts.title !== 'string' || typeof opts.area !== 'string') fail('add needs <ID> --title "…" --area name');
    if (items.some((i) => i.id === id.toUpperCase())) fail(`${id} exists already`);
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
    const wait = waitingOn(it, items);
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
    const errors = check(items);
    if (errors.length) fail(`Plan has ${errors.length} problem(s):\n${errors.join('\n')}`);
    console.log(`Plan OK: ${items.length} items.`);
    break;
  }
  default:
    console.log(HELP);
    if (cmd && cmd !== 'help') process.exit(1);
}
