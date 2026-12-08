import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // The editing entry is separate so the viewer entry never pulls it in (ADR-0007).
    lib: { entry: { index: 'src/index.ts', edit: 'src/edit/index.ts' }, formats: ['es'] },
    rollupOptions: {
      external: ['fflate'],
      // One file per source module, so an app's bundler can put each parser in the chunk that
      // uses it (the viewer loads Word, Excel, slide, CSV and JSON parsers separately).
      output: { preserveModules: true, preserveModulesRoot: 'src', entryFileNames: '[name].js' },
    },
    sourcemap: true,
  },
});
