import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const external = [/^react($|\/)/, /^react-dom($|\/)/, /^@anypreview\//, /^pdfjs-dist($|\/)/, /^shiki($|\/)/, 'markdown-it', 'dompurify', /^@fontsource\//];

/**
 * Vite's library build writes worker URLs as `new URL("/assets/x.js", "" + import.meta.url)`, which
 * resolves against the host site's root and which other bundlers cannot follow. Rewrite them to the
 * standard `new URL("./assets/x.js", import.meta.url)` form that Vite, webpack 5, Turbopack, Rspack and
 * esbuild all detect and bundle. Line breaks are kept so source maps stay aligned.
 */
function portableWorkerUrls(): Plugin {
  const re = /new URL\(\s*(?:\/\*\s*@vite-ignore\s*\*\/\s*)?"\/(assets\/[^"]+\.js)",\s*""\s*\+\s*import\.meta\.url\s*\)/g;
  return {
    name: 'anypreview:portable-worker-urls',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        // Inside a module worker, import.meta.url is the worker's own URL, the same as
        // self.location.href. pdf.js probes `new URL('.', import.meta.url)`, which other bundlers
        // try to resolve as a file and warn about; the location form avoids that.
        if (chunk.type === 'asset' && /\.worker-[^/]+\.js$/.test(chunk.fileName) && typeof chunk.source === 'string') {
          chunk.source = chunk.source.replaceAll('import.meta.url', 'self.location.href');
          if (chunk.fileName.includes('pdf.worker')) {
            // pdf.js starts itself when `typeof window` is undefined. Next.js and some other
            // bundlers replace `typeof window` with "object" in browser code, workers included,
            // which silently stops pdf.js from answering. Test for a worker scope instead.
            const start = /typeof window>`u`(&&!\w+&&typeof self<`u`&&typeof self\.postMessage==`function`&&`onmessage`in self&&this\.initializeFromPort\(self\))/;
            if (!start.test(chunk.source)) this.error('pdf.js worker start-up check not found; update portableWorkerUrls for this pdf.js version');
            chunk.source = chunk.source.replace(start, 'typeof WorkerGlobalScope<`u`$1');
          }
          continue;
        }
        if (chunk.type !== 'chunk') continue;
        chunk.code = chunk.code.replace(re, (m, path: string) => `new URL("./${path}", import.meta.url)` + '\n'.repeat(m.split('\n').length - 1));
        if (/new Worker\(new URL\(\s*(?:\/\*[^*]*\*\/\s*)?"\//.test(chunk.code)) this.error(`${chunk.fileName}: worker URL is still root-relative`);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), portableWorkerUrls()],
  build: {
    lib: { entry: { index: 'src/index.ts', 'office-fonts': 'src/office-fonts.ts', 'drafts-indexeddb': 'src/drafts-indexeddb.ts', citations: 'src/citations/adapters/index.ts' }, formats: ['es'] },
    rollupOptions: { external },
    sourcemap: true,
  },
  worker: { format: 'es' },
});
