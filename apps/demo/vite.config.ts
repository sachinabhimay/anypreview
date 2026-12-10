import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, realpathSync, statSync } from 'node:fs';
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
    name: 'anypreview:pdfjs-assets',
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

const corpusDir = join(dirname(new URL(import.meta.url).pathname), '../../corpus/files');

/** Serves the downloaded test corpus at /corpus/ (dev and preview only; never part of a build). */
function corpusFiles(): Plugin {
  const serve: Plugin['configureServer'] = (server) => {
    server.middlewares.use('/corpus', (req, res, next) => {
      const path = decodeURIComponent((req.url ?? '').split('?')[0]!);
      if (path.includes('..')) return next();
      const file = join(corpusDir, path);
      try {
        if (!statSync(file).isFile()) return next();
      } catch {
        return next();
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      createReadStream(file).pipe(res);
    });
  };
  return { name: 'anypreview:corpus', configureServer: serve, configurePreviewServer: serve as never };
}

/**
 * Answers /__checkout/<id>.txt only when <id> names this checkout (a hash of the repository's path;
 * playwright.config.ts computes the same). Playwright waits on that URL, so with
 * `reuseExistingServer` it never runs a checkout's tests against another worktree's dev server
 * that happens to hold the port: it starts its own, which fails loudly on the busy port. (A dev
 * server from a branch without this plugin answers 200 through the SPA fallback; the per-checkout
 * port in playwright.config.ts keeps those apart.)
 */
function checkoutId(): Plugin {
  const id = createHash('sha1').update(realpathSync(join(dirname(new URL(import.meta.url).pathname), '../..'))).digest('hex').slice(0, 12);
  return {
    name: 'anypreview:checkout-id',
    configureServer(server) {
      server.middlewares.use('/__checkout', (req, res) => {
        // Answer every miss here: Vite's SPA fallback would serve index.html with a 200.
        const mine = (req.url ?? '').split('?')[0] === `/${id}.txt`;
        res.statusCode = mine ? 200 : 404;
        res.setHeader('Content-Type', 'text/plain');
        res.end(mine ? id : 'another checkout');
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsAssets(), corpusFiles(), checkoutId()],
  build: {
    rollupOptions: { input: { main: 'index.html', harness: 'harness.html' } },
  },
  // Resolve workspace packages to their TypeScript sources during development.
  resolve: { conditions: ['@anypreview/source', ...defaultClientConditions] },
  worker: { format: 'es' },
  base: './',
});
