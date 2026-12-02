/**
 * TypeScript writes declaration imports as they appear in the source (`./parse`), which resolve for
 * bundlers but not under `moduleResolution: node16 / nodenext`. Add the explicit `.js` (or
 * `/index.js`) so the published types work for every TypeScript setup.
 *
 * Usage: node scripts/fix-dts-extensions.mjs <dist dir>
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(process.argv[2] ?? 'dist');
const files = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]));
// Relative specifiers, including a bare `.` or `..` (TypeScript writes `import("..")` for types it
// infers from the package's own index).
const SPEC = /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}(?:\/[^'"]*)?)\2/g;

let changed = 0;
for (const file of files(root).filter((f) => f.endsWith('.d.ts'))) {
  const text = readFileSync(file, 'utf8');
  const out = text.replace(SPEC, (m, lead, q, spec) => {
    if (/\.(js|mjs|cjs|json|css)$/.test(spec)) return m;
    const base = resolve(dirname(file), spec);
    if (existsSync(`${base}.d.ts`)) return `${lead}${q}${spec}.js${q}`;
    if (existsSync(join(base, 'index.d.ts'))) return `${lead}${q}${spec.replace(/\/$/, '')}/index.js${q}`;
    throw new Error(`${file}: cannot resolve ${spec}`);
  });
  if (out !== text) {
    writeFileSync(file, out);
    changed++;
  }
}
console.log(`fix-dts-extensions: ${changed} files updated in ${root}`);
