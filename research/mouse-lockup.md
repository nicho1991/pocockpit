# Mouse-motion lockup in the prototype — cause, cost, and the mouse-tracking policy

Research date: 2026-12-19. Resolves wayfinder #9 (follow-up to #4).
Sources (primary, read-only):

- pi `1.10.0` — `~/.pi/agent/install/releases/1.10.0/node_modules/@earendil-works/{pi-tui,pi-coding-agent}/dist/`
  (identical to the copy in the prototype's `node_modules`).
- xterm.js `6.0.0` — `@xterm/xterm/lib/xterm.js` + its `lib/xterm.js.map` source map
  (line numbers below are in the original TypeScript: `webpack://@xterm/xterm/./src/...`).
- Prototype — `~/pocockpit-prototype`, branch `prototype/terminal-shim`, commit `70d0877`
  (`main.mjs`, `renderer.js`, `preload.cjs`).
- Measurements: two throwaway harnesses (real `InteractiveMode` + fake `Terminal`, and a
  headless Electron run of the prototype driven with `webContents.sendInputEvent`), §6.

## 0. Verdict

1. **The ticket's guess about the *cause* is half right and half wrong.**
   Right: pi-tui's fullscreen mode does enable all-motion tracking (`?1000h?1002h?1003h?1004h?1006h`,
   `tui-alt-screen.js:17,195-202`), so xterm.js installs a `mousemove` listener and emits a mouse
   report on every pointer *cell* change. That is the only reason pointer motion does anything at all.
   Wrong: **a bare mouse move does not re-render the TUI.** pi-tui parses the report, hit-tests the
   layout, finds nothing to do and writes **nothing** — measured 0 terminal writes and 0 renders for
   300 moves over the transcript, the editor and the header (§2).
2. **A pointer move through the whole bridge costs ~0.3 ms of Electron-main time** (measured inside
   the prototype's `ipcMain` handler: pi-tui ≈0.05-0.1 ms of it, the rest is IPC dispatch plus the
   prototype's per-report debug log line, `main.mjs:110-113`), and Chromium coalesces motion
   to ~60 reports/s. That is ~2 % of one core — not a lockup, and not saturable: 3000 injected moves
   produced 6 reports (§2.2).
3. **Where a mouse *event* really does cost a full TUI frame** is the *drag* path: while a button is
   held, `handleSelectionMouseEvent` calls `requestRender()` (→ `contentChanged = true` → full
   component re-render of the transcript) on **every** move (`tui-alt-screen.js:1163-1172`, throttled
   to one frame per 16 ms, `tui.js:252`). Wheel was converted to a view-only render for exactly this
   reason (#9549, comment at `tui-alt-screen.js:830-832`); drag selection was not. On a long
   transcript that is 8.5 ms per frame (720 lines; a cold render of the same transcript was 55-62 ms),
   at up to 60 frames/s.
4. **Policy fix (recommended): do not enable all-motion tracking from the bridge.** Downgrade
   `CSI ?1003h` to button-motion (`?1000h ?1002h ?1004h ?1006h`) — pi-tui's own multiplexer policy
   (`tui-alt-screen.js:195-201`, CHANGELOG "Reduced fullscreen mouse event volume under tmux, Zellij
   and GNU Screen"). Verified end-to-end: 800 injected pointer moves → **0** mouse reports, 0 IPC,
   0 pi-tui work (§3). Clicks, wheel, scrollbar dragging and drag-selection keep working; the only
   loss is hover (scrollbar auto-reveal, search-nav underline).

## 1. The report path, end to end

```
pointer move
  └─ Chromium dispatches a mousemove (coalesced to ≈1 per vsync)
       └─ xterm.js CoreBrowserTerminal element 'mousemove' listener  (registered only when the
          protocol includes CoreMouseEventType.MOVE)
            └─ sendEvent() → MouseService.getMouseReportCoords() → CoreMouseService.triggerMouseEvent()
                 └─ (moves are debounced per grid cell) → triggerDataEvent("\x1b[<35;c;rM")
                      └─ Terminal.onData → renderer.js:77-79 → ipcRenderer.send('terminal:input')
                           └─ main.mjs:410-412 → IpcTerminal.pushInput (main.mjs:106-120)
                                ├─ main.mjs:110-113 logs every ESC-prefixed chunk to stdout
                                └─ pi-tui TuiBase.handleTerminalInput (tui.js:804)
                                     └─ inputListener #1: handleViewportInput (tui-alt-screen.js:113)
                                          └─ parseSgrMouseEvent → handleMouseEvent (tui-alt-screen.js:718)
```

Key citations:

| Step | Where |
|---|---|
| pi-tui writes the mouse modes into the terminal | `tui-alt-screen.js:16-18` (constants), `195-201` (`beforeTerminalStart`), written at `202` |
| all-motion is the default; button-motion only for `TMUX`/`ZELLIJ`/`STY`/`TERM=tmux*|screen*` | `tui-alt-screen.js:195-202` |
| pi-tui consumes mouse input only in fullscreen | `tui-alt-screen.js:113` (input listener), `496-543` (`handleViewportInput`) |
| xterm.js maps `?1003h` → protocol `ANY` (includes `MOVE`) | `InputHandler.ts:1930-1933` (setModePrivate), `CoreMouseService.ts:77-86` (`ANY`) |
| xterm.js adds/removes the `mousemove` listener with the protocol | `CoreBrowserTerminal.ts:743-748`; `mousemove` → `MOVE` action at `617-628`; `sendEvent` at `607-684`; always-on `mousemove` → `updateCursorStyle` at `432` |
| xterm.js debounces move reports per cell | `CoreMouseService.ts:289-334` (`triggerMouseEvent`), `311-317` (debounce), `350-359` (`_equalEvents` compares col/row) |
| pi-tui's per-report handling | `handleMouseEvent` `tui-alt-screen.js:718-783`; scrollbar hover `885-894`; selection `1112-1172`; overlay/layout dispatch `655-677`; search-nav hover `394-406` |
| pi-tui render throttling | `tui.js:252` (`MIN_RENDER_INTERVAL_MS = 16`), `744-758` (`requestRender`/`requestViewRender`), `785-801` (`scheduleRender`) |
| prototype's bridge | `main.mjs:97-101` (`#send` → `webContents.send`), `106-120` (`pushInput`), `137-143` (`write`), `410-412` (`ipcMain.on('terminal:input')`), `renderer.js:74-79` (`onOutput`/`onData`) |

## 2. What a pointer move actually costs (measured)

Harnesses are described in §6; both are reproducible.

### 2.1 pi-tui inside the main process (real `InteractiveMode`, fullscreen, 120x40)

| Input | moves | terminal writes | TUI renders | pi-tui CPU |
|---|---|---|---|---|
| bare moves over the transcript area | 300 | **0** | **0** | 0.10 ms/move |
| bare moves over the editor/status rows | 300 | **0** | **0** | 0.05 ms/move |
| bare moves along the right edge (scrollbar column) | 300 | 1 | 1 (7-12 ms) | ~0 |
| drag reports with no press first (button 32) | 300 | **0** | **0** | ~0 |
| wheel (`65`) events | 100 | 2 | 2 (~3-7 ms) | - |

Cost of a render, to size the amplification (60-message / ~720-line transcript added to the real
chat container):

| Render | ms |
|---|---|
| first full render of that transcript | 55-62 |
| forced full render (`contentChanged`, after warm-up) | 2.4-4.0 |
| view-only render (`requestViewRender`, reused component output) | 1.3-1.7 |
| drag-selection frame (`requestRender`, throttled to 16 ms) | 8.5 (100 moves in 17 ms → 1 render) |

So: **bare motion → nothing; hover transitions → one frame; drag-selection → one frame per 16 ms.**

### 2.2 Full chain in Electron (the prototype, headless, real Chromium input pipeline)

Headless Electron (`--ozone-platform=headless`, window resized with `setContentSize(1200, 800)` so
the grid is 139x42) driven with `webContents.sendInputEvent({type:'mouseMove', x, y})` — no OS
pointer involvement, no window shown, no focus taken:

| Injection | xterm reports | pi-tui writes | main per-report cost | renderer round-trip | main loop lag |
|---|---|---|---|---|---|
| 800 moves @ 6 ms (≈133/s) | 481 → **0 after the fix** (§3) | 0 | 0.30 ms (144 ms / 481) | max 2-3 ms | 96 ms baseline → 96 ms (no change) |
| 3000 moves in one burst | **6** (Chromium coalesced them) | 0 | - | max 2 ms | +12 ms |
| 500 synthetic DOM `mousemove` events | 380 (0.76/event: cell debounce) | 0 | - | - | - |
| after the sweep, 1.5 s idle | 0 new reports | 0 | - | - | - |

The 0.30 ms per report (144 ms of main-process time for the 481 reports of an 8 s sweep) breaks
down as ~0.05-0.1 ms of pi-tui (§2.1); the remainder is Electron's per-message IPC dispatch plus the
prototype's debug log line, which fires for every chunk starting with ESC — i.e. **every mouse
report** (`main.mjs:110-113`). The log line alone costs 12-14 µs when stdout drains normally
(measured in plain Node, pipe/TTY/file all ≈ the same), and it floods stdout with ~60 lines/s while
the pointer moves; its real hazard is a stdout reader that stalls (below), not its CPU cost.

### 2.3 Why the reported symptom is not explained by §2.1/§2.2

Nothing in the bare-motion path is expensive or unbounded:

- no render (so no render loop, and no "render → DOM change under the cursor → synthetic mousemove"
  feedback either: the DOM does not change at all on a move);
- no accumulation (pi-tui stores only `_lastEvent`-style state; no per-move allocation survives);
- ~60 reports/s ceiling (Chromium coalescing, measured 3000 → 6) × ~0.3 ms ≈ 2 % of one core.

Remaining explanations for the live hang, best first:

1. **The hang was drag/selection, not bare motion.** With a button held, every move renders the whole
   transcript (item 3 of §0). A 720-line transcript is already 8.5 ms/frame at 60 frames/s; a real
   session is far longer, and the first render of a big transcript measured 55-62 ms. A missed
   release (or releasing outside the window, which pi-tui's `mousePressTarget`/`mouseCapture` state
   does not always flush on) leaves the view stuck in that path. This is the same class of bug as
   #9549 (wheel saturating a core), fixed for wheel with `requestViewRender()` but not for drag.
2. **The prototype's stdout logging blocked the main process** (`main.mjs:110-113`). Node writes to
   a TTY or pipe synchronously; if the reader of main's stdout stalls (launch wrapper, IDE terminal,
   a pipe nobody drains, journal under pressure), the write blocks and *the whole app* freezes —
   exactly "locks up while the mouse moves", and it stops as soon as the pointer stops. Cheap to
   eliminate: rate-limit or delete that line. (Measured cost when draining normally: 12-14 µs/line —
   harmless; only the blocked-pipe case is fatal.)
3. **Electron/Wayland pointer handling** — not testable here without a visible window (see §7).

None of the three is fixed by pi-tui's render path; all three disappear once the app stops receiving
a report per pointer move, which is what the policy in §4 does.

## 3. Policy verified: button-motion instead of all-motion

pi-tui already contains the policy, gated on a multiplexer heuristic
(`tui-alt-screen.js:195-201`):

```js
const mouseSequence = TMUX !== undefined || ZELLIJ !== undefined || STY !== undefined ||
                      TERM.startsWith('tmux') || TERM.startsWith('screen')
  ? ENABLE_BUTTON_MOTION_MOUSE   // 1000h 1002h 1004h 1006h
  : ENABLE_ALL_MOTION_MOUSE;     // 1000h 1002h 1003h 1004h 1006h
this.terminal.write(`${ENTER_ALT_SCREEN}${DISABLE_AUTOWRAP}${this.mouseEnabled ? mouseSequence : ''}...`);
```

Verified with the harness (`FAKE_TMUX`/`FAKE_TERM`, §6):

| env | sequence pi-tui writes on entering the alt screen |
|---|---|
| `TMUX=1` | `\e[?1049h\e[?7l\e[?1000h\e[?1002h\e[?1004h\e[?1006h\e[2J\e[H\e[?25l` |
| `TERM=tmux-256color` | same (no `?1003h`) |
| neither (current prototype) | `...\e[?1000h\e[?1002h\e[?1003h\e[?1004h\e[?1006h...` |

and end-to-end in headless Electron with `TMUX=1` in the main process env: **800 injected pointer
moves → 0 reports, 0 IPC messages, 0 pi-tui time** (vs 481 reports with all-motion).

Why it works: xterm.js only installs the `mousemove` listener when the active protocol's event mask
contains `MOVE` (`CoreBrowserTerminal.ts:743-748`). `?1002h` selects `DRAG`
(`InputHandler.ts:1927-1929` → `CoreMouseService.ts:62-71`), whose mask is
`DOWN|UP|WHEEL|DRAG` — no `MOVE`. Nothing is reported for pointer motion; presses, releases, drags
(while a button is held) and the wheel still are.

What is lost with button-motion only:

| Feature | Without `?1003h` |
|---|---|
| click to position the editor cursor / expand thinking & tool blocks | works (`?1000h`) |
| drag-select text in the transcript, copy on select | works (`?1002h` drag) |
| scrollbar drag + track click | works (`?1002h` drag + press) |
| wheel scroll, Alt+wheel, scroll-to-end pill click | works |
| OSC 8 link click | works |
| **scrollbar auto-reveal on hover** (`fullscreenScrollbar: "auto"`, `tui-alt-screen.js:892-894` → `scroll-view.js:94-100` `setScrollbarActive`) | **lost** — the auto scrollbar never appears. Compensate with the setting `fullscreenScrollbar: "always"` |
| **search navigation hover underline** (`tui-alt-screen.js:394-406`) | **lost** (search still works; the buttons just don't highlight on hover) |

## 4. Options and trade-offs

| # | Option | Where it lives | Effect | Cost / risk |
|---|---|---|---|---|
| **A** | **Downgrade all-motion to button-motion**: strip `CSI ?1003h` from what pi-tui writes (or set `TMUX` in the main process env before pi-tui starts, which is pi-tui's own switch) | bridge (`IpcTerminal.write` / env in main) — one line, 3 with the env route | 0 mouse reports on pointer motion (measured); clicks/drag/wheel/selection unchanged | hover features lost (see §3); `TMUX` also appears in other pi code paths (e.g. `checkTmuxKeyboardSetup`), so prefer stripping the mode sequence |
| **B** | Keep `?1003h`, **coalesce motion reports in the renderer**: forward at most one move per animation frame / at 30 Hz, drop a move when it is the same cell as the last forwarded one | renderer (`term.onData` → small queue flushed on rAF) | keeps hover; caps IPC to ≤60 msg/s | ~15 lines in the bridge; still ~60 reports/s into pi-tui; does not fix the drag-render cost |
| **C** | **Batch/backpressure the bridge in both directions**: renderer accumulates `onData` chunks and sends one IPC message per frame; main coalesces `terminal:output` writes into a chunk queue flushed on a timer (or one `send` per pi-tui frame) | bridge | fewer IPC wakeups per frame generally (also helps streaming, not only mouse) | must preserve ordering and keep input latency below a frame; more bridge code to test |
| **D** | **Drop motion reports outside the hover-sensitive regions** (only forward bare moves when the pointer is in the scrollbar column, or when a button is held) | bridge (needs grid geometry: xterm knows `cols`, so "last column" is knowable) | keeps the scrollbar reveal, drops everything else | hard-codes a pi-tui layout assumption (the scrollbar column) into the bridge — brittle across pi versions |
| **E** | **Regular (main-screen) TUI mode** instead of fullscreen | `tuiMode: 'regular'` (pi setting) | pi-tui never enables mouse tracking at all (`TuiMainScreen`), zero mouse IPC; scrollback lives in xterm.js | loses the whole fullscreen feature set (in-TUI selection, scrollbar, search, drag-to-copy, scroll-to-end pill, per-block click expansion); not a mouse fix, a product change |
| **F** | Fix pi-tui's drag path upstream (`requestRender()` → `requestViewRender()` at `tui-alt-screen.js:1171`) so a drag frame is view-only (1.3-1.7 ms instead of 8.5-62 ms) | upstream pi (out of our control) | removes the "drag saturates a core" class | not available to us now; worth reporting upstream, and worth re-checking on every pi upgrade |
| **G** | Stop logging every ESC-prefixed input in the prototype's `pushInput` (`main.mjs:110-113`) | prototype hardening (carry into the real bridge) | removes one stdout write per mouse report (~60 lines/s flood) and the blocked-pipe freeze mode | none — it is a debug leftover |

## 5. Recommendation

1. **Adopt A as the bridge's default mouse policy**: when the bridge sees `CSI ?1003h` in the output
   stream it forwards `CSI ?1002h` state only (i.e. drop the `?1003h` mode set) — or, equivalently
   and more transparently, pass a policy flag to the bridge (`mouseMotion: 'button' | 'all'`,
   default `'button'`). This is not an ad-hoc hack: it is the same downgrade pi-tui applies for
   tmux/Zellij/screen, so pi's own behaviour under a multiplexer (which is well tested) is what the
   app gets. Ship `fullscreenScrollbar: "always"` in the app's default pi settings so nothing is lost
   visually.
2. **Keep the option open** (`mouseMotion: 'all'`) and, if hover is ever required, implement **B**
   (rAF-coalesced moves) on top — but note that with `?1003h` the drag-render cost (F) stays
   whatever it is upstream, so hover is not worth re-enabling until pi ships F.
3. **Do G unconditionally** (no per-input console logging for escape sequences; log the first N
   chunks and a rate-limited counter instead).
4. **Do C when the write path is built** (write batching / one IPC per frame): it is orthogonal to
   mouse and pays off for streaming output; keep it out of the mouse decision itself.

Expected result with A+G: pointer motion costs the app nothing at all (measured: 0 reports, 0 IPC,
0 pi-tui time), and the only mouse-driven renders left are genuine user gestures (click, drag,
wheel), which are bounded by pi-tui's 16 ms frame throttle.

## 6. How this was measured (reproducible)

All throwaway, outside both working trees (`/tmp/mouse-probe`, `/tmp/proto-probe`); nothing in
`~/pocockpit-prototype` was modified, no window was shown, the user's pointer was never moved, and
`PI_CODING_AGENT_DIR` pointed at a temp copy of `~/.pi/agent/settings.json` so the real agent dir
was not touched.

1. **pi-tui harness** (`/tmp/mouse-probe/render-cost.mjs`, `drag-cost.mjs`): imports the real
   `@earendil-works/pi-coding-agent`, builds the same `AgentSessionRuntime` as the prototype's
   `main.mjs`, constructs `InteractiveMode(runtime, { terminal: fakeTerminal, tuiMode: 'fullscreen' })`,
   wraps `tui.doRender` to time frames, then feeds SGR mouse sequences straight into the
   `onInput` callback that pi-tui registered. `PI_OFFLINE=1`; no model call.
2. **Headless Electron** (`/tmp/proto-probe`, a copy of the prototype with an instrumented
   `pushInput` and a probe driver in `main.mjs`):
   `PI_CODING_AGENT_DIR=/tmp/pi-agent-probe PROBE_MOUSE=1 PROBE_MOVES=800 PROBE_INTERVAL_MS=6 \
    ./node_modules/.bin/electron . --ozone-platform=headless --no-sandbox --disable-gpu`
   (`--ozone-platform=headless` creates no real surface, so no window appears and focus is not
   taken; `win.setContentSize(1200, 800)` gives a real 139x42 grid; motion is injected with
   `webContents.sendInputEvent({type:'mouseMove'})`, i.e. through Chromium's real input pipeline).
   Add `TMUX=1` to the env to reproduce the button-motion policy (0 reports).
3. **Policy check** (`/tmp/mouse-probe/mouse-policy.mjs`): same harness with `TMUX`/`TERM` varied,
   printing the alt-screen write.

## 7. Not verified / carry-forward

- **Not reproduced**: a hard lockup from *bare* pointer motion. If it recurs, capture whether a
  button was held (drag) and whether main's stdout was being read (log flood). A cheap
  discriminator: run the prototype with stdout redirected to a file — if the freeze disappears, it
  was the blocked-stdout path (item 2 of §2.3).
- **Real Wayland pointer path** (`--ozone-platform=wayland`, visible window): not exercised (no
  visible window / no focus stealing). Chromium coalesces motion to vsync in every backend, so the
  rate ceiling should hold, but this is inference.
- **Transcript shapes measured** were synthetic (long `Text` blocks and the real startup screen);
  real assistant markdown/tool components are heavier per frame, which makes F worse, not better.
- **Long drag-selection** on a long transcript was not measured end-to-end in Electron (the drag
  render cost was measured through the pi-tui harness).
- Upstream: report the drag path (`handleSelectionMouseEvent` → `requestRender()`) to pi — the same
  one-line class of fix as #9549 for the wheel.
- The bridge's `terminal:output` path is one IPC message per pi-tui write with no batching
  (`main.mjs:97-101`); that is not a mouse issue but is worth doing (option C).
