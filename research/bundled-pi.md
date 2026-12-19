# Running pi bundled in Pocockpit — no terminal install, no pre-existing `~/.pi/agent`

Research date: 2026-12-19. Primary sources: installed package 1.10.0 at `PKG = ~/.pi/agent/install/releases/1.10.0/node_modules/@earendil-works/pi-coding-agent` (`docs/`, `dist/`), and non-GUI probes run from a **copy** of that tree at `/tmp/pcprobe/bundled` with `HOME`, `PI_CODING_AGENT_DIR` and `PATH` overridden (real `~/.pi/agent` untouched). `REL` = `~/.pi/agent/install/releases/1.10.0`. No GUI was launched. Unverified items are in §9.

## 1. Verdict

**Yes — pi runs fully from the app's own `node_modules` with no `pi` binary, no `install/releases`, and no `~/.pi/agent`.** `@earendil-works/pi-coding-agent` exports `InteractiveMode`, `createAgentSession*`, `AgentSessionRuntime`, `DefaultResourceLoader`, `DefaultPackageManager` (`PKG/dist/index.d.ts:20-36`). Nothing in those paths shells out to `pi`: `~/.pi/agent/install/` + `current-version` are self-update state touched only by `main()`/`package-manager-cli.js` (`dist/main.js:512`; `package-manager-cli.js:25-154`), and `~/.pi/agent/bin/pi` is only the CLI launcher.

Probes P1–P4 (run from `/tmp/pcprobe/bundled`, `PATH=/usr/bin:/bin`, no `pi` on PATH):

| Probe | Setup | Result |
|---|---|---|
| P1 import | copy tree outside `~/.pi`, `import("@earendil-works/pi-coding-agent")` | `VERSION=1.10.0`, `getPackageDir()` = copy path, 158 exports incl. `InteractiveMode`; created no files |
| P2/P3 `createAgentSession()` | fresh nonexistent agent dir, no auth, `PI_OFFLINE=1` | 53 ms; model `unknown/unknown`; `modelFallbackMessage` = `No models available. Use /login …`; tools `read,bash,edit,write`; created `auth.json`, `models-store.json`, `sessions/--<cwd>--/` |
| P14 default dir | no `PI_CODING_AGENT_DIR`, fresh `HOME` | `getAgentDir()` = `$HOME/.pi/agent` (absent) → after `createAgentSession()` it exists with `auth.json`, `models-store.json`, `sessions/--<cwd>--/` |
| P4 `InteractiveMode.init()` | P3 runtime + fake `Terminal`, no auth, offline | 184 ms, no errors; rendered header/footer; wrote `settings.json {"lastChangelogVersion":"1.10.0"}`; warned `fd not found. Offline mode enabled, skipping download.` |
| Electron | `ELECTRON_RUN_AS_NODE=1 electron -p process.versions` (prototype worktree) | Electron 45.8.2 = Node **24.24.0**, N-API 10 → satisfies `engines.node >=22.19.0` (`PKG/package.json`) |

SDK `agentDir` is **not** a complete isolation knob: `createAgentSession({agentDir})` routes auth/models/settings/sessions/resource loader there (`dist/core/sdk.js:68-79`; `core/agent-session-services.js:50-63`), but extensions, `tools-manager`, `crash-log`, `migrations` and `InteractiveMode` call `getAgentDir()` (`dist/config.js:517-531`). Probe P5: with `PI_CODING_AGENT_DIR` unset, `agentDir:'/tmp/pcprobe/agent-opt'` wrote only under that dir while `getAgentDir()` still returned `$HOME/.pi/agent`. **For an app-owned dir, set `PI_CODING_AGENT_DIR` before pi is used, not just `agentDir`.**

## 2. Agent directory and what a first run creates

`getAgentDir()` = `PI_CODING_AGENT_DIR` if set, else `homedir()/.pi/agent`; read on every call, never cached (`config.js:495,517-531`; `docs/environment-variables.md:81`; `--agent-dir` is a CLI-only alias that sets the variable). `getPackageDir()` walks up from the package's own `dist/` (`config.js:334-345`), so a copied npm package works.

| Created on first run | Where | By | Evidence |
|---|---|---|---|
| `auth.json` `{}` mode 0600 | `<agent-dir>/auth.json` | `FileAuthStorageBackend.ensureFileExists` | P2/P3; `core/auth-storage.js:31-48` |
| `models-store.json` `{}` (grows to ~0.6 MB after catalog refresh) | `<agent-dir>/models-store.json` | `FileModelsStore` | P2; `core/models-store.js:29-31` |
| `sessions/--<encoded-cwd>--/` + JSONL on first entry | `<agent-dir>/sessions/` | `SessionManager` (dir created by `getDefaultSessionDir`; file on first write) | P3; `core/session-manager.js:299-305,659-661` |
| `settings.json {"lastChangelogVersion":…}` | `<agent-dir>/settings.json` | `InteractiveMode.init()` only (SDK alone writes nothing) | P4; `modes/interactive/interactive-mode.js:1092-1112` |
| `bin/fd` (and `bin/rg`) | `<agent-dir>/bin/` | `InteractiveMode.init()` → `ensureTool`; `<agent-dir>/bin` then `PATH`, else downloads latest GitHub release (needs `tar`) | P6: offline → `undefined`+warning; online → downloaded `fd` to `<agent-dir>/bin/fd`; `interactive-mode.js:885-889`; `utils/tools-manager.js:63-80,217-275` |
| `pi-ollama.json`+`cache/`; `pi-subagents/last-seen-version.json` | `<agent-dir>` | extension-owned; pi-ollama reads `PI_CODING_AGENT_DIR` itself | `pi-ollama/src/paths.ts:12-19`; real agent dir |
| `npm/{package.json,package-lock.json,.gitignore,node_modules/}` | `<agent-dir>/npm` | `DefaultPackageManager` for `npm:` packages | P8; `core/package-manager.js:1902-1910` |
| `trust.json`, `crashes.json`, `pi-debug.log`, `mcp-auth.json`, `mcp.log` | `<agent-dir>` | trust store / crash log / debug / MCP | `core/trust-manager.js:177-207`; `core/crash-log.js:7-9`; `config.js:552-565` |

Not created automatically: `<agent-dir>/skills/`, `extensions/`, `prompts/`, `themes/` (loaded when present; `docs/configuration.md:11-24`). CLI-only first-run behaviour the SDK host skips: `showFirstTimeSetup` (official dist + `PI_EXPERIMENTAL=1` + default agent dir; `cli/startup-ui.js:110-125`) and `runMigrations` (`oauth.json`→`auth.json`, legacy sessions; `main.js:588`; `migrations.js:274`) — a shared, ancient `~/.pi/agent` won't be migrated by the app. Background network in `InteractiveMode.run()`: model catalog refresh (skipped by `PI_OFFLINE`) and new-version check (skipped by `PI_SKIP_VERSION_CHECK`; `interactive-mode.js:941-955`). That check's text says "Run `pi update`" (`interactive-mode.js:4048-4050`) — wrong for a bundled app, so set `PI_SKIP_VERSION_CHECK=1`.

## 3. `/login` and credentials without a global install

`/login` is a normal `InteractiveMode` slash command (`interactive-mode.js:5137-5160`) calling `session.modelRuntime.login(providerId, method, …)` (`:5543-5556`; `core/model-runtime.js:590-594`) and stores the credential in **`<agent-dir>/auth.json`** (locked, mode 0600; `core/auth-storage.js:29-80`; `docs/providers.md:14,20`). In an app-owned dir that file is app-owned; a shared dir means the app login also signs in the terminal CLI.

- **API key** login is a dialog input only. Env keys work without `auth.json` (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENCODE_API_KEY`, …; `docs/providers.md:22-70`), as do `"key": "!command"` secret-manager lookups and per-credential `env` (`providers.md:75-106`).
- **OAuth** starts a loopback callback server on `127.0.0.1` (OpenAI/ChatGPT port 1455, `pi-ai/dist/auth/oauth/openai-chatgpt.js:17-22`; Anthropic any free loopback port, `oauth/anthropic.js:14-19`; helper `oauth/callback-server.js:41-95`) and always keeps a **manual paste** path for the redirect URL/code (`callback-server.js:118-149`; `docs/providers.md:16`). Device-code flows (Copilot, Kimi) show a code + copy button.
- Browser launch: `LoginDialogComponent.showAuth()` calls `openBrowser()` → `xdg-open` on Linux (`modes/interactive/components/login-dialog.js:94-107`; `utils/open-browser.js:9-24`); `/usr/bin/xdg-open` exists here. If it fails the URL is still shown and paste works. Clipboard copies use `wl-copy` on Wayland (`utils/clipboard.js:65,115`) — Pi's X11 native helper loads only when `DISPLAY` is set (`pi-tui/dist/native-platform.js:35-41`).
- **First run with no credentials** yields `model: unknown/unknown` + `modelFallbackMessage` (`No models available. Use /login …`, P3). Pass it to `InteractiveMode` (`options.modelFallbackMessage`, `interactive-mode.d.ts:33`; shown at `interactive-mode.js:986-987`) or a fresh app looks silently model-less.
- Google AI Ultra sign-in uses pi's own Google OAuth client (`core/client-identity.js:4-13`); `README.md` says forks/other apps must register their own client. Only relevant if Pocockpit offers that sign-in method.

## 4. Built-ins, packages (pi-ollama, pi-subagents) and bundled Pocock skills

- **Built-in extensions**: the CLI's `main()` prepends `llama.cpp`, `codemode`, `tool-search`, `mcp` as built-in factories (`dist/bundle/chunks/chunk-*.js` `builtInExtensions`; `docs/settings.md:167`). **SDK/D1 sessions do not** (`docs/sdk.md:116`); the host adds `createCodemodeExtension()`, `createToolSearchExtension()`, `createMcpExtension()` (`index.d.ts:30-34`) via `resourceLoaderOptions.extensionFactories` and calls `session.bindExtensions()` for MCP — exactly what the prototype does. `codemode`/`tool_search` start inactive until enabled by `defaultTools` or MCP exposure (`docs/sdk.md:116`). No exported llama.cpp factory → CLI-only.
- **Host modules for extensions** come from pi's loader, not each package: `VIRTUAL_MODULES`/jiti aliases map `@earendil-works/pi-*` and `typebox` to the running host's copies (`core/extensions/virtual-modules.js:11-45`; `loader.js:518-529`), so packages under `<agent-dir>/npm` carry no pi copies (`docs/packages.md:104-116`).
- **`npm:` packages** (current terminal setup: `pi-ollama`, `pi-subagents`): probe P8 — fresh agent dir + `{"packages":["npm:pi-ollama"]}` → `DefaultPackageManager.resolve()` spawned **`npm install`** into `<agent-dir>/npm` (1.34 s) and resolved the extension. Needs `npm` on `PATH` (`npmCommand` setting, `docs/settings.md:147`; `package-manager.js:1593-1602`); a failed install only warns and retries next start (`docs/packages.md:19`). Unpinned specs float; `npm:pkg@1.2.3` is compared by semver and skipped when satisfied (`package-manager.js:1338-1344`).
- **Bundled/local packages** (no npm, no network): probe P9 `packages:["/abs/path/pi-ollama"]` resolved in 4 ms with no `npm/` dir; P10 same for pi-subagents → `bundle/index.js` + 2 skills + 6 prompts; P11 pre-seeded `<agent-dir>/npm/node_modules/<pkg>` satisfied the version check → 5 ms, no npm run. Local packages load from their path and are never installed/modified (`docs/packages.md:40,112`). Runtime-only paths (`additionalExtensionPaths`/`additionalSkillPaths`, `core/resource-loader.d.ts:81-85`) avoid settings changes but package-manifest filtering comes from `packages` in settings.
- **Skills**: auto-discovered from `<agent-dir>/skills`, `<cwd>/.pi/skills`, `~/.agents/skills` (HOME-based, independent of the agent dir), settings `skills`, and package manifests (`core/package-manager.js:2197-2247`; `docs/skills.md:57-63`). Probe P7 with a fresh agent dir and temp HOME found `~/.agents/skills/agents-skill`, `<agent-dir>/skills/app-skill`, and `/abs/path/pocock-skill` from `settings.skills`. **Bundled Pocock skills** need no copy: pass `additionalSkillPaths` (app-only, any agent dir) or a local-path package; the user's `~/.agents/skills` still load.
- **pi-ollama**: pure extension; config/state in `<agent-dir>/pi-ollama.json` + `cache/`; no pi binary dependency (`pi-ollama/src/paths.ts`).
- **pi-subagents** is the one package with a real "no terminal pi" gap:
  - Foreground children run in-process via `loadHostPiCodingAgent()` (`src/runs/shared/child-session.js:318-333`); background runners are spawned `node` processes
    (`src/runs/background/async-execution.js:442-464,557`) needing a resolvable host pi package, and `resolveNodeExecutable()` falls back to literal `node` when
    `process.execPath` isn't named node (probe P12: `resolveNodeExecutable('/opt/pocockpit/pocockpit') === "node"` — true in Electron).
  - `getPiSpawnCommand()` (profiles/pane hosts) falls back to literal **`pi`** when it can't find the host package (`src/runs/shared/pi-spawn.js:183-211`).
    Probe P13: pi-subagents in `<agent-dir>/npm/node_modules` + Electron-like `argv1` → `{"command":"pi",…}` (breaks with no terminal pi); with
    `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT=<app pi pkg root>` → `node <app>/…/pi-coding-agent/dist/bundle/cli.js`; pi-subagents placed beside pi in the app's
    `node_modules` → resolves automatically and `loadHostPiCodingAgent()` returns `VERSION 1.10.0` (P13b).
  - It refuses to load if installed version ≠ loaded version (`pi-subagents/index.js:9-15`).

## 5. Coexistence when terminal `pi` is also installed and both share `~/.pi/agent`

Everything in the §2 table is shared. Locks exist for hot files: `settings.json` does a field-level read-modify-write under `proper-lockfile` (`core/settings-manager.js:126-175,462-485`); `auth.json`, `models-store.json`, `trust.json` lock too (`auth-storage.js:54-80`; `models-store.js:29-31`; `trust-manager.js:177-207`). That prevents torn writes, not version skew:

| Concern | What happens | Source |
|---|---|---|
| Version skew in `settings.json` | Two pi versions merge fields into one file; keys unknown to the older build are ignored there and may be rewritten by the newer one | `settings-manager.js:462-485` |
| Sessions | Older entries migrate forward to `CURRENT_SESSION_VERSION = 3`; `version >= 3` is left as-is and parsed without validation, so an older app ignores only newer-format entries | `session-manager.js:11,72-82,169` |
| Packages | One shared `<agent-dir>/npm` + `packages` list; whichever version starts first installs for both. Extension packages import the *running* host's pi modules, so a package needing newer APIs can fail on the older app build (or vice versa) | §4; `virtual-modules.js` |
| Install while running | `pi update --extensions` in a terminal mutates packages under a running app; pi-subagents then errors "installed but loaded" until restart (`/reload` can't replace loaded modules) | `pi-subagents/index.js` |
| Concurrent npm auto-install | Both processes can `npm install` into `<agent-dir>/npm` on startup; settings/auth locks don't cover npm — race unverified | `package-manager.js:1118-1202` |
| Changelog keys | `lastChangelogVersion` / `extensionChangelogVersions` shared; the first interactive runner consumes the notice | `interactive-mode.js:1092-1150` |
| CLI-owned state | `~/.pi/agent/install/**`, `current-version`, `bin/pi` are never touched by the SDK; the app must not run `pi update` | `main.js:512`; `package-manager-cli.js:25-154` |
| fd/rg | Shared `<agent-dir>/bin`; whoever starts first downloads; system `fd`/`rg` only wins when not in `<agent-dir>/bin` | `tools-manager.js:63-80` |
| Resume command | Custom agent dir adds `--agent-dir` to the printed resume command; shared default prints `pi --session …` (needs terminal pi) | `interactive-mode.js:185-200` |

Sharing also delivers the map's MVP goal (terminal `/resume` sees app sessions) at zero config — and **the app works even when `~/.pi/agent` does not exist yet** (P14: fresh `HOME`, no override → `~/.pi/agent` created and usable).

## 6. electron-vite packaging implications

- **Externalize, don't bundle.** `electron-vite`'s `externalizeDepsPlugin` should keep `@earendil-works/pi-coding-agent` (and transitive deps) in `dependencies`, resolved from `node_modules` at runtime. Bundling breaks jiti dynamic TypeScript extension loading (`core/extensions/loader.js:518-529`), dynamic pi-ai subpath imports (`virtual-modules.js`), `worker_threads` file URLs (`utils/image-resize.js:1-14`), and `createRequire(...).resolve("quickjs-wasi/quickjs.wasm")` (`config.js:422-427`).
- **Size (measured):** release `node_modules` = **163 MB**; prototype app `node_modules` = 181 MB excluding the 276 MB Electron download. Biggest: `openai` 35 MB, `pi-coding-agent` 28 MB (incl. docs/examples), `@anthropic-ai` 14 MB, `@google` 13 MB, `@aws-sdk`+`@smithy` 14 MB, `web-streams-polyfill` 8.8 MB, `pi-ai` 7.5 MB, `typebox` 5.9 MB. Stripping docs/examples, `.map` (32.5 MB) and `.d.ts` (15.5 MB) should land ≈100–110 MB (exact pruned build unverified).
- **Native deps:** no compiler needed. Only prebuilt optional `@earendil-works/pi-tui/native/linux/prebuilds/linux-x64/linux-platform-x11.node` (18 KB), loaded only when `DISPLAY` is set (`pi-tui/dist/native-platform.js:35-41`) → unused on Wayland; Windows/macOS helpers ship alongside. WASM: `quickjs-wasi/quickjs.wasm` 1.6 MB (codemode), `@silvia-odwyer/photon-node/photon_rs_bg.wasm` 2.2 MB (image resize). Electron 45's N-API 10 accepts these prebuilds (not exercised under Electron).
- **asar:** `worker_threads` read `dist/utils/image-resize-worker.js` and the codemode worker from the package dir; wasm is located via `createRequire`. Likely needs `asarUnpack` for `node_modules/@earendil-works/pi-coding-agent/dist/**`, `node_modules/quickjs-wasi/**`, `node_modules/@silvia-odwyer/**` (unverified under electron-builder).
- **OS processes the runtime spawns:** `npm` (npm: packages; configurable via `npmCommand`), `node` (pi-subagents background runners / spawn fallback), `xdg-open` (login), `tar`/`unzip` (tool download), `git` (git: packages), `wl-copy`/`wl-paste` (clipboard), `fd`/`rg` (find/grep tools). For the MVP (`npm start` from the repo; map #1) node/npm/tar/git exist by construction; a future packaged app for non-developers must ship `node`/`npm` (or ship packages pre-installed and local) and `fd`/`rg`. Note a desktop launcher gets systemd's `PATH`, not a login shell's (`pi-ollama` searches standard dirs for `ollama`, `src/autostart.ts:291-300`; pi does not do that for `npm`/`node`).

## 7. Minimal MVP setup

1. Add exact `@earendil-works/pi-coding-agent` (+ its deps) to the app's dependencies; import the SDK in the Electron main process (as the prototype does: `createAgentSessionServices` → `createAgentSessionFromServices` → `createAgentSessionRuntime` → `InteractiveMode(runtime, {terminal})`).
2. Decide the agent dir (§8). Whichever: nothing needs to pre-exist — `getAgentDir()` creates what it needs; `/login` in the TUI writes `<agent-dir>/auth.json`; pass `modelFallbackMessage` so the no-auth case is visible.
3. Add `createCodemodeExtension()`, `createToolSearchExtension()`, `createMcpExtension()` to `resourceLoaderOptions.extensionFactories`; call `session.bindExtensions()`.
4. Pass bundled Pocock skills with `resourceLoaderOptions.additionalSkillPaths` (or a local package in settings); leave `~/.agents/skills` discovery alone.
5. Packages: keep `packages: ["npm:pi-ollama@<pin>", "npm:pi-subagents@<pin>"]` (needs `npm` + network on first start), or ship them beside the app and declare absolute local package paths (no npm/network; vanishes under a shared `~/.pi/agent` if paths move). For pi-subagents (≤0.90 layout) set `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT` to the app's pi package root unless it is a sibling in `node_modules`; accept that background runners need `node` on PATH.
6. `fd`/`rg`: let `InteractiveMode.init()` download into `<agent-dir>/bin` (online first run), or ship them and prepend to `PATH` / place in `<agent-dir>/bin`. Set `PI_SKIP_VERSION_CHECK=1` (the "Run `pi update`" notice is wrong for a bundled app); keep catalog refresh unless offline is wanted. Only if app-owned: set `PI_CODING_AGENT_DIR=<app.getPath('userData')>/pi-agent` at the top of `main` before touching pi.

Complexity: **low–medium**. The runtime itself already works; the real decisions are the agent-dir policy and how packages/fd/rg are sourced without npm on a future machine.

## 8. Options and trade-offs (decision for the user)

**Agent directory**

| | A — share `~/.pi/agent` (current map #1 decision) | B — app-owned dir via `PI_CODING_AGENT_DIR` | C — B + one-time import from `~/.pi/agent` |
|---|---|---|---|
| Works with no prior pi install | Yes — dir is created on first run | Yes | Yes |
| Login | Once, shared with terminal pi | Separate `/login` (or env keys) | Copy `auth.json` when present, then own it |
| Sessions / `/resume` | Shared (MVP goal) | Separate; app could still read the shared dir | Separate after import |
| Bundled packages & pins | Shared `packages` list + shared `npm/`; app's pins affect terminal pi | App fully owns `settings.json`, `packages`, pins, preseeded/local packages | Same as B |
| Version skew risk | Real (one settings/auth/sessions/packages tree, two pi versions) | None | None |
| Pocock skills | `additionalSkillPaths`, or shared settings | `additionalSkillPaths` or app settings | Same |
| Code cost | Smallest | Small: one env var at startup + seed settings | Extra import/heal logic |

**Packages & tools**

| | Install from npm (`npm:` in settings) | Ship as app deps / local package paths | Pre-seed `<agent-dir>/npm/node_modules` |
|---|---|---|---|
| Needs npm + network | Yes, first start and on updates | No | No |
| Works in shared dir | Yes (also visible to terminal pi) | Odd: absolute app paths in shared settings; terminal pi loads the app's copy | Fragile |
| Fits app-owned dir | Yes, pinned | Yes, cleanest for a bundle | Possible |

**Recommendation (not a decision):** for the MVP built from the repo (node/npm present, map #1), **A** is the smallest change and the app works without any terminal pi — accept the shared-state caveats and keep app-specific resources runtime-supplied (`additionalSkillPaths`/factories) rather than writing them into shared settings. **B** is the more robust base if Pocockpit should own its package pins, work offline without npm, or ever be packaged for people without Node — it revises the map's "share `~/.pi/agent`" line; **C** only if sharing the user's existing login/sessions matters. Packages: npm-installed pinned specs for A; shipped local packages for B.

## 9. Not verified / open questions

- Combining Electron main + fresh app-owned dir + bundled packages in one run (Electron was verified by the prototype with the real agent dir; fresh-dir probes ran under plain Node 22.22.2, not Electron's Node 24.24.0).
- pi-subagents background runners inside Electron: `node` must be on `PATH`, and `getPiSpawnCommand()` uses `process.execPath` (the Electron binary) — `ELECTRON_RUN_AS_NODE=1` or `PI_SUBAGENT_PI_BINARY` may be needed; untested.
- Whether first-run `npm install` (measured 1.34 s for pi-ollama only) visibly blocks `InteractiveMode.init()` for pi-subagents, and whether two pi processes installing into one `npm/` race.
- `asarUnpack` needs for worker_threads + wasm, and exact pruned bundle size; electron-vite/electron-builder config does not exist yet. OAuth loopback + `xdg-open` from a packaged Electron app is untested beyond `/usr/bin/xdg-open` existing.
- Open questions: (1) A or B (revise the map's share-`~/.pi/agent` decision)? (2) npm-installed vs shipped packages? (3) ship fd/rg or download on first run? (4) offer Google AI Ultra sign-in (needs own OAuth client) or only API keys/other OAuth?
