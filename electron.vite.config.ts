import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/main',
      // Bundling pi breaks its jiti extension loading and worker/wasm lookups; keep it external.
      externalizeDeps: true,
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
    },
  },
  renderer: {
    build: {
      outDir: 'dist/renderer',
      assetsInlineLimit: 0,
    },
  },
});
