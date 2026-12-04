// Stages each package's current version on npm (`npm stage publish`), then tags it in git. A staged
// version is not installable until a maintainer approves it on npmjs.com (Staged Packages, with 2FA)
// or with `npm stage approve <id>`. The trusted publisher only allows staging, so the release
// workflow cannot publish on its own. Run through `npm run release` (it needs npm_execpath).
//
// `npm stage` does not understand workspaces, so it runs in each package's folder. Core goes first:
// react depends on it, so approve core first too.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const npmCli = process.env.npm_execpath;
if (!npmCli) {
  console.error('Run this through `npm run release`.');
  process.exit(1);
}
/** Runs npm (by the path npm gave us, not a PATH lookup). */
const npm = (args, cwd) => spawnSync(process.execPath, [npmCli, ...args], { cwd, encoding: 'utf8' });

let failed = false;
for (const dir of ['packages/core', 'packages/react']) {
  const cwd = join(root, dir);
  const { name, version } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const spec = `${name}@${version}`;
  if (npm(['view', spec, 'version'], cwd).stdout.trim() === version) {
    console.log(`${spec} is already published.`);
    continue;
  }
  const r = npm(['stage', 'publish'], cwd);
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  if (r.status === 0) console.log(`${spec} is staged: approve it on npmjs.com (Staged Packages) to publish it.`);
  // A re-run: the version is staged already and waiting for approval.
  else if (/already (exists|staged)|cannot (publish|stage) over|previously (published|staged)/i.test(r.stderr)) console.log(`${spec} is already staged.`);
  else failed = true;
}
if (failed) process.exit(1);

// Tags each package's version (existing tags are kept). `changeset tag` prints "New tag: …" lines,
// from which the changesets action pushes the tags and creates the GitHub releases.
const tag = spawnSync(process.execPath, [join(root, 'node_modules/@changesets/cli/bin.js'), 'tag'], { cwd: root, stdio: 'inherit' });
process.exit(tag.status ?? 1);
