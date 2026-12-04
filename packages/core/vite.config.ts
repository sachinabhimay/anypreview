import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // The editing entry is separate so the viewer entry never pulls it in (ADR-0007).
    lib: { entry: { index: 'src/index.ts', edit: 'src/edit/index.ts' }, formats: ['es'] },
    rollupOptions: { external: ['fflate'] },
    sourcemap: true,
  },
});
