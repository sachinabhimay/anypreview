import { defineConfig } from 'vitest/config';

// Unit tests for the package's pure modules (layout, rows, pagination, storage). Rendering is
// covered by the browser tests in tests/visual.
// The workspace packages resolve to their sources (not a possibly stale build); tests run as SSR.
const conditions = ['@anypreview/source', 'module', 'import', 'default'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions } },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
