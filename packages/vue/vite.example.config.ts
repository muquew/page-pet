import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// Example app build (packages/vue/example → example/dist).
export default defineConfig({
  root: 'example',
  base: './',
  plugins: [vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
