import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

// Library build for page-pet-vue: thin Vue 3 wrapper around the
// page-pet engine (external — the consumer installs both packages).
// Written with defineComponent (no SFC), so no Vue plugin is needed
// for the library itself.
export default defineConfig({
  plugins: [dts({ include: ['src'] })],
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es', 'cjs'],
      fileName: (format) => (format === 'es' ? 'index.js' : 'index.cjs'),
    },
    rollupOptions: {
      external: ['vue', 'page-pet'],
    },
    sourcemap: true,
  },
});
