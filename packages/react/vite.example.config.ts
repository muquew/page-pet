import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Example app build (packages/react/example → example/dist). Built in
// development mode on purpose: React's StrictMode double-effect
// behavior only exists in development builds, and the example exists
// to prove the wrapper survives it.
export default defineConfig({
  root: 'example',
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
