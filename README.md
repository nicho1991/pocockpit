# Prototype: pi `InteractiveMode` → custom `Terminal` → xterm.js (wayfinder #4)

**Question (from issue #4, D1 of the pi-in-GUI research):** does the real pi
`InteractiveMode` (constructed from an `AgentSessionRuntime` +
`DefaultResourceLoader` in the Electron main process) render correctly into
xterm.js through a custom `Terminal` implementation?

**This is throwaway prototype code.** It exists to answer that question on this
machine (Fedora 43 / KDE Plasma 6.7.5 Wayland). No tests, no persistence, no
polish. State is in memory; cwd defaults to `os.homedir()`.

## Run it

```sh
npm install
npm start          # electron . --ozone-platform=wayland
```

Optional env vars:

| Var | Default | Meaning |
| --- | --- | --- |
| `POCOCKPIT_CWD` | `os.homedir()` | Working directory pi runs in (same flag as changing cwd for `pi`). |
| `POCOCKPIT_TUI_MODE` | pi setting | `fullscreen` (alt screen, pi's default) or `regular` (normal screen + xterm scrollback). |
| `POCOCKPIT_AUTOTEST=1` | off | Scripted smoke test: types, backspaces, runs `/session`, opens/closes `/settings`, resizes the xterm grid, pastes via bracketed paste, sends Escape/Ctrl+C, logs buffer snapshots, then quits the app. |
| `POCOCKPIT_AUTOTEST_QUIT=0` | quit | Keep the window open after the autotest finishes. |

The app shares the real CLI config: `agentDir = getAgentDir()` (`~/.pi/agent`),
so auth, settings, sessions, skills, prompt templates, themes, packages and
extensions are the ones the installed `pi` sees. The CLI's built-in
`codemode` / `tool_search` / `mcp` extensions are added to the resource loader
factories (SDK sessions do not load them automatically), and `InteractiveMode`
binds extensions during `init()`.

## Files

- `main.mjs` — Electron main (ESM). Creates the window, waits for the renderer's
  xterm size, builds the pi runtime, constructs `InteractiveMode(runtime, { terminal })`,
  and runs `init()` + `run()`.
  - `IpcTerminal` implements the `@earendil-works/pi-tui` `Terminal` interface:
    `write()` → IPC `terminal:output` → xterm.js; xterm.js `onData` → IPC
    `terminal:input` → `onInput`; renderer `onResize` → `Terminal.resize()` →
    pi-tui `onResize`; cursor ops are the same ANSI escapes `ProcessTerminal`
    writes; `setTitle`/`setProgress`/`setProgramStatus` implemented;
    `kittyProtocolActive` is always `false`; `start()`/`stop()` also emit
    bracketed paste `CSI ?2004h/l` (which `ProcessTerminal` normally does).
- `preload.cjs` — minimal context-isolated bridge (`window.pocockpit`).
- `index.html` — xterm.js + xterm.css via relative `node_modules` files,
  visible full-window container.
- `renderer.js` — xterm.js `Terminal` + `FitAddon`; `ResizeObserver` → `fit()` →
  resize IPC; `onData` → input IPC; optional `runAutotest()`.
- `package.json` — `type: module`, `"start": "electron . --ozone-platform=wayland"`.

Flow:

```
pi InteractiveMode ── Terminal.write ──▶ IpcTerminal ── IPC ──▶ xterm.js write
pi-tui onInput  ◀── Terminal.pushInput ◀── IpcTerminal ◀── IPC ◀── xterm.js onData
pi-tui onResize ◀── Terminal.resize    ◀── IpcTerminal ◀── IPC ◀── ResizeObserver/FitAddon
```

Because xterm.js answers terminal queries on `onData` and those answers are fed
back into pi's input handler, the normal pi-tui negotiation works: xterm.js
replied to pi's OSC 10/11/4 color queries and DA1 (`CSI c`), and pi consumed
them (no escape-code garbage in the editor).

## Verified by running it headlessly here

Run with `POCOCKPIT_AUTOTEST=1` and inspect stdout. Evidence from the runs:

- **Startup**: pi 1.10.0 loads, `AgentSessionRuntime` created with
  `cwd=/home/nicholas`, `agentDir=/home/nicholas/.pi/agent`; `InteractiveMode`
  constructed (`tuiMode` from settings → fullscreen); `init()` reaches `done`,
  model `opencode-go/deepseek-v4.1-flash`, active tools `read, bash, edit, write`.
- **Render**: xterm.js buffer snapshots show the real pi startup screen: logo/
  version, "escape interrupt · ctrl+c/ctrl+d clear/exit · / commands · ! bash",
  the loaded Skills, Prompts and Extensions lists from this machine, borders,
  `~` line, footer `0.0%/1.0M (auto) … (opencode-go) deepseek-v4.1-flash • high`.
- **Terminal queries**: xterm.js emitted `ESC ]10;rgb:…`, `ESC ]11;rgb:…`, 16
  palette replies (`ESC ]4;n;rgb:…`) and `ESC [?1;2c` (DA1); pi consumed all of
  them and applied terminal colors to the theme. No stray characters appeared in
  the editor.
- **Typing / editing**: `abc` → `abd` after backspace + `d`; `/session` opened
  autocomplete (`→ session Show session info and stats`), Enter rendered the
  real Session Info panel; Escape + backspaces cleared the editor.
- **Overlay / selector**: `/settings` rendered the settings list with
  `Type to search · enter/space to change · escape/ctrl+c to cancel`; Escape
  closed it and restored the transcript.
- **Ctrl+C**: cleared a non-empty editor without exiting pi.
- **Paste**: xterm.js `paste()` (bracketed paste `ESC [200~…201~`) inserted text
  into pi's editor correctly.
- **Resize**: `term.resize(100, 30)` → IPC → pi re-rendered wrapped layout at
  100×30 (cursor moved, long path wrapped); resizing back restored 141×N. The
  renderer also saw the window's initial grid settle from 42 to 40 rows via
  `ResizeObserver` → `fit()` → IPC, and pi re-rendered.
- **Alt screen vs scrollback**: default fullscreen: xterm.js `buffer.type ===
  'alternate'`, output begins `ESC [?1049h … ESC [2J ESC [H`; `POCOCKPIT_TUI_MODE=regular`:
  `buffer.type === 'normal'` and xterm's buffer length grew with `/session`
  output (scrollback in xterm). Both rendered the TUI.
- **Clean shutdown**: autotest `app.quit()` runs `InteractiveMode.stop()` then
  `runtime.dispose()`; `Terminal.stop()` is called (twice, pi re-enters), the
  empty session JSONL created at startup is removed. `SIGTERM` to the Electron
  main process is handled by pi's signal shutdown (`Terminal.stop()`), process
  exits; killing the `npm` wrapper does not forward (kill the Electron main pid).
- **Capability forcing**: with `env -u TERM -u COLORTERM -u TERM_PROGRAM`
  (GUI-launch-like), `getCapabilities()` still reports
  `{"images":null,"trueColor":true,"hyperlinks":true}` because main sets
  `COLORTERM`, `PI_HYPERLINKS`, `PI_IMAGE_PROTOCOL` defaults when unset.

## Not verified / needs a human eyeball

- **Visual appearance**: actual colors, font metrics, cursor/cell alignment,
  scrolling feel, fractional scaling, multi-monitor — only buffer text and raw
  writes were inspected, never pixels.
- **Real keyboard**: the autotest drives `term.input()`; real DOM key events on
  the hidden textarea were not exercised (no human at the keyboard, and
  `sendInputEvent` on Wayland focus was not attempted). Check Enter, Shift+Enter
  (newline — pi-tui relies on legacy encoding here, see gotchas), Tab
  autocomplete, Ctrl+P/Ctrl+O, Esc, arrows, Alt+←/→, Ctrl+R, and mouse
  click/wheel/drag selection in the transcript.
- **IME**: no ibus/fcitx daemon is running on this box. Chromium's Wayland
  text-input-v3 path handles the hidden textarea; candidate-window placement
  after a real composition is unverified (and remember the research note: never
  call `win.setPosition()` on Wayland).
- **Clipboard shortcuts**: there is no app menu, so xterm.js's DOM `copy`/`paste`
  are not bound to Ctrl+Shift+C / Ctrl+Shift+V; Ctrl+C reaches pi. Need explicit
  menu/accelerator wiring (or use pi's own `/copy` and right-click paste, which
  shell out to `wl-copy`/`wl-paste` — installed here — with
  `WAYLAND_DISPLAY`/`XDG_RUNTIME_DIR` inherited by Electron main).
- **Streaming model output / tools / extension dialogs**: no model prompt was
  sent (no API spend); only session-local UI paths were driven. Streamed
  assistant markdown, tool renderers, extension `custom()` overlays and
  `/resume`, `/fork` etc. should render since they use the same `Terminal`, but
  are not exercised by the autotest.
- **Kitty keyboard protocol**: xterm.js 6.0.0 does not implement it;
  `kittyProtocolActive` is hard `false`, so pi-tui uses legacy key encoding.
  The `modifyOtherKeys` fallback (`CSI > 4;2m`) that `ProcessTerminal` would
  enable when DA1 confirms no Kitty support is also not emitted by this shim.
  Check whether Shift+Enter / modified keys behave acceptably; if not, port
  `queryAndEnableKittyProtocol` behaviour or use kitty-capable transport.
- **Images/graphs**: `images: null`; kitty/iTerm2 image protocols and cell-size
  queries are not supported by xterm.js here. Mermaid stays pi's ANSI text art.
- **`setProgramStatus` (OSC 7501) and progress (OSC 9;4)**: stored / written,
  but xterm.js ignores those OSCs (no visual terminal-tab/program status).
- **`formatResumeCommand`**: pi checks `process.stdout.isTTY`, which is false in
  Electron main, so the "To resume this session" shell hint is omitted.

## Gotchas / what needed forcing

1. **Bracketed paste is the Terminal's job.** `ProcessTerminal.start()` emits
   `ESC [?2004h` itself; without doing that in `IpcTerminal.start()`, xterm.js
   paste is not wrapped in `ESC [200~…201~` and multi-line paste breaks. Fixed
   in `IpcTerminal.start()/stop()`.
2. **Capability detection is env-based**, and a GUI launch has no `TERM` /
   `COLORTERM`. Main forces `COLORTERM=truecolor`, `PI_HYPERLINKS=1`,
   `PI_IMAGE_PROTOCOL=none` when unset. `InteractiveMode`'s constructor then
   applies `settings.terminal` overrides via `setCapabilityOverrides`.
3. **Do not rely on `ProcessTerminal`**: nothing calls
   `process.stdin`/`setRawMode`; Electron main has no TTY, so stdin/stdout
   checks in pi (`process.stdin.isTTY` etc.) evaluate false — harmless here, but
   review anything in pi that branches on `isTTY`.
4. **PowerShell/Win32 `getNativePlatformHelper`** is not used; clipboard and
   spelling helpers that require a native terminal may no-op. On Linux pi's
   clipboard shells out to `wl-copy`/`wl-paste` from the main process environment.
5. **`restoreOnExit`** is best-effort over IPC: the renderer may already be gone
   when `process.on('exit')` fires, so terminal mode resets are not guaranteed
   on hard kills. `stop()` on graceful exits works.
6. **`app.on('before-quit')`** needs `preventDefault()` and async
   `InteractiveMode.stop()` / `runtime.dispose()` to shut down cleanly.
7. **Empty session files**: `SessionManager.create(cwd)` writes a session JSONL
   under `~/.pi/agent/sessions/--<cwd>--/` for each launch; graceful dispose
   removes it, a hard kill may leave an empty one behind.
8. **Electron/Wayland notes**: `--ozone-platform=wayland` on the command line
   selects native Wayland; no `win.setPosition()` anywhere. Chromium wrote
   benign `gpu_persistent_cache` / `disk_cache` stderr noise on some runs.

## Verdict for issue #4

**D1 holds for rendering.** The real `InteractiveMode` renders correctly into
xterm.js through a ~200-line IPC `Terminal`, including startup, typing,
autocomplete, slash-command panels, overlay dialogs, bracketed paste, resize and
both TUI modes. No PTY and no `node-pty` were needed. Remaining risk is limited
to (a) visual/IME/keyboard check with a human, (b) clipboard shortcut wiring
(xterm.js has no default bindings without a menu), and (c) kitty keyboard
protocol/images being unavailable in xterm.js (graceful degradation, not a
blocker).
