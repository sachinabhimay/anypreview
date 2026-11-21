import { createReadStream, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, sep } from 'node:path';
import { defineConfig, defaultClientConditions, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const require = createRequire(import.meta.url);
const pdfjsDir = dirname(require.resolve('pdfjs-dist/package.json'));
const PDF_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
const TYPES: Record<string, string> = { '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.icc': 'application/octet-stream' };

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Serves pdf.js CMaps, standard fonts, WASM decoders and ICC profiles at /pdfjs/ (dev) and copies them into the build. */
function pdfjsAssets(): Plugin {
  return {
    name: 'doc-preview:pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
        const [, top] = path.split('/');
        if (!top || !PDF_ASSET_DIRS.includes(top) || path.includes('..')) return next();
        const file = join(pdfjsDir, path);
        try {
          statSync(file);
        } catch {
          return next();
        }
        res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    async generateBundle() {
      for (const d of PDF_ASSET_DIRS) {
        for (const file of walk(join(pdfjsDir, d))) {
          this.emitFile({ type: 'asset', fileName: `pdfjs/${relative(pdfjsDir, file).split(sep).join('/')}`, source: await readFile(file) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets()],
  // Resolve workspace packages to their TypeScript sources during development.
  resolve: { conditions: ['source', ...defaultClientConditions] },
  worker: { format: 'es' },
  base: './',
});
