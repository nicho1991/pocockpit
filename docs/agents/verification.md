# UI Verification

Use this for any change that touches the window, terminal rendering, input, desktop install/uninstall, or the renderer/main bridge.

Automated JS/TS tests live in `tests/` and run via `npm test`, and Sandbox Python tests live in `tools/kde-sandbox/tests/` and run via `npm run test:sandbox`; both are part of `npm run check`. The JS/TS tests cover the pure modules and the desktop install/uninstall scripts, and there is still no smoke script. Verification is the static gate (`npm run check`, `npm run build`) plus the manual acceptance checklist below, applied identically to `npm start` and the installed desktop entry, with live checks in the KDE Sandbox by default and real proof in the PR.

Use `pi-terminal-notes.md` for pi 1.10.0 key bindings and keyboard-protocol facts before changing input handling.

## Live testing: KDE Sandbox by default

Live GUI, input-injection, and install checks use the KDE Sandbox by default: `tools/kde-sandbox/kde-harness`, following `../docs/agents/live-desktop-testing.md` and `docs/agents/kde-sandbox.md`. The Sandbox runs a Nested Desktop with the Plasma panel/tray while leaving the host desktop, config, and input devices untouched. Pocockpit has no smoke script; drive it with the harness for real input and install checks where applicable. Rootless Podman and the DRM render node cannot nest, so proving Pocockpit's own Sandbox UI and agent tools inside a Sandbox uses the mock fixtures in `tools/kde-sandbox/proofs/sandbox-ui-mock/README.md` (see `docs/agents/kde-sandbox.md`).

Host desktop is fallback only: for host-specific or OS-level claims the Sandbox cannot prove (e.g. SDDM/login, logind seats, portals, systemd user services, kernel/driver), or when the Sandbox cannot run (missing rootless Podman or `/dev/dri/renderD128`). Fallback still requires explicit handoff and the host safety rules in `../docs/agents/live-desktop-testing.md`. Before any live GUI test on the user's display that launches a visible window, moves or clicks the pointer, types, steals focus, or takes screenshots, the agent must ask the user for permission, state the commands and actions it will perform, and wait for an explicit handoff. Without that handoff, only headless work is allowed: `npm run check`, `npm run build`, `npm install`, and static inspection.

## Recordings for multi-step GUI proof

For multi-step GUI proof on the Nested Desktop, one short click-through
recording per user flow is the preferred evidence: a clip shows the app opening,
accepting input, and reaching the result, where single screenshots only give a
pile of near-identical frames. Do not ship an image wall of per-step screenshots;
attach a small number of clips plus a manifest. Start a recording with
`sandbox_record_start` (1–30 s ceiling, 2–15 fps, silent VP9 WebM in the Outbox),
drive the Nested Desktop with the normal launch/input tools, stop with
`sandbox_record_stop`, and publish the returned host path immediately with
`present_artifact` as a `file` Artifact. Keep `sandbox_screenshot` for
single-frame checks. See [`kde-sandbox.md`](kde-sandbox.md) for the Harness
commands and limits.

**A recording runs on wall-clock time, including the seconds between your tool
calls.** A 12 s clip can auto-stop while the model is still thinking before the
next click lands, leaving a blank clip. Prepare the flow so the whole sequence
executes in one host-side bash command (a shell sequence of
`./tools/kde-sandbox/kde-harness click`/`type`/`key`/`sleep` commands) while the
recording runs; `sandbox_run` executes inside the container, where the Harness
is not installed. Do not rely on one agent tool call per click inside a clip.
Stop the recording after the script, then check the clip's returned
duration/frame count and extract one or two frames to confirm it shows the
states.

**Assert state as text before reading an image.** First call `sandbox_a11y` for
the Nested Desktop's accessibility tree as text (roles, names, text, and node
bounds; `kde-harness a11y` for the same data as JSON); also read the app's
`state.json`, mock log, or `sandbox_windows` output directly. Take these cheap
text/`sandbox_a11y` snapshots for every state before starting or extracting a
recording clip; clips supplement text evidence, they do not replace it. Read a
screenshot or video frame only to confirm what text cannot show, and prefer
assertions on the `sandbox_a11y` text over per-step screenshots. Most clicks
need no image read at all.

GitHub cannot embed WebM, so attach proof derived on the host from the Outbox
`.webm` (the recording itself stays out of the repository):

```bash
# Animated GIF (palettegen/paletteuse) for inline PR proof
ffmpeg -y -i final.webm -vf \
  "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" \
  final.gif

# Tiled contact sheet of one frame per second (a quick skim aid, not the proof)
ffmpeg -y -i final.webm -vf "fps=1,scale=480:-1,tile=4x3" -frames:v 1 contact-sheet.png
```

`sandbox_record_stop` returns the actual clip duration, fps, and frame count;
cross-check them against `ffprobe`. Inspect extracted frames yourself before
claiming what the clip shows, and report the clip's duration, codec, resolution,
frame rate, and size.

`npm start` and `electron-vite dev` open a real window on the session's display (`--rendererOnly` still launches Electron in electron-vite 6 — do not treat it as headless). On the host desktop they are fallback-only after explicit handoff; in the Sandbox use the harness for the app under test where applicable. Never run them on the host or take screenshots of the running app unless the user has explicitly handed over the desktop for that run — ask first and wait. Do not treat a headless or synthetic check as proof of real input handling.

## Manual acceptance checklist (MVP)

Run the same checklist for `npm start` and for the installed desktop entry (`npm run install-app`, launched from the KDE app grid/dock). Run it in the KDE Sandbox by default; host desktop only after explicit handoff and the host safety rules in `../docs/agents/live-desktop-testing.md`:

- **Lifecycle:** launch from the dock/app grid and via `npm start`; the window appears in the dock; minimise/restore works; maximise/restore works; the header controls (arrow-down/up/x) work; double-clicking the header toggles maximise; closing the window quits the app cleanly; relaunching works; a second launch focuses the existing window.
- **Chrome/theme:** the frameless header shows the icon left, "Pocockpit" centred, and controls right; switching the system light/dark appearance updates xterm and the header; dragging the header moves the window; resize edges work on Wayland.
- **Session fidelity:** typing a prompt streams the response and shows tool calls; Enter submits, Shift+Enter inserts a newline, Esc interrupts, Tab autocomplete works, and Ctrl+C stays pi's clear/exit and is never hijacked for copy; `/` commands and `/skill:` commands work; `/login` works in the pane; `/session` and `/settings` render; resizing reflows the TUI; copy/paste (Ctrl+Shift+C/V) works under Wayland and Ctrl+C must not copy; sessions started in the app are visible to terminal `pi` (`/resume`) and vice versa; the last-used directory is recorded in app state on session start and restored on relaunch, else `$HOME`.
- **Robustness:** no-auth startup shows pi's own message; a runtime exit or crash shows the status panel with Restart; an invalid `.desktop` install fails loudly; uninstall removes only the `.desktop` file and the icon.
- **Visual parity:** when the change touches a UI that has a settled prototype variant in its spec or ADR, compare each rendered state against that variant (layout, component states, labels, spacing, and copy). Record the variant reference and any intentional deviations; an unrecorded deviation is a finding.

Mark checklist items that the current change cannot exercise yet as "not applicable yet" and say why.

## Required before opening a PR

1. **Static gates:** run `npm run check` (typecheck, lint, format, tests, and Sandbox Python tests) and `npm run build` and record the results.
2. **Live check in the KDE Sandbox by default:** walk the checklist items the change affects in the Sandbox for both `npm start` and the installed desktop entry when the install path is touched. Host desktop is fallback only for host-specific or OS-level claims or when the Sandbox cannot run; ask first, state the commands and actions, and run it only once the user explicitly hands over the desktop and the host safety rules apply.
3. **Record real proof in the PR per `../../../docs/agents/proof-and-review.md`:** exact commands and results, a screenshot, or a short GIF or recording-derived GIF/contact sheet for multi-step GUI flows, showing the real interaction/state (for example the running terminal with typed input/response plus panel/dock/tray where relevant) and environment, manifest/transcript or key artifacts, and known platform limits (Wayland, fractional scaling, KDE version, or journeys not exercised). Weak proof (idle state, text-file wall, marker-dominated frame, or missing desktop chrome) blocks the PR; do not claim live verification without real proof. If no Sandbox run and no handoff were possible, record the missing live verification under Known limits instead of claiming it passed.
4. **Visual-parity acceptance:** take cheap text/`sandbox_a11y` snapshots of each rendered state before recording clips. When the spec or ADR settles a prototype variant, the reviewer compares every rendered state the change touches against that settled variant and records any intentional deviation. Before declaring the PR ready, the parent inspects at least one frame for every state the change touches (text/`sandbox_a11y` snapshot first, then a clip or extracted frame); an uninspected state or unreviewed visual-parity deviation blocks PR readiness.

## Briefs and reviews

- **Implementer and spec-reviewer briefs** for UI/bridge work must list every user journey from the spec that the change touches and require evidence for each that applies. They must also restate the live-testing rule: live checks default to the KDE Sandbox; host-desktop fallback (including `npm start` and screenshots) requires explicit user handoff and the host safety rules in `../docs/agents/live-desktop-testing.md`, and the agent waits for the go-ahead; until then only headless checks are allowed. Time boxes, checkpoints, and timeout recovery follow `../docs/agents/delegation.md`.
- **Spec reviewers** walk the affected journeys against the PR's recorded demo/evidence, including exit/removal and relaunch, and apply the human-acceptance test in `../../../docs/agents/proof-and-review.md`: weak proof (idle state, text-file wall, marker-dominated frame, or missing desktop chrome) is a blocking finding. Reviewers must not take over the host desktop themselves without the same explicit handoff; use the KDE Sandbox by default.
