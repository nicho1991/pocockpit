import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

// Vite HMR needs a websocket connection, which the shipped production CSP must not allow.
function devCspPlugin(): Plugin {
  return {
    name: 'pocockpit-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        "connect-src 'self'",
        "connect-src 'self' ws://localhost:* ws://127.0.0.1:*",
      );
    },
  };
}

export default defineConfig({
  main: {
    build: {
      outDir: 'dist/main',
      // Bundling pi breaks its jiti extension loading and worker/wasm lookups; keep it external.
      externalizeDeps: true,
      rollupOptions: {
        input: {
          index: fileURLToPath(new URL('src/main/index.ts', import.meta.url)),
          'session-worker': fileURLToPath(new URL('src/main/session-worker.ts', import.meta.url)),
          'sandbox-child-extension': fileURLToPath(
            new URL('src/main/sandbox-child-extension.ts', import.meta.url),
          ),
          'project-tldr-writer': fileURLToPath(
            new URL('src/main/project-tldr-writer.ts', import.meta.url),
          ),
        },
      },
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
    },
  },
  renderer: {
    plugins: [devCspPlugin()],
    build: {
      outDir: 'dist/renderer',
      assetsInlineLimit: 0,
    },
  },
});
