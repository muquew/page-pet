import { defineConfig } from 'vitest/config';
import dts from 'vite-plugin-dts';

// Library build: one entry (src/index.ts), three formats.
// - es   -> bundlers / npm ESM consumers
// - cjs  -> npm CommonJS consumers
// - iife -> the one-line <script> embed (full build, config panel
//           inlined), exposes the global `PagePet`
// A second, slim IIFE (no config panel, under the core size budget)
// is built by vite.slim.config.ts — see docs/DISTRIBUTION.md.
export default defineConfig({
  plugins: [dts({ include: ['src'] })],
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'PagePet',
      formats: ['es', 'cjs', 'iife'],
      fileName: (format) => {
        switch (format) {
          case 'es':
            return 'page-pet.es.js';
          case 'cjs':
            return 'page-pet.cjs';
          case 'iife':
            return 'page-pet.min.js';
          default:
            return `page-pet.${format}.js`;
        }
      },
    },
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
