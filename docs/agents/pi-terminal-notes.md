# Pi 1.10.0 terminal input notes

Reference for UI/input work: the key bindings pi 1.10.0 and pi-tui actually implement, and the keyboard-protocol constraint that shapes how the renderer forwards keys. Learned from live tests and `node_modules/@earendil-works/pi-tui/dist/keys.js`; implemented in commit `6e654cb` (PR #35). Do not re-derive these — check here first.

## Key bindings (pi 1.10.0)

- **Enter** submits; **Shift+Enter** inserts a newline.
- **Esc** interrupts streaming.
- **Ctrl+C** clears the editor / exits editor mode (double Ctrl+C quits); it is **not** interrupt and must never be hijacked for copy.
- **Ctrl+D** exits.
- **Ctrl+J** inserts a newline.

## Kitty keyboard protocol / Shift+Enter

- xterm.js 6 has **no** kitty keyboard protocol support; `src/main/terminal-bridge.ts` therefore declares `readonly kittyProtocolActive = false` so pi-tui uses legacy key encoding. Leave it `false` unless the terminal gains real kitty support.
- pi-tui only matches `shift+enter` when it arrives as a CSI-u / modifyOtherKeys sequence, not the legacy `\r` xterm emits for Shift+Enter.
- `src/renderer/renderer.ts` intercepts Shift+Enter and writes the modifyOtherKeys sequence `\x1b[27;2;13~` (`SHIFT_ENTER_SEQUENCE`) directly to the terminal. With `kittyProtocolActive = false`, this is why the renderer owns the chord rather than the bridge.
- While a Session is generating, `src/main/session-worker.ts` translates Enter to Alt+Enter (followUp queue) and Alt+Enter to Enter (steer) against the worker's live generating state before pushing input to pi-tui's terminal.
