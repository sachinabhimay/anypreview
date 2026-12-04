#!/usr/bin/env node
// Real-world test corpus: download, verify and list the files in corpus/manifest.json.
//
//   node scripts/corpus.mjs fetch    download missing files, verify size and SHA-256
//   node scripts/corpus.mjs verify   check every downloaded file against corpus/lock.json
//   node scripts/corpus.mjs list     print the corpus with sources and licences
//
// Files land in corpus/files/ (git-ignored). corpus/lock.json records each file's SHA-256 the first
// time it is downloaded; commit it so later downloads are checked against the same bytes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'corpus/manifest.json');
const lockPath = join(root, 'corpus/lock.json');
const filesDir = join(root, 'corpus/files');

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : {};
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const ALLOWED_HOSTS = new Set(['raw.githubusercontent.com']);

async function download(entry) {
  const url = new URL(entry.source.url);
  if (!ALLOWED_HOSTS.has(url.host)) throw new Error(`refusing to download from ${url.host}`);
  // Pinned to a commit SHA, so the content is immutable.
  if (!/^[0-9a-f]{40}$/.test(entry.source.commit) || !url.pathname.includes(`/${entry.source.commit}/`)) {
    throw new Error('URL is not pinned to a commit');
  }
  const res = await fetch(url, { redirect: 'error' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchAll() {
  let fetched = 0;
  let present = 0;
  const failures = [];
  // A few downloads at a time.
  const queue = [...manifest.files];
  const worker = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const dest = join(filesDir, entry.file);
      try {
        if (existsSync(dest)) {
          check(entry, readFileSync(dest));
          present++;
          continue;
        }
        const buf = await download(entry);
        check(entry, buf);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, buf);
        fetched++;
      } catch (err) {
        failures.push(`${entry.file}: ${err.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  writeFileSync(lockPath, `${JSON.stringify(Object.fromEntries(Object.entries(lock).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), null, 2)}\n`);
  console.log(`corpus: ${fetched} downloaded, ${present} already present, ${failures.length} failed`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  if (failures.length) process.exitCode = 1;
}

function check(entry, buf) {
  if (buf.length !== entry.size) throw new Error(`size ${buf.length} ≠ manifest ${entry.size}`);
  const hash = sha256(buf);
  if (lock[entry.file] && lock[entry.file] !== hash) throw new Error(`SHA-256 mismatch (expected ${lock[entry.file]})`);
  lock[entry.file] = hash;
}

function verify() {
  let ok = 0;
  const problems = [];
  for (const entry of manifest.files) {
    const dest = join(filesDir, entry.file);
    if (!existsSync(dest)) {
      problems.push(`${entry.file}: missing (run fetch)`);
      continue;
    }
    try {
      const buf = readFileSync(dest);
      if (!lock[entry.file]) throw new Error('not in lock file');
      check(entry, buf);
      ok++;
    } catch (err) {
      problems.push(`${entry.file}: ${err.message}`);
    }
  }
  console.log(`corpus: ${ok}/${manifest.files.length} verified`);
  for (const p of problems) console.error(`  ✗ ${p}`);
  if (problems.length) process.exitCode = 1;
}

function list() {
  for (const e of manifest.files) {
    console.log(`${e.format.padEnd(5)} ${e.tier.padEnd(11)} ${String(e.size).padStart(9)}  ${e.file.padEnd(70)} ${e.license}  ${e.source.repo}`);
  }
}

const cmd = process.argv[2];
if (cmd === 'fetch') await fetchAll();
else if (cmd === 'verify') verify();
else if (cmd === 'list') list();
else {
  console.error('usage: node scripts/corpus.mjs fetch|verify|list');
  process.exitCode = 2;
}
