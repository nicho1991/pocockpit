# Architecture

A one-screen map of how the built app is loaded, built, and installed.

## Build outputs and launch paths

- `electron.vite.config.ts` builds three bundles: main to `dist/main`, preload to `dist/preload`, and renderer to `dist/renderer`.
- `package.json` `main` is `./dist/main/index.js`.
- `src/main/window.ts` loads the renderer from `ELECTRON_RENDERER_URL` when that env var is set (the dev server), otherwise from `dist/renderer/index.html` relative to `dist/main`. The preload script is `dist/preload/index.js`.
- `npm start` runs `electron-vite dev -- --ozone-platform=wayland`: a dev server only. It writes `dist/main` and `dist/preload` but no `dist/renderer`; the window loads the renderer from the dev server URL.
- `npm run build` runs `electron-vite build`, which writes all three: `dist/main`, `dist/preload`, and `dist/renderer`.
- `npm run install-app` runs `npm run build` first, then `scripts/install-app.mjs`. The install requires the three build outputs above (`assertBuildOutputs` in `scripts/desktop-entry.mjs`), then writes the `.desktop` entry (`~/.local/share/applications/pocockpit.desktop`, under `XDG_DATA_HOME` if set) with `Exec` pointing at this checkout: the `node_modules` Electron binary plus the checkout directory and `--ozone-platform=wayland`. It also copies the SVG icon into the XDG icon theme and refreshes the KDE menu cache.

## Renderer, preload, and main boundary

- `src/renderer/` is the page: Sidebar shell (Project rail, Session list, idle main pane), theme CSS, and `global.d.ts` declaring `window.pocockpit` as `PocockpitBridge`. It has no Node access.
- `src/preload/index.ts` (bundled to `dist/preload/index.js`) runs with `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`. It validates payloads and exposes `PocockpitBridge` on `window.pocockpit` via `contextBridge`; calls cross into main as `ipcRenderer` messages/invocations on `IPC_CHANNELS`.
- `src/main/` owns the window, app state (`app-state.ts`), the shared attachment store (`attachment-store.ts`), the Session catalog (`session-store.ts`, `session-discovery.ts`), shutdown, and the IPC handlers for the catalog (`session-bridge.ts`), theme (`theme.ts`), clipboard (`clipboard.ts`), and window controls (`window-controls.ts`). The pi runtime wrapper (`pi-runtime.ts`) is not started on launch; Session Workers own it, including the Sandbox agent extension (`sandbox-extension.ts`), the parent-only Project prompt context and `current_project`/`all_projects`/`project_notes` extension (`project-extension.ts`, live membership pushed by `session-manager.ts`), and subagent sharing via a per-worker agent-dir overlay (`sandbox-agent-dir.ts`) and private per-session snapshot files (`sandbox-provider.ts`). Renderer failures (`did-fail-load`, `render-process-gone`) are logged and shown by main because a broken renderer cannot draw its own error state.
- `src/shared/` holds the boundary contract and pure helpers shared by both sides: `bridge.ts` (`IPC_CHANNELS`, `PocockpitBridge`, payload validators), `attachment-store.ts` (attachment state parser and pure Artifact/Sandbox Attachment helpers), `project-context.ts` (Project prompt wording and compact Project state payload builder), `session.ts` (Session summary and title derivation), `sidebar.ts` (Sidebar projection and collapse rules), `theme.ts`, and `app-config.ts` / `app-config.json`.
- `tests/` covers the pure modules and desktop install/uninstall scripts with Vitest; there is no Electron smoke script, so live window checks follow `docs/agents/verification.md`.

Pi runtime integration facts behind the Sandbox and Project agent tools (stable `<sandbox>` prompt section, per-Session `sandbox_*` registration, parent-only Project prompt context and Project tools with live membership push, subagent allowlist overlay, child snapshot chain, env scrubbing): `docs/agents/pi-runtime-seams.md`.
