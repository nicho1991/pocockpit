# Sandbox UI mock proof fixtures

Live-UI test double for the Pocockpit Sandbox feature, used by ticket #88 to
prove the Sandboxes tab, Draft opt-in, agent Session tools, and restart
reconciliation inside the outer KDE Sandbox. Rootless Podman and
`/dev/dri/renderD128` are owned by the host, so the outer Sandbox cannot create
nested Harness Sandboxes; these fixtures supply the inner Sandbox backend
through the app's existing CLI seams:

- a fake `podman` placed first on `PATH` (the app runs `execFile('podman', ...)`)
- a fake `kde-harness` placed at `<appPath>/tools/kde-sandbox/kde-harness`
  (the app resolves the Harness from its own app path)
- a scripted local OpenAI-compatible mock model so the real pi Session makes
  real `sandbox_status`, `sandbox_screenshot`, and `present_artifact` tool calls

No product code is modified by these fixtures. The staged app is a copy of the
built `dist/` at `/tmp/pocockpit-mock` with `node_modules` symlinked to `/work`,
so the real main process, renderer, Session workers, extensions, and tools run
unchanged.

## Files

- `fake-podman.py` — `podman ps`/`podman inspect` backed by
  `$POCOCKPIT_MOCK_ROOT/containers/*.json`; reads `mode.json` for the global
  Podman-unavailable failure.
- `fake-kde-harness.py` — `start`, `stop`, `screenshot`, `launch`, `windows`,
  and `run` for the mock Sandbox: writes container records, the runtime
  `nested-ready.json`/`state.json` files, and the Outbox layout the app
  observes. `screenshot` copies `$POCOCKPIT_MOCK_ROOT/screenshot-template.png`
  into the Outbox and prints the host path.
- `mock_llm.py` — stdlib HTTP SSE server for the `mock` provider in
  `mock-models.json`. A prompt containing `SANDBOX-DEMO` triggers
  `sandbox_status` → `sandbox_screenshot {"filename":"agent-shot.png"}` →
  `present_artifact` with the returned host path, then a final summary. Other
  prompts get a plain-text reply.
- `mock-settings.json`, `mock-models.json`, `seed-session.jsonl` — scratch pi
  agent dir (`PI_CODING_AGENT_DIR`) with the `mock-1` model and one seeded
  Session in `/work`.
- `stage_mock.py` — runs inside the outer Sandbox; builds `/tmp/pocockpit-mock`,
  `/tmp/mock-bin/podman`, `/tmp/pi-mock/agent`, `/tmp/pocockpit-mock-state`, and
  `/tmp/pocockpit-mock/run-app.sh`.
- `mock_control.py` — mutates mock state from inside the Sandbox: `mode`
  (`--start-delay`, `--start-building`, `--podman-failure`,
  `--clear-podman-failure`), `seed`, `set-state`, and `snapshot`.

## Running the proof inside an outer KDE Sandbox

From the worktree root on the host (the repo mount is used as `/work`):

```bash
npm ci
npm run build
mkdir -p /tmp/sandbox-proof/out
./tools/kde-sandbox/kde-harness start --name pocockpit-ui \
  --repo . --out /tmp/sandbox-proof/out

# A readable PNG for the mock screenshot tool; refresh it with a real outer
# screenshot of the live app right before the agent tool prompt.
./tools/kde-sandbox/kde-harness screenshot --name pocockpit-ui \
  /tmp/sandbox-proof/out/mock-screenshot-template.png

./tools/kde-sandbox/kde-harness run --name pocockpit-ui -- \
  python3 /work/tools/kde-sandbox/proofs/sandbox-ui-mock/mock_control.py \
  seed inventory-demo --state running --repo /work

./tools/kde-sandbox/kde-harness run --name pocockpit-ui -- \
  python3 /work/tools/kde-sandbox/proofs/sandbox-ui-mock/stage_mock.py

./tools/kde-sandbox/kde-harness run --name pocockpit-ui -- sh -c '
  cp /out/mock-screenshot-template.png \
    /tmp/pocockpit-mock-state/screenshot-template.png
  nohup python3 /tmp/pocockpit-mock/mock_llm.py --port 8899 \
    --log /tmp/pocockpit-mock-state/llm-log.jsonl \
    >/tmp/pocockpit-mock-state/mock-llm.out 2>&1 &
'

./tools/kde-sandbox/kde-harness launch --name pocockpit-ui -- \
  /tmp/pocockpit-mock/run-app.sh
```

Drive the real UI with `kde-harness click/type/key/screenshot/windows`. The
wrapper `exec`s `node_modules/electron/dist/electron` directly so the launched
pid matches the Nested Desktop window pid that `launch` waits for; do not use
`node_modules/.bin/electron` (it childs the real binary).

Set `mode.json` from the host with:

```bash
./tools/kde-sandbox/kde-harness run --name pocockpit-ui -- \
  python3 /work/tools/kde-sandbox/proofs/sandbox-ui-mock/mock_control.py \
  mode --start-delay 8 --start-building 1
```

## Missing-DRM presentation

The app checks `existsSync('/dev/dri/renderD128')` in the Electron main
process. The Ozone Wayland client needs that render node to create its window,
so the wrapper's `MOCK_HIDE_DRM=1` mode starts Electron in a private user and
mount namespace (`unshare -rm`, adding `--no-sandbox` for the root-in-userns
Chromium check), creates the window, and then mounts a tmpfs over `/dev/dri`
from a background child after `MOCK_HIDE_DRM_DELAY` seconds (default 5). The
next observer poll sees the render node missing and renders the
`Cannot start Sandboxes — DRM render node /dev/dri/renderD128 is missing`
banner with Start disabled while inventory and Terminate stay usable.

```bash
./tools/kde-sandbox/kde-harness launch --name pocockpit-ui -- \
  env MOCK_HIDE_DRM=1 /tmp/pocockpit-mock/run-app.sh
```

## Limits

- The mock Sandbox has no inner Nested Desktop: `sandbox_screenshot` copies a
  real PNG from the outer desktop instead of capturing an inner display, and
  `launch` returns a fixed window JSON without starting an app.
- `inventory-demo` and later sandbox names are mock containers; the host
  Podman state is untouched. Stop the outer Sandbox to remove all mock state.
- The agent tool call is genuine (real pi extension, real harness CLI args,
  real Outbox containment check) but the model is deterministic, not a real
  LLM; the `terminals` transcript shows the mock model id `mock-1`.
- `fd`/`rg` are absent from the clean offline Sandbox and pi logs
  `fd not found` / `ripgrep not found` warnings; unrelated to Sandboxes.
