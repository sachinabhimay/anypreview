/**
 * Copies what the viewer needs at run time into public/ before dev and build:
 * pdf.js CMaps, standard fonts, WASM decoders and ICC profiles (public/pdfjs/), and the demo's
 * sample files (public/samples/), generating them first when they are missing.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = join(here, '..');
const require = createRequire(join(site, 'package.json'));

const pdfjs = dirname(require.resolve('pdfjs-dist/package.json', { paths: [dirname(require.resolve('@openpreview/react/package.json'))] }));
const pdfOut = join(site, 'public/pdfjs');
rmSync(pdfOut, { recursive: true, force: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(join(pdfjs, dir))) cpSync(join(pdfjs, dir), join(pdfOut, dir), { recursive: true });
}

const demo = join(site, '../demo');
const samples = join(demo, 'public/samples');
if (!existsSync(join(samples, 'report.docx'))) {
  execFileSync(process.execPath, [join(demo, 'scripts/make-samples.mjs')], { cwd: demo, stdio: 'inherit' });
}
const out = join(site, 'public/samples');
mkdirSync(out, { recursive: true });
cpSync(samples, out, { recursive: true });
console.log(`copied pdf.js assets and ${readdirSync(out).length} samples`);
