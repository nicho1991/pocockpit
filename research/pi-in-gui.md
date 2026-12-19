
# pi in a desktop GUI on Fedora/KDE Wayland — options and recommendation

Research date: this machine, `pi 1.10.0` installed at
`~/.pi/agent/install/releases/1.10.0/node_modules/@earendil-works/pi-coding-agent`
(CLI on PATH at `~/.pi/agent/bin/pi`). Sources are the installed package's `docs/`,
`dist/` type declarations, and local command output. Unverified items are flagged.

## 1. Machine / toolchain facts (verified locally)

| Fact | Evidence |
|---|---|
| Fedora 43 **KDE Plasma** edition, Plasma/KWin `6.7.5-1.fc43` | `cat /etc/os-release`; `rpm -q plasma-workspace kwin` |
| Session is Wayland: `XDG_SESSION_TYPE=wayland`, `WAYLAND_DISPLAY=wayland-0`, `XDG_CURRENT_DESKTOP=KDE` | `env` |
| node `v22.22.2`, npm `10.9.7`, python3 `3.14.10`; `gcc`, `make` present | `node -v`, `npm -v`, `python3 -V`, `command -v` |
| **No** `cargo`/`rustc`, **no** `electron` on PATH, **no** `pip3`/`uv`, **no** `pkg-config` GTK/WebKit/VTE `.pc` files (31 pc files total, none gtk/webkit/vte) | `command -v`; `pkg-config --list-all \| grep -iE 'vte\|gtk\|webkit'` |
| PyGObject `3.54.5` imports `Gtk 4.0` successfully; `Gtk-3.0`, `Adw-1` typelibs present; **`WebKit2 4.1` namespace NOT available** | `python3 -c "import gi; gi.require_version('Gtk','4.0') ..."`, `ls /usr/lib64/girepository-1.0/` |
| CLI tools present: `konsole`, `tmux`, `code` (VS Code), `wl-copy` (wl-clipboard) | `command -v` |
| dnf (unprivileged query) offers: `gtk4-devel 4.20.4`, `webkit2gtk4.1-devel 2.54.2`, `vte291-gtk4 0.82.4` — all need root to install | `dnf list --available vte291-gtk4 webkit2gtk4.1-devel gtk4-devel` |
| npm registry reachable (`PONG 579ms`); `electron@45.8.2`, `@xterm/xterm@6.0.0`, `node-pty@1.1.0`, `@tauri-apps/cli@2.13.1` resolvable | `npm ping`; `npm view <pkg> version` |
| No ibus/fcitx daemon running (`IBUS_ADDRESS` unset, `pgrep` empty) | local check — so IME behaviour is not currently exercised on this box |

## 2. What pi actually exposes to a host

**Package shape** (`package.json`):
- `"type": "module"`, `engines.node >= 22.19.0` (satisfied by 22.22.2).
- `exports`: `"."` → `./dist/index.js` (+ `./dist/index.d.ts`); `"./rpc-entry"` → `./dist/bundle/rpc-entry.js`.
- `bin`: `pi` → `dist/bundle/cli.js`.

**The SDK entrypoint exists and is rich** (`dist/index.d.ts`, one line per module):
- line 20: `createAgentSession`, `createAgentSessionRuntime`, `createAgentSessionServices`, `AgentSessionRuntime`, all built-in tool factories.
- line 21: `SessionManager`, `parseSessionEntries`, `buildSessionProjection`, session entry types.
- line 16-17: `DefaultPackageManager`, `PackageManager` (programmatic equivalent of `pi install/list/update`).
- line 36: **`InteractiveMode`, `InteractiveModeOptions`, `RpcClient`, `runRpcMode`, `runPrintMode`** — the real TUI and the RPC client are both exported from the package root.
- line 37-38: interactive components (`CustomEditor`, `ToolExecutionComponent`, `SessionSelectorComponent`, …) and theme helpers.

**Four interfaces, same agent** (`docs/cli-integration.md` §Choose a mode; `docs/cli.md` lines 47-53):
| Mode | Lifetime | Interface |
|---|---|---|
| Interactive | until exit | terminal UI |
| Print | one shot | final text on stdout |
| JSON | one shot | JSONL events on stdout |
| RPC | long-lived | JSONL commands/responses/events |

**Important gate:** the *CLI* only opens the TUI when stdin **and** stdout are TTYs:
`dist/main.js:79-89` → `resolveAppMode(parsed, stdinIsTTY, stdoutIsTTY)`: `rpc` if `--mode rpc`, `json` if `--mode json`, `print` if `--print` or either stream is not a TTY, else `interactive`. So *spawning the `pi` binary* into interactive mode requires a PTY. Calling `InteractiveMode` in-process does not.

**`--tui-mode fullscreen|regular`**, default `fullscreen` (`docs/cli.md` 237-238; `TuiMode` in `dist/core/settings-manager.d.ts`) — fullscreen uses the alternate screen with app-owned scrollback; regular leaves scrolling to the terminal.

**RPC surface** (`docs/rpc.md`, `docs/rpc-commands.md`): `prompt`/`steer`/`follow_up`/`abort`/`clear_queue`/`new_session` (5-152), `get_state`/`get_messages` (153-208), model + thinking commands (210-329), steering/follow-up modes, `compact`, retry, `bash`/`abort_bash`, and session commands `get_session_stats`, `export_html`, `switch_session`, `fork`, `clone`, `get_fork_messages`, `get_entries`, `get_tree`, `get_last_assistant_text`, `set_session_name` (524-786). **There is no "list sessions" command** — a GUI session browser must read `~/.pi/agent/sessions/` (`docs/session-format.md` §File Location: `~/.pi/agent/sessions/--<path>--/<timestamp>_<session-id>.jsonl`) or use `SessionManager` from the SDK.

**RPC degrades extension UI** (`docs/rpc-extension-ui.md` §Limitations): `custom()` returns `undefined`; `onTerminalInput()` no-op; `setFooter/setHeader/setEditorComponent/setWorkingMessage…` no-ops; `getEditorText()` returns `""`; `getAllThemes()` returns `[]`; `setTheme()` fails. `ctx.mode === "rpc"`, `ctx.hasUI === true`. Dialog methods (`select/confirm/input/editor`) *do* work over the `extension_ui_request`/`extension_ui_response` subprotocol.
Also: built-in TUI slash commands (`/settings`, `/hotkeys`, `/resume`, `/tree`, …) "are handled only in interactive mode" and do not exist in RPC (`docs/rpc-commands.md` §get_commands note).

**SDK parity gap** (`docs/sdk.md` §Codemode/MCP): the CLI loads `codemode`, `tool_search`, and MCP as built-in extensions; **SDK sessions do not** — you must add `createCodemodeExtension()`, `createToolSearchExtension()`, `createMcpExtension()` to `DefaultResourceLoader` and call `session.bindExtensions()`.

**Key architectural find (this is what makes hybrid cheap):** `InteractiveModeOptions` accepts a **`terminal?: Terminal`** — *"Terminal implementation. Defaults to the current process terminal."* (`dist/modes/interactive/interactive-mode.d.ts` lines 27-56, field at 51-53). And `dist/modes/interactive/tui-renderer.js:5` does `const terminal = options.terminal ?? new ProcessTerminal();`, then wraps it in `TuiAltScreen`/`TuiMainScreen`. The `Terminal` interface (`node_modules/@earendil-works/pi-tui/dist/terminal.d.ts` lines 21-58) is small and implementable:

```ts
interface Terminal {
  start(onInput: (data: string) => void, onResize: () => void): void;
  stop(): void;
  restoreOnExit?(before: string, after: string): void;
  drainInput(maxMs?: number, idleMs?: number): Promise<void>;
  write(data: string): void;
  get columns(): number; get rows(): number;
  get kittyProtocolActive(): boolean;
  moveBy(lines: number): void; hideCursor(): void; showCursor(): void;
  clearLine(): void; clearFromCursor(): void; clearScreen(): void;
  setTitle(title: string): void; setProgress(active: boolean): void;
  setProgramStatus(status: ProgramStatus): void;
}
```
`@earendil-works/pi-tui` also advertises "**Interchangeable Renderers** … main-screen and alternate-screen implementations" and exports `setCapabilityOverrides`/`getCapabilities`/`detectCapabilities` (`pi-tui/dist/index.d.ts:32`) for capability faking.

**Wayland/IME/clipboard specifics found in pi's own code:**
- Clipboard is shelled out: `dist/utils/clipboard.js:64-65` (`wl-paste --no-newline --type text`), `:114-115` (`wl-copy -t text/plain`), `:153-154` (error text "install `wl-clipboard` (`wl-copy`) or check Wayland access"). The native clipboard helper is X11-only on Linux (`pi-tui/native/linux/src/linux-platform-x11.c`) → on Wayland pi relies on `wl-copy`, which **is installed here**.
- IME positioning: pi-tui places the hardware cursor using `CURSOR_MARKER` + `Focusable` propagation, and mispropagation sends IME candidate windows to the wrong position (`docs/tui.md` §Handle keyboard input and focus). `docs/terminal-setup.md` line 16 lists "An IME candidate window appears in the wrong place" as a known issue with per-terminal fixes (`showHardwareCursor`).
- Graphs today are **text art**: pi renders ```mermaid blocks through `lovely-mermaid`'s `toAnsi` into box-drawing/ANSI lines (`dist/modes/interactive/components/mermaid.js:2,30+`; setting `markdown.mermaid: off|final|streaming` in `dist/core/settings.js` schema). Real vector graphs would be new work in any GUI shell.

**OpenClaw**: mentioned exactly once — `README.md:21`, "See [OpenClaw](https://github.com/OpenClaw/OpenClaw) for a real-world integration." No local doc describes it; whether it is a desktop app or a chat bridge is **unverified**.

## 3. The four rendering paths

### A. Embed the real pi TUI (pty + terminal-emulator widget)
Spawn `pi` (needs a PTY: `dist/main.js:79-89`) and render into xterm.js (Electron/Tauri) or VTE (GTK).
- Capabilities: 100 % pi parity, including `/resume`, `/tree`, `/login`, `/settings`, extension `custom()` overlays, themes, kitty keyboard/mouse.
- Gaps: the GUI sees **no structured state** — no session list, no model/tool/cost data except by re-reading session JSONL. You cannot add a sidebar without inventing a second data path.
- Effort/risk: needs a pty (`node-pty@1.1.0` is a native addon: gcc + python3 present, but no pip and Python 3.14 is new for node-gyp — **unverified**). PTY resize, alt-screen redraw, and pi's capability negotiation against xterm.js are the risk surface. xterm.js handles keyboard/IME itself inside the webview, so Wayland IME is delegated to Chromium/WebKitGTK rather than pi-tui.

### B. Drive pi over RPC and render your own GUI
`pi --mode rpc` (or `RpcClient` from Node). Language-independent (`docs/rpc.md` shows a Python client).
- Capabilities: chat UI, streaming deltas, tool activity, model/thinking switching, compact, fork/clone/switch, extension dialogs.
- Gaps (documented, not guessed): no session listing; no built-in TUI slash commands; `custom()`, theme switching, editor/footer/header replacement, `onTerminalInput` all dead (`docs/rpc-extension-ui.md` §Limitations). Any extension that checks `ctx.mode === "tui"` self-disables. Strict framing rules (`docs/rpc.md` §Framing: LF only, do not use Node `readline` — it splits on U+2028).
- Effort: low for the protocol, **high** to rebuild pi's transcript rendering (markdown, diffs, tool renderers, mermaid) that `pi-tui` already has as exported components.
- Wayland specifics: none — plain pipes, no terminal involved.

### C. TypeScript SDK, in-process
`createAgentSession` / `createAgentSessionRuntime` + `SessionManager` + `DefaultResourceLoader` + `DefaultPackageManager`.
- Capabilities: everything pi has — session list/fork/switch/import, package install (`pi install` ≡ `DefaultPackageManager`), skills discovery, custom resource loaders, custom tools, full extension loading, event subscription (`message_update`, `agent_settled`). This is the only path that can own **skills sync, session history, prototype registry, dashboards** as first-class data.
- Gaps: you supply the entire UI; must re-add `codemode`/`tool_search`/MCP extensions manually (`docs/sdk.md` §Codemode/MCP); must call `session.dispose()`; after a runtime replacement (`newSession`/`switchSession`/`fork`) subscriptions must be rebound (`examples/sdk/13-session-runtime.ts` — `bindSession()` re-subscribe pattern).
- Effort: highest for UI, but the only path with no ceiling.

### D. Hybrid
Two concrete flavours, both now *documented* by the code:

**D1 — in-process pi TUI + SDK-owned chrome (no PTY, no subprocess).**
Run `InteractiveMode` with `options.terminal` set to your own `Terminal` that `write()`s ANSI into an xterm.js instance in the webview and feeds xterm.js keystrokes back via `onInput`; keep `AgentSessionRuntime`/`SessionManager` in the same Node process for the sidebar (sessions, skills, packages, prototype registry).
- Why it works: `InteractiveModeOptions.terminal` (`interactive-mode.d.ts:51-53`), `createInteractiveTui` (`tui-renderer.js:5`), interchangeable renderers (`pi-tui/README.md`).
- Why it's attractive: no PTY, no `node-pty` native build, no TTY (you bypass `resolveAppMode` entirely by never calling `main()`), full TUI fidelity, and the same process has the SDK for everything else.
- Risk: `InteractiveMode` is exported but has **no doc page** describing it as a stable host API (`docs/` covers `pi-tui` components, not `InteractiveMode` embedding). Your `Terminal` must satisfy `detectCapabilities` negotiation (DA1 / kitty-flags / OSC 10-11 replies) — **unverified** whether pi-tui degrades gracefully when your terminal never answers those queries; `setCapabilityOverrides` exists as the escape hatch. Also `formatResumeCommand` checks `process.stdout.isTTY` (`interactive-mode.js:205-207`) — cosmetic only.

**D2 — RPC/SDK session for state + pty-spawned `pi` for the main pane.** Lowest fidelity risk, keeps A's parity, adds C's data. Cost: two processes plus a PTY, and the pane's internal state is invisible to the chrome — the JSONL session file is the only shared truth (`docs/session-format.md`).

## 4. Desktop shell on this machine (Fedora 43 KDE Wayland)

| Shell | Ready-ness here | Wayland notes | Terminal widget | Native graphs later | Verdict |
|---|---|---|---|---|---|
| **Electron** (`45.8.2` on npm, reachable) | **No root needed** — npm-only, Chromium bundled; only dev download. `node`, `npm` present. | Chromium's Ozone/Wayland backend; `--ozone-platform-hint=auto` and dock/`app_id` matching via `.desktop` `StartupWMClass` are the usual friction points (**unverified** for Electron 45/kwin 6.7). | `@xterm/xterm@6.0.0` straight in, plus optional `node-pty` if you want D2. | Mermaid/D3/Cytoscape in the renderer; trivial. | **Best fit for D1.** |
| **Tauri v2** (`@tauri-apps/cli@2.13.1`) | Not installed: needs `rustc`/`cargo` (rustup, no root but ~1 GB) **and** system `webkit2gtk4.1-devel` + `gtk3-devel` via dnf (**root**). WebKitGTK 2.54.2 is available in the repo. | WebKitGTK on Wayland: IME/candidate-window behaviour is a known rough edge on GTK webviews (**unverified** on KDE 6.7). Smaller binaries, system webview. | Same xterm.js in the webview. | Same web rendering. | Good later; setup cost > Electron today. |
| **GTK4 + PyGObject** | **Works right now, no root**: `Gtk-4.0` + `Adw-1` typelibs import (`python3 -c "import gi; gi.require_version('Gtk','4.0')…"`). But **no `pip`** (`python3 -m pip` → "No module named pip"), so extra Python deps need dnf/root. | Native Wayland, best-in-class IME via GTK; KDE handles GTK4 apps fine. | **No VTE typelib installed** — `vte291-gtk4` is available in dnf but needs root. | Weak: no matplotlib/pip; would need Cairo/DrawingArea or `librsvg`. | Fine for a window, poor host for a Node-first SDK: you'd have to speak RPC to a `pi` subprocess or ship a Node sidecar. |
| GTK4 + Node addon (`node-gtk`-style) | Needs `gtk4-devel` (root) + native build; nothing installed. | Native. | VTE4 again. | Same work as Python. | Not attractive. |

## 5. Recommendation

**Build the shell as Electron + one Node main process, and start on path D1** (in-process `InteractiveMode` over a custom `Terminal` → xterm.js in the renderer, with `AgentSessionRuntime`/`SessionManager` in the same main process).

Reasoning, in priority order:
1. **Growth ceiling.** Your requirements — session history, skills sync, prototype registry, dashboards, "work with poc" — are all *data* problems. Only C/D1 give programmatic access (`SessionManager`, `DefaultPackageManager`, `DefaultResourceLoader`, session events) without a second data path. Pure A dead-ends; pure B loses extension UI and built-in slash commands that pi documents as interactive-only.
2. **Zero-friction install on this box.** Electron needs no root, no Rust, no GTK dev packages — all of which are missing here; npm already reaches the registry. Tauri and GTK+VTE both require `dnf install` with sudo.
3. **Keeps pi's TUI as the editor pane** (matching "Use pi as the editor" in `INITIAL_THOUGHTS.md`) because `InteractiveModeOptions.terminal` + interchangeable renderers let the real TUI render into a widget.
4. **Graphs and dashboards later** are a renderer-side job (mermaid is already the diagram language pi speaks — `markdown.mermaid` setting — so a webview can upgrade pi's ANSI text art to real SVG).

**Fallback if D1's `Terminal` shim fights pi-tui's capability negotiation:** same Electron shell, but start with **D2** (pty-spawned `pi` in xterm.js for the pane, SDK for the chrome) and keep the session JSONL as shared truth. That preserves every requirement except "the pane tells the sidebar what it's doing" — which can be recovered later by reading the session file.

**Do not** start with B (custom GUI over RPC): it silently loses extension `custom()` UI, theme switching, built-in TUI commands, and session listing — the exact things an agent harness needs.

## 6. Not verified from primary sources

- Whether pi-tui/`InteractiveMode` behaves acceptably when a custom `Terminal` never answers terminal capability queries (DA1, kitty-flags, OSC 10/11). `setCapabilityOverrides`/`detectCapabilities` exist but the degradation path is not documented.
- Whether `node-pty@1.1.0` builds against Node 22.22.2 with Python 3.14 and no `pip` (only relevant if you take the pty route).
- Electron 45's Wayland defaults on kwin 6.7 (native Wayland vs XWayland), fractional scaling, and `app_id`↔`.desktop` matching.
- WebKitGTK 2.54.2 IME candidate placement on KDE Plasma 6.7 Wayland.
- Whether `vte291-gtk4` exposes the VTE 4.x typelib to PyGObject in the shape GTK4 Python code expects (`Vte-3.91` vs `Vte-4.0`).
- What OpenClaw actually is and whether it embeds pi via SDK, RPC, or pty (only `README.md:21` links it).
- Whether pi's `InteractiveMode` class is supported as a stable embedding API (exported, typechecked, but no `docs/` page for it; all embedding docs point at `sdk.md` and `rpc.md`).

## 7. Open questions for the user (judgement calls)

1. How much pi-TUI fidelity do you want in the main pane — the literal pi TUI inside a widget, or native GUI widgets for transcript/editor with pi as the engine? (This is the D1-vs-C decision.)
2. Is a ~250 MB Electron runtime acceptable for the payoff of zero system setup, or would you rather `sudo dnf install webkit2gtk4.1-devel` + install Rust and go Tauri for a small binary?
3. Is a persistent Node process (the Electron main process, or a Node sidecar) an acceptable home for the agent, or must the app be a single self-contained process?
4. Should the GUI share `~/.pi/agent` with CLI `pi` (same `sessions/`, `settings.json`, skills), or keep its own config dir (`--agent-dir`/`PI_CODING_AGENT_DIR` are supported, `docs/cli.md:101`)?
5. Where should harness-owned state live — the skills manifest, prototype registry, mission/dashboard data — in this repo, or under `~/.pi/agent`?
6. v1 scope: launcher + embedded pi + session browser only, or skills sync in v1 too?
7. Distribution: run from a checkout, or ship a `.desktop` entry / Flatpak so it must integrate with the dock properly?
8. For "poc"/wayfinder shaping: should the map/decision-ticket views be read from files on disk (source of truth = files) or from a DB the app owns?

---