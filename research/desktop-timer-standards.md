# desktop_timer standards → candidate transfers for Pocockpit

Source: sibling repo `/home/nicholas/workspace/desktop_timer` (branch `main`, HEAD `65a504f`, read-only inspection on 2026-12-19).
Pocockpit context: `AGENTS.md`, `INITIAL_THOUGHTS.md`, `research/pi-in-gui.md`, issues #1/#3/#5/#6.
Note: `research/electron-wayland.md` is not on pocockpit `master`; it lives on branch `research/electron-wayland` (fetched via `git show research/electron-wayland:research/electron-wayland.md`).

## 1. Stack + repo layout

- **Stack** (`desktop_timer/package.json`): Electron `40.9.3`, TypeScript `^5.9.3` compiled by **plain `tsc` in three projects** (no bundler), Vitest `^4.1.12`, ESLint `^9.39.5` flat config + `typescript-eslint` `^8.76.0`, Prettier `^3.10.3`, `@types/node` `^24.19.5`. `private: true`, `license: MIT`, `author`, `main: dist/main/main.js`. **No `engines`, no `packageManager`, no `.nvmrc`, no `.editorconfig`, no husky, no `CLAUDE.md`, no `.scratch/`.** Node 22 is stated only in `README.md` ("Node.js 22 or newer") and `.github/workflows/ci.yml`.
- **Layout**: `src/main/`, `src/preload/`, `src/renderer/`, `src/input/`, `src/shared/` (pure logic + IPC contract shared across processes), flat `tests/*.test.ts`, `scripts/*.mjs` (ESM Node scripts) + `scripts/x11-input.py`, `assets/` (`desktop-timer.svg`, `tray-icon.png`), `docs/adr/`, `docs/agents/`, `GLOSSARY.md`, `README.md`, `AGENTS.md`, `LICENSE`, `.github/{workflows/ci.yml,PULL_REQUEST_TEMPLATE.md}`. 72 tracked files; `dist/` gitignored.
- **`.gitignore`**: `node_modules/`, `dist/`, `coverage/`, `*.log`, `npm-debug.log*`, `.DS_Store`, `.agents/`, `.claude/`, `.opencode/`, `.pi/` (agent tool dirs ignored).
- `package-lock.json` committed, `lockfileVersion: 3`; `.prettierignore` excludes `node_modules/`, `dist/`, `coverage/`, `package-lock.json`.

## 2. Standards and preferences (with sources)

### TypeScript strictness — `desktop_timer/tsconfig.json`
Single base config, all projects extend it. Flags beyond `strict: true`:
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noImplicitReturns`, `noUnusedLocals`, `noUnusedParameters`, `noPropertyAccessFromIndexSignature`, `noUncheckedSideEffectImports`, `useUnknownInCatchVariables`, `forceConsistentCasingInFileNames`, `esModuleInterop`, `skipLibCheck`, `isolatedModules`, `resolveJsonModule`; `target: ES2022`, `lib: ["ES2022","DOM","DOM.Iterable"]`, `module: CommonJS`, `moduleResolution: Node`, `types: ["node"]`, `noEmit: true` (base is typecheck-only).
- `tsconfig.main.json`: `lib: ["ES2022"]`, `types: ["node"]`, `rootDir: src`, `outDir: dist`, `noEmit: false`, `sourceMap: true`; includes `src/main`, `src/preload`, `src/shared`.
- `tsconfig.renderer.json`: `types: []`, `module: ES2022`, `moduleResolution: Bundler`, `outDir: dist/renderer`; includes `src/renderer`, `src/input`, `src/shared`. Renderer imports shared modules with explicit `.js` extension (`src/renderer/renderer.ts:1`).
- `tsconfig.test.json`: `types: ["node","vitest/globals"]`, noEmit; includes `tests`, `src/main`, `src/shared` (renderer excluded).

### Lint / format — `desktop_timer/eslint.config.mjs`, `.prettierrc.json`
- Flat config; ignores `dist/**`, `node_modules/**`, `coverage/**`; `@eslint/js` recommended for js/mjs/ts with `globals.node`; `tseslint.configs.strictTypeChecked` **and** `stylisticTypeChecked` for ts; `parserOptions.project: ['./tsconfig.main.json','./tsconfig.renderer.json','./tsconfig.test.json']`, `tsconfigRootDir: import.meta.dirname`.
- Explicit error-level rules layered on top: `@typescript-eslint/no-explicit-any`, `no-unsafe-assignment`, `no-unsafe-argument`, `no-unsafe-call`, `no-unsafe-member-access`, `no-unsafe-return`. `eslint-config-prettier` last.
- Prettier: `singleQuote: true`, `trailingComma: "all"`, `printWidth: 100`, `semi: true`.

### npm script surface — `desktop_timer/package.json`
`typecheck` (three `tsc -p ... --noEmit` chained), `lint` (`eslint .`), `format`, `format:check` (`prettier --check .`), `test` (`vitest run`), `build` (`rm -rf dist && tsc main && tsc renderer && node scripts/copy-static.mjs`), `start` (`npm run build && node scripts/start.mjs`), `smoke` (`node scripts/smoke.mjs`), **`check` = `typecheck && lint && format:check && test`**, `install-desktop`, `uninstall-desktop`.
Scripts are thin: all logic in `scripts/*.mjs` + shared helper `scripts/project.mjs` (exports `rootDir`, `APP_ID`, `APP_NAME`, `STARTUP_WM_CLASS`, `OZONE_PLATFORM_SWITCH` read from `src/shared/app-config.json`).

### Testing conventions — `desktop_timer/tests/`, `vitest.config.mjs`
`environment: 'node'`, `include: ['tests/**/*.test.ts']`; tests import `{ describe, expect, it }` explicitly from `vitest` despite the globals type; **no test imports `electron` and there is no `vi.mock`** — all unit-tested modules are pure functions taking injected inputs (`src/shared/timer.ts` takes `now`; `src/main/accent-color.ts`, `position.ts`, `widget-geometry.ts` take plain data).
Two distinctive test styles:
- **Docs-as-tests**: `tests/domain-docs.test.ts`, `tests/delegation-docs.test.ts`, `tests/live-desktop-handoff-docs.test.ts`, `tests/smoke-docs.test.ts` read `AGENTS.md`, `README.md`, `docs/agents/*.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `scripts/smoke.mjs` and assert that the mandated rules/phrases/sections are present (and that overridden phrases like "no tray icon" stay absent).
- **Real-script integration in a temp sandbox**: `tests/desktop-install.test.ts` spawns `scripts/install-desktop.mjs` / `uninstall-desktop.mjs` with a temp `HOME`/`XDG_DATA_HOME`/`XDG_CONFIG_HOME` and a fake `PATH`, cleaning up in `afterEach`.
- Asset invariant: `tests/tray-icon.test.ts` asserts PNG magic bytes and 16×16+ dimensions.

### Agent rules — `desktop_timer/AGENTS.md` (+ `docs/agents/*.md`)
Parent kept deliberately small; sections:
1. **Delegation** (7 bullets, detail in `docs/agents/delegation.md`): delegate substantive work to subagents (`scout`, `planner`, `implementer`, `spec-reviewer`, `standards-reviewer`); keep parent tiny; **one writer per working tree**; self-contained briefs; **time-box ~20 min, report before 30 min**; recover before retrying (inspect report + uncommitted changes first, never discard partial work, name one recovery owner); bound parent diagnostics; ask for concise outputs. `docs/agents/delegation.md` adds: checkpoint by committing WIP or writing a status file, **stop at green** (no unrelated improvements), avoid open-ended probing, stay within the brief.
2. **Git flow**: pre-flight acceptance check before creating a branch/worktree (`docs/agents/issue-tracker.md` "Pre-flight acceptance check" — verified no-op closes the ticket with evidence, no branch/PR); **never commit to or push `main` directly; local hooks block it** (`.git/hooks/pre-commit`, `.git/hooks/pre-push` — *untracked*, must be recreated per clone); never merge a PR or enable auto-merge unless the user explicitly says so; opening the PR ends the task.
3. **Domain and decisions**: read `GLOSSARY.md` before naming domain concepts and `docs/adr/` before changing architecture/stack.
4. **Live desktop handoff**: explicit user permission required before any live GUI test (moving/clicking pointer, typing, launching helper apps/extra windows, stealing focus, screenshots); until then headless only (builds, typecheck, lint, unit tests, static checks); Xvfb/nested display is explicitly out of scope; synthetic/CDP checks are not proof of hit-testing.
5. **UI verification** (`docs/agents/verification.md`): PR must record commands + results, screenshot/GIF for visible UI, and known platform limits; walk install/launch → click → quit (menu + tray) → relaunch, plus the uninstall path when touched; if no handoff was given, record live verification as pending under Known limits rather than claiming it passed.
6. **Code comments**: default to self-explanatory code; comments only for genuinely non-obvious constraints (platform / X11 / Electron / security), **at most one line**; reviewers must flag narrative or code-restating comments.
7. **Agent skills**: `docs/agents/issue-tracker.md` (GitHub Issues via `gh`, sub-issues, native blocked-by, wayfinding map/child operations, PRs-as-request-surface: no), `docs/agents/triage-labels.md` (five-role table mapping to repo labels), `docs/agents/domain.md` (single-context `GLOSSARY.md` + `docs/adr/`; read-or-proceed-silently; glossary vocabulary mandatory; flag ADR conflicts explicitly).

### PR template — `desktop_timer/.github/PULL_REQUEST_TEMPLATE.md`
Sections: `## How to try it` (runnable demo first, not a file tree), `## Screenshot / GIF`, `## Verification evidence` (commands + results; explicit-handoff caveat), `## Known limits`, `## Details`, trailing `Refs #`.

## 3. Domain docs setup

- `desktop_timer/GLOSSARY.md` (111 lines): one-paragraph product definition, then `## Language` with subsections (Widget and timer / Forms and geometry / Gesture / Appearance / Controls / Position / Windows and input). **Every** term is `**Term**:` + one-sentence definition + `_Avoid_:` synonym list. Vocabulary is used verbatim in `README.md`, `docs/adr/`, code identifiers and test names; `tests/domain-docs.test.ts` enforces key terms exist.
- `desktop_timer/docs/adr/`: `0001-electron-and-typescript.md` (stack choice, with "Considered Options" listing rejected alternatives and why), `0002-two-window-input-shield-and-tray.md` (Context / Decision / `## Override of issue #2` / `## Rejected alternatives` / `## Known platform limits`). ADRs explicitly state when they supersede an issue requirement and forbid reviving the overridden requirement without a new ADR. `docs/adr/` is referenced from `AGENTS.md` and `README.md` ("Architecture and documentation").
- `docs/agents/`: five files — `domain.md`, `issue-tracker.md`, `triage-labels.md`, `verification.md`, `delegation.md`.
- `README.md` is a user-facing contract: behaviour and gestures, Quit, Requirements, Install, Uninstall, where state is stored, KDE settings, XWayland note, Development (CI + script-by-script list + explicit-handoff warning), Architecture and documentation, License.

## 4. Testing / build / quality gates

- Single gate command: **`npm run check`** = `typecheck && lint && format:check && test`.
- CI (`.github/workflows/ci.yml`): triggers on `push` to `branches: [main]` and on `pull_request`; `permissions: contents: read`; job `check` on `ubuntu-latest` with `actions/checkout@v5`, `actions/setup-node@v5` (`node-version: 22`, `cache: npm`), then `npm ci`, `npm run check`, `npm run build`. No display/KDE in CI; `README.md` states CI cannot prove real-display behaviour and that `npm run smoke` is the local UI gate.
- Smoke (`scripts/smoke.mjs`, ~1300 lines): `checkPrerequisites()` **fails loudly naming the missing item** (never silently skips required checks); `formatSmokeSummary()` prints ran/skipped/known-limitations and asserts required checks never skip; spawns the app with temp `--user-data-dir` + `--remote-debugging-port` for CDP snapshots while driving **real X11 input** via `scripts/x11-input.py` (XTest); ends with explicit known limitations. Its `scripts/smoke-support.mjs` helpers are unit-tested (`tests/smoke-support.test.ts`).
- Build: plain `tsc` + `scripts/copy-static.mjs` (copies `.html/.css/.svg/.png` from `src/renderer` and `src/input` into `dist/renderer`). No packaging/bundling step; the desktop entry launches the local checkout.

## 5. Electron / desktop-integration specifics

- **Config single source**: `src/shared/app-config.json` = `{ appId: "desktop-timer", appName: "Desktop Timer", ozonePlatform: "x11" }`, read by `src/main/main.ts` (title, ozone switch), `src/main/widget-window.ts`, and `scripts/project.mjs` (used by install/uninstall/start).
- **Process split**: main (`src/main/`) creates windows/IPC; preload (`src/preload/preload.ts`) is the only bridge; renderer pages (`src/renderer/index.html`, `src/input/index.html`) import pure shared logic from `src/shared/`. `src/shared/bridge.ts` holds `IPC_CHANNELS` (`'<domain>:<action>'` strings) and the typed `DesktopTimerBridge` interface; `src/renderer/global.d.ts` augments `Window`.
- **WebPreferences baseline** (`src/main/widget-window.ts`): `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `allowRunningInsecureContent: false`, `webviewTag: false`, explicit `preload` path via `__dirname`, and `additionalArguments: ['--desktop-timer-ipc=<JSON of IPC_CHANNELS>']` so preload re-reads and validates channel names at runtime. Also `setWindowOpenHandler(() => ({ action: 'deny' }))` and `will-navigate` → `preventDefault()`.
- **CSP** as a `<meta http-equiv="Content-Security-Policy">` in each HTML file: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` (`src/renderer/index.html:6`, `src/input/index.html:6`).
- **IPC hygiene**: preload validates *every* payload and return value with hand-written type guards and throws/ignores on mismatch (`parsePointerInput`, `parseMenuLayout`, `isAccentColor`, `isDoubleClickInterval`); `contextBridge.exposeInMainWorld('desktopTimer', bridge)` exposes only typed methods; request/response via `ipcMain.handle`/`ipcRenderer.invoke`, events via `send`/`on`.
- **App lifecycle** (`src/main/main.ts`): `app.requestSingleInstanceLock()` before ready; second instance calls `app.quit()`, primary `second-instance` re-shows; `Menu.setApplicationMenu(null)`; `window-all-closed` → `app.quit()`; `before-quit` destroys the tray.
- **State**: only `position.json` in `app.getPath('userData')` (`~/.config/Desktop Timer/position.json`), via `src/main/position-store.ts` — read parse-or-null wrapped in try/catch, write best-effort with `console.error`; session/timer state never persisted (`README.md`).
- **Tray** (`src/main/tray.ts`): `nativeImage.createFromPath(path.join(__dirname,'..','..','assets','tray-icon.png'))`, throws if `isEmpty()`, `setToolTip`, `setContextMenu` with `Quit` → `app.quit()`; `destroyTray()` in `before-quit`.
- **Wayland**: pins to XWayland with `--ozone-platform=x11` — passed in `scripts/start.mjs` and echoed in `src/main/main.ts` via `app.commandLine.appendSwitch('ozone-platform', ...)` on linux; documented under "XWayland on Wayland" in `README.md`.
- **Desktop entry** (`scripts/install-desktop.mjs`, `scripts/desktop-launcher.mjs`): writes `~/.local/share/applications/<appId>.desktop` (honours `XDG_DATA_HOME`) with `Type=Application`, `Version=1.0`, `Name`, `Comment`, `Exec="<local electron binary>" --ozone-platform=x11 "<repo root>"` (args escaped via `escapeExecArgument`, `%` doubled), `Icon=<appId>`, `Terminal=false`, `Categories=Utility;`, `StartupNotify=false`, `StartupWMClass=<appName>`; copies `assets/<appId>.svg` → `~/.local/share/icons/hicolor/scalable/apps/<appId>.svg`; runs `desktop-file-validate` (skips with a log if absent; **deletes both files and exits 1 if invalid**); refreshes KDE menu cache with `kbuildsycoca6`/`kbuildsycoca5 --noincremental`. `scripts/uninstall-desktop.mjs` removes exactly those two files, prints "Nothing to remove…" when absent, refreshes the cache. Launcher points at the local checkout with absolute paths.

## 6. Candidate transfers for Pocockpit

### Likely reusable (high confidence)
- **Docs skeleton**: `GLOSSARY.md` (term + `_Avoid_:` format) and `docs/adr/` (Context / Decision / Rejected alternatives / Known platform limits). Pocockpit already has `docs/agents/{domain,issue-tracker,triage-labels}.md` copied from desktop_timer; it lacks `GLOSSARY.md`, `docs/adr/`, `docs/agents/verification.md`, `docs/agents/delegation.md`.
- **`AGENTS.md` sections**: Code comments; Delegation (+ `docs/agents/delegation.md`); Live desktop handoff; UI verification; Git flow (never commit/push default branch; never merge unless told; PR ends the task); Domain and decisions.
- **TS strictness set** (all 10 extra strictness flags) and the **ESLint `strictTypeChecked` + `stylisticTypeChecked` + explicit `no-unsafe-*`/`no-explicit-any` errors**, Prettier config verbatim.
- **npm script conventions**: aggregate `check` script, `format:check`, separate `typecheck`/`lint`/`test`, scripts as thin `.mjs` files with a shared `scripts/project.mjs`.
- **Electron security baseline**: webPreferences flags, CSP meta, deny window-open/will-navigate, preload-only bridge with runtime payload validation, typed bridge interface + `IPC_CHANNELS` in `src/shared/`.
- **Single-instance + lifecycle pattern** (`requestSingleInstanceLock`, `Menu.setApplicationMenu(null)`, `window-all-closed`/`before-quit` cleanup).
- **State-in-`userData` JSON store** pattern (parse-or-null, best-effort write, error logged) — pocockpit issue #1 already settles `~/.config/pocockpit/state.json`.
- **Desktop entry install/uninstall scripts** (XDG_DATA_HOME, `desktop-file-validate` fail-loud, `kbuildsycoca`, icon copy, no-op uninstall) and `src/shared/app-config.json` as single source of appId/name.
- **`docs-as-tests`** (`tests/*-docs.test.ts`) to keep `AGENTS.md`/`README.md`/PR template rules from eroding.
- **PR template** structure and **CI workflow** shape (`npm ci && npm run check && npm run build`, `permissions: contents: read`, node 22 cache npm).
- **Local git hooks** blocking default-branch commits/pushes — but they are untracked in desktop_timer (`.git/hooks/`), so they must be re-created in pocockpit, and renamed for `master`.

### Desktop-timer-specific (do not transfer)
- Two-window input shield (`setShape`, `focusable: false`, `skipTaskbar`, unmanaged stacking, `setIgnoreMouseEvents`) — `docs/adr/0002-…`; artefact of a pointer-only always-on-top widget.
- XWayland pinning (`--ozone-platform=x11`, `appendSwitch`) — pocockpit research (branch `research/electron-wayland`) shows `appendSwitch` is ignored on Electron 45 and pocockpit wants native Wayland + `desktopName`/app_id rather than `StartupWMClass`.
- Tray icon + right-click Quit menu — pocockpit issue #1 explicitly excludes tray ("tray is not used for this app", a normal dock window).
- "Never persist Timer state" rule — pocockpit must persist at least the last-used project directory.
- Plain `tsc` + `copy-static.mjs` build and the `smoke` script's XTest/StatusNotifierItem machinery — pocockpit is on electron-vite (issue #3) and its MVP acceptance is a manual checklist (issue #6).

### Open questions for the user (grilling)
1. Default branch is `master` in pocockpit; `desktop_timer`'s hooks and CI trigger on `main`. Follow `master`? And recreate the two `.git/hooks` scripts locally (untracked in desktop_timer) or leave it to the user?
2. Issue #6 says "manual checklist, no automated suite for MVP". Does that defer **all** of vitest, `npm run check`, ESLint/Prettier, and CI until after MVP, or only the behavioural test suite? (docs-as-tests and lint are cheap; the check aggregate assumes vitest exists.)
3. Adopt the full TS strictness set under electron-vite (which uses its own `tsconfig.node.json`/`tsconfig.web.json`) — one shared base, and `parserOptions.projectService` instead of listing three projects?
4. Create `GLOSSARY.md` + `docs/adr/0001` now, or lazily via `/domain-modeling` as `docs/agents/domain.md` prescribes ("proceed silently" if absent)?
5. Script naming: settled `install-app`/`uninstall-app` (issue #3) vs desktop_timer's `install-desktop`/`uninstall-desktop` — keep the settled names and only reuse the internals?
6. Adopt `docs/agents/delegation.md` (20/30-min time boxes, recovery owner) and `docs/agents/verification.md` verbatim, adapted to a manual MVP checklist instead of `DISPLAY=:0 npm run smoke`?
7. App identity: follow desktop_timer (no `setDesktopName`, `StartupWMClass` only) or pocockpit research's `desktopName` + reverse-DNS appId `dev.nicho.pocockpit`? (desktop_timer's `appId` is bare `desktop-timer`.)
8. Do we reuse `license: MIT` / `author` / `private: true` and the `.gitignore` agent-dir entries (`.agents/`, `.claude/`, `.opencode/`, `.pi/`) in pocockpit?
