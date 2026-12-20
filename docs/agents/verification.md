# UI Verification

Use this for any change that touches the window, terminal rendering, input, desktop install/uninstall, or the renderer/main bridge.

Automated tests live in `tests/` and run via `npm test`, which is part of `npm run check`; they cover the pure modules and the desktop install/uninstall scripts, and there is still no smoke script. Verification is the static gate (`npm run check`, `npm run build`) plus the written manual acceptance checklist below, applied identically to `npm start` and the installed desktop entry.

Use `pi-terminal-notes.md` for pi 1.10.0 key bindings and keyboard-protocol facts before changing input handling.

## Ask first: explicit handoff for live desktop tests

Live-desktop checks take over the user's desktop. Before any live GUI test on the user's display that launches a visible window, moves or clicks the pointer, types, steals focus, or takes screenshots, the agent must ask the user for permission, state the commands and actions it will perform, and wait for an explicit handoff. Without that handoff, only headless work is allowed: `npm run check`, `npm run build`, `npm install`, and static inspection.

In particular, `npm start` and `electron-vite dev` open a real window on the session's display (`--rendererOnly` still launches Electron in electron-vite 6 — do not treat it as headless). Never run them, or take screenshots of the running app, unless the user has explicitly handed over the desktop for that run — ask first and wait. Do not treat a headless or synthetic check as proof of real input handling.

## Manual acceptance checklist (MVP)

Run the same checklist for `npm start` and for the installed desktop entry (`npm run install-app`, launched from the KDE app grid/dock), after explicit handoff:

- **Lifecycle:** launch from the dock/app grid and via `npm start`; the window appears in the dock; minimise/restore works; maximise/restore works; the header controls (arrow-down/up/x) work; double-clicking the header toggles maximise; closing the window quits the app cleanly; relaunching works; a second launch focuses the existing window.
- **Chrome/theme:** the frameless header shows the icon left, "Pocockpit" centred, and controls right; switching the system light/dark appearance updates xterm and the header; dragging the header moves the window; resize edges work on Wayland.
- **Session fidelity:** typing a prompt streams the response and shows tool calls; Enter submits, Shift+Enter inserts a newline, Esc interrupts, Tab autocomplete works, and Ctrl+C stays pi's clear/exit and is never hijacked for copy; `/` commands and `/skill:` commands work; `/login` works in the pane; `/session` and `/settings` render; resizing reflows the TUI; copy/paste (Ctrl+Shift+C/V) works under Wayland and Ctrl+C must not copy; sessions started in the app are visible to terminal `pi` (`/resume`) and vice versa; the last-used directory is recorded in app state on session start and restored on relaunch, else `$HOME`.
- **Robustness:** no-auth startup shows pi's own message; a runtime exit or crash shows the status panel with Restart; an invalid `.desktop` install fails loudly; uninstall removes only the `.desktop` file and the icon.

Mark checklist items that the current change cannot exercise yet as "not applicable yet" and say why.

## Required before opening a PR

1. **Static gates:** run `npm run check` (typecheck, lint, format and tests) and `npm run build` and record the results.
2. **Live check (only after explicit handoff):** walk the checklist items the change affects on a real display, for both `npm start` and the installed desktop entry when the install path is touched. Ask first, state the commands and actions, and run them only once the user hands over the desktop.
3. **Record evidence in the PR:** commands run and their results, a screenshot or short GIF for any visible UI change, and known platform limits (Wayland, fractional scaling, KDE version, or journeys not exercised). If no handoff was given, record live verification as pending under Known limits instead of claiming it passed.

## Briefs and reviews

- **Implementer and spec-reviewer briefs** for UI/bridge work must list every user journey from the spec that the change touches and require evidence for each that applies. They must also restate the ask-first rule: no live GUI test, screenshot, or `npm start` until the user explicitly hands over the desktop and the agent waits for the go-ahead; until then only headless checks are allowed. Time boxes, checkpoints, and timeout recovery follow `../docs/agents/delegation.md`.
- **Spec reviewers** walk the affected journeys against the PR's recorded demo/evidence, including exit/removal and relaunch. Reviewers must not take over the live desktop themselves without the same explicit handoff.
