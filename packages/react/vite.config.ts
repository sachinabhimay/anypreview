import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const external = [/^react($|\/)/, /^react-dom($|\/)/, /^@doc-preview\//, /^pdfjs-dist($|\/)/, /^shiki($|\/)/, 'markdown-it', 'dompurify', /^@fontsource\//];

export default defineConfig({
  plugins: [react()],
  build: {
    lib: { entry: { index: 'src/index.ts', 'office-fonts': 'src/office-fonts.ts' }, formats: ['es'] },
    rollupOptions: { external },
    sourcemap: true,
  },
  worker: { format: 'es' },
});
