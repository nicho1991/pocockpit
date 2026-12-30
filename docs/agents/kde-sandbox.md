# KDE Sandbox agents guide

Use the **Sandbox** as the preferred default for live GUI, input-injection,
and install-script checks from now on; host-desktop handoff is fallback only
when the Sandbox cannot prove a host-specific or OS-level claim. Each Sandbox is one ephemeral rootless-Podman container
with its own **Nested Desktop** (headless sway hosting nested KWin plus the
Plasma shell: desktop wallpaper, bottom panel with launcher/task manager/system
tray/clock), persistent **Input Helpers**, **Repo Mount** at `/work`, and
**Outbox** at `/out`. Never touch the host desktop, host config, or host input
devices for these checks; see the shared workspace docs
`../docs/agents/live-desktop-testing.md` and
`../../../docs/agents/proof-and-review.md`. Live checks still require human-verifiable
proof in the PR.

Tool README and quick start: [`tools/kde-sandbox/README.md`](../../tools/kde-sandbox/README.md).
Vocabulary: [`GLOSSARY.md`](../../GLOSSARY.md). Architecture decisions:
[ADR 0005](../../docs/adr/0005-nested-sway-kwin-virtual-input.md) and
[ADR 0006](../../docs/adr/0006-non-root-sandbox-identity.md).

Run all commands from the Pocockpit repository root with
`./tools/kde-sandbox/kde-harness`. Domain terms used here are **Harness**,
**Sandbox**, **Sandbox Name**, **Nested Desktop**, **Input Helper**,
**Repo Mount**, and **Outbox** (not an unqualified "session").

## Selectors, names, and paths

- **Sandbox Name** is a lowercase slug matching `[a-z0-9][a-z0-9-]*`. The
  container name derives from it: `kde-sandbox-<slug>`.
- `start` requires `--name <slug>` and does not read `KDE_SANDBOX_NAME`. Every
  other Sandbox-targeted command (`stop`, `run`, `launch`, `screenshot`,
  `record-start`, `record-stop`, `windows`, `a11y`, `click`, `doubleclick`,
  `drag`, `scroll`, `type`, `key`) accepts
  `--name <slug>` or falls back to `KDE_SANDBOX_NAME`. An explicit `--name`
  takes precedence over `KDE_SANDBOX_NAME`. Supplying neither is an error;
  there is no implicit default Sandbox Name. `list` takes no selector.
- Host path arguments (`start --repo`, `start --out`, `screenshot <path>`) are
  resolved by the Harness against your host cwd. Commands executed inside the
  Sandbox (`run`, `launch`) use container paths: `/work` for the Repo Mount and
  `/out` for the Outbox. `start` prints the resolved paths.
- Runtime state lives at
  `${XDG_RUNTIME_DIR:-/tmp}/kde-sandbox/<slug>/` (container mount
  `/run/kde-sandbox`) and holds the contracted files (`state.json`,
  `nested-ready.json`, helper sockets, sway config, and the copied container
  package). Sandbox logs live on host disk at
  `~/.cache/kde-sandbox/<slug>/logs/` (container mount `/run/kde-sandbox-logs`),
  not on the runtime tmpfs; the default Outbox is
  `~/.cache/kde-sandbox/<slug>/out`. `--repo` is optional; omitting it means no
  `/work` mount and `run`/`launch` start in `/`. Nested Desktop process logs
  (`dbus.log`, `sway.log`, `kwin.log`, `kactivitymanagerd.log`, `kded.log`,
  `plasmashell.log`, `pointer-helper.log`, and `keyboard-helper.log`) are each
  capped at 2 MiB, keeping the newest tail; `launch-*.log` and `recording.log`
  share the disk log directory and are not capped. `stop` removes both the
  runtime state directory and the log directory.
- Containers carry an `org.kde-sandbox.owner` label (`pocockpit`, or `manual`
  for direct Harness CLI starts). Pocockpit stops its owned Sandboxes on
  shutdown and reconciles stale owned or legacy unlabelled managed containers
  on startup; manual Harness Sandboxes are left untouched.
- Mounts are read-write with `:z`; files written under `/work` or `/out` are
  host-owned. The image and containers are isolated by Sandbox Name; the Harness
  only manages `kde-sandbox-*` containers carrying its managed label and never
  touches unrelated containers or pre-existing spike images.

## Commands and defaults

### `start`

```
./tools/kde-sandbox/kde-harness start --name <slug> [--repo <host dir>] [--out <host dir>] [--size WxH]
```

- `--size` defaults to `1280x800`; `--out` defaults to
  `~/.cache/kde-sandbox/<slug>/out`. `--repo` and `--out` must be directories
  (or creatable for `--out`); invalid paths fail before container creation.
- Creates the Outbox, then lazily builds `localhost/kde-sandbox:43` from
  [`Containerfile`](../../tools/kde-sandbox/Containerfile) if missing (first
  start; progress on stderr; no separate `build` verb). The derived image is
  based on `quay.io/fedora/fedora-kinoite:43`, adds a real uid 1000 `sandbox`
  user with fixed `/home/sandbox` and XDG tree, and installs only `sway`, `grim`
  (debug outer capture only), `wayland-utils`, `procps-ng`, `psmisc`, `nodejs`,
  `npm`, and `ffmpeg-free` (declared explicitly for the recorder; it ships the
  VP9/VP8/AV1/GIF/MPEG-4 encoders and no `libx264`). No `wtype`, `wlrctl`,
  `pnpm`, or app dependencies are baked in. The image also removes the
  `bluedevil` kded plugin and `org.bluez.obex` service file. A host with an
  existing `localhost/kde-sandbox:43` keeps it; rebuild after Containerfile
  changes with `podman build -t localhost/kde-sandbox:43 -f
tools/kde-sandbox/Containerfile tools/kde-sandbox` (the per-start `kded5rc`
  disabling still prevents the BlueZ loop on an older image).
- Starts the Nested Desktop (headless sway, nested KWin, and Plasma shell
  processes `kactivitymanagerd`, `kded6`, `plasmashell`) and both Input Helpers,
  then waits up to 45 s for readiness (Plasma shell startup adds several
  seconds; normally ready in roughly 6–10 s). The Fedora Welcome Center first-run
  window and the `bluedevil` kded module are disabled, so the Nested Desktop
  does not keep retrying `org.bluez.obex` without BlueZ. Prints the Sandbox Name,
  container name and short ID, runtime state directory, resolved Repo Mount and
  Outbox, size, image, and readiness.
- **Idempotent**: `start` on a running Sandbox with identical `--repo`, `--out`,
  and `--size` succeeds and reports it is already running (`Status: existing`).
  With different options it fails nonzero and tells you to run
  `kde-harness stop --name <slug>` first. A leftover stopped/exited managed
  container of the same name is removed and replaced. If a container named
  `kde-sandbox-<slug>` exists but is not Harness-managed, `start` refuses to
  modify it; choose another name or remove it yourself.
- On startup failure the Harness removes the container, runtime state, and log
  directory; `stop` never removes the image, Outbox, or Repo Mount files.

### `list`

```
./tools/kde-sandbox/kde-harness list
```

Read-only. Prints `No Sandboxes.` or a table with columns `NAME`, `STATE`,
`REPO MOUNT`, and `OUTBOX` for Harness-managed containers, including stopped
ones. Never starts, stops, or modifies anything.

### `stop`

```
./tools/kde-sandbox/kde-harness stop [--name <slug>]
```

Idempotent: removes only the named Sandbox's container, runtime state
directory, and log directory. It preserves `localhost/kde-sandbox:43`, Outbox
files, and Repo Mount files. Stopping a never-started Sandbox succeeds with
"nothing to stop". There is no `stop --all` or cross-Sandbox teardown; other
Sandboxes are untouched. An unmanaged container with the derived name is
refused.

### `run`

```
./tools/kde-sandbox/kde-harness run [--name <slug>] [--] <command...>
```

Runs a non-GUI command inside the Sandbox as uid 1000 with the Sandbox HOME/XDG
environment (`HOME`, `USER`, `LOGNAME`, `XDG_RUNTIME_DIR`,
`XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`), workdir
`/work` if a Repo Mount exists else `/`. It streams stdout/stderr separately and
returns the command's exit code. No Wayland, display, D-Bus, or desktop
environment variables are passed; use `launch` for GUI apps. Use `--` before a
command (or leading argument) that starts with `-`.

### `launch`

```
./tools/kde-sandbox/kde-harness launch [--name <slug>] [--] <app> [args...]
```

Starts the app detached inside the Nested Desktop environment, with the inner
Wayland display (`WAYLAND_DISPLAY=wayland-kwin`), nested Xwayland `DISPLAY`,
`QT_QPA_PLATFORM=wayland`, `QT_ACCESSIBILITY=1`,
`QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1`, `XDG_CURRENT_DESKTOP=KDE`,
`KDE_SESSION_VERSION=6`, the Sandbox's D-Bus session bus, and the Sandbox
HOME/XDG tree. Workdir is `/work` when mounted, otherwise `/`. The
process's stdout/stderr go to
`~/.cache/kde-sandbox/<slug>/logs/launch-<N>.log` (container path
`/run/kde-sandbox-logs/launch-<N>.log`), and the log is preserved.

The Harness waits boundedly (10 s) for a Nested Desktop window belonging to the
launched pid. On success it prints one JSON object:

```json
{
  "sandbox": "...",
  "pid": 123,
  "window": {
    "title": "...",
    "app_id": "...",
    "rect": { "x": 0, "y": 0, "width": 800, "height": 600 },
    "pid": 123
  },
  "log_path": "/abs/host/.../launch-1.log"
}
```

If the process exits before showing a window, or no window appears within the
timeout, `launch` returns nonzero with the error and log path (and terminates a
still-running windowless process). Startup failures are diagnosable from the
log. Apps needing X11 run under the nested Xwayland when given a suitable flag
(for example Electron with `--ozone-platform=x11`), but there is no host X11
session and no `xdotool`/`ydotool`.

### `screenshot`

```
./tools/kde-sandbox/kde-harness screenshot [--name <slug>] [path]
```

Captures the Nested Desktop via inner KWin `ScreenShot2` (`CaptureWorkspace`)
and encodes the PNG inside the container using the Python standard library. The
frame size is the `--size` configured at `start` (default 1280x800) and pixels
match pointer coordinates 1:1. A clean frame shows the Plasma wallpaper and the
bottom panel/tray; at 1280x800 the panel's visible bar occupies roughly the
bottom 54 px (its `windows` surface rect includes a shadow margin and is about
62 px high), and KWin reserves it as a strut so app windows are placed in the
work area above it. Without
`path`, writes the next unused
`$OUT/screenshot-<N>.png` (`N` starting at 1); with `path`, writes to that
explicit host path (relative paths resolve against your cwd; the parent
directory must exist and the path cannot be a directory). It prints the absolute
host path on stdout; diagnostics go to stderr. Capture failures/timeouts return
nonzero and suggest stop/start if the Nested Desktop is unresponsive.

### `record-start` and `record-stop` (Nested Desktop recording)

```
./tools/kde-sandbox/kde-harness record-start [--name <slug>] [--duration N] [--fps N] [path]
./tools/kde-sandbox/kde-harness record-stop [--name <slug>]
```

`record-start` starts a detached in-container recorder that captures the whole
Nested Desktop (inner KWin `ScreenShot2` `CaptureWorkspace`, the same primitive
behind `screenshot`, so the Plasma shell and windows are included) and encodes a
silent VP9 WebM into the Outbox. It returns promptly once capture has begun,
printing one JSON object `{"sandbox", "hostPath", "maxDuration", "fps"}`, where
`maxDuration` echoes the requested auto-stop ceiling. Options:

- `--duration N` is the auto-stop ceiling in whole seconds, 1–30, default 30. A
  recording that reaches its ceiling finalises itself; `record-stop` still
  returns the finished clip's host path.
- `--fps N` is the frame rate, 2–15, default 10. Frames are paced to wall time,
  so clip length matches wall time; there is no audio.
- `path` is an optional explicit host path directly inside the Outbox (parent =
  Outbox) and must end with `.webm`; without it the next unused
  `$OUT/record-<N>.webm` is used.
- Out-of-range duration/fps, a path outside the Outbox, and a start while another
  recording is active are rejected with clear errors. A missing encoder
  (`ffmpeg`) or an unreachable capture interface fails at start with a clear
  error; capture failures suggest stop/start.

`record-stop` signals the recorder to finish, waits up to 25 s of finalise grace
(capped at 45 s), checks that the returned target is a non-empty file inside the
Outbox (the recorder writes only there and explicit start targets must end in
`.webm`), and prints one JSON object
`{"sandbox", "hostPath", "duration", "fps", "frames"}`. `duration` is the actual
clip length (`frames / fps`), not the requested ceiling. Stopping with no
recording in progress, or when the recorder died without finalising, fails with
a clear error and a stop/start hint instead of returning a stale path.

### Recording a multi-step flow

Use `screenshot` for single-frame checks; when proving multi-step GUI behaviour
prefer one short click-through recording per user flow over an image wall of
per-step screenshots. Agent tools follow the same Harness path:
`sandbox_record_start` → drive the Nested Desktop with
`sandbox_launch`/`sandbox_click`/`sandbox_type`/`sandbox_key` → `sandbox_record_stop`
→ publish the returned host path immediately with `present_artifact` (Artifact
kind `file`, so it opens in the OS video player).

**Recordings run on wall-clock time, including the seconds between agent tool
calls.** A clip's `--duration` ceiling keeps counting while the model thinks, so
a 12 s clip can auto-stop before the next `sandbox_click` lands. Prepare the
flow, start the recording, then run the whole click/type/sleep sequence from one
host-side bash command (chaining `./tools/kde-sandbox/kde-harness
click`/`type`/`key`/`sleep` calls in order) and stop the recording after it.
`sandbox_run` executes inside the container, where the Harness is not
installed; the Harness click/type/key calls run from the host. Do not rely on
one agent tool call per click inside a clip. Verify state as text (`sandbox_a11y`,
app `state.json`, mock log, `sandbox_windows`) before reading any image. Worked
flow:

```bash
./tools/kde-sandbox/kde-harness record-start --name demo --duration 15 --fps 10
./tools/kde-sandbox/kde-harness launch --name demo -- kwrite /out/notes.txt
read -r X Y < <(  # focus the KWrite text area via windows rect, as in Quick start
  ./tools/kde-sandbox/kde-harness windows --name demo |
    python3 -c 'import json,sys; w=[x for x in json.load(sys.stdin) if "kwrite" in x["app_id"].lower()][0]; r=w["rect"]; print(r["x"]+r["width"]//2, r["y"]+r["height"]//2)'
)
./tools/kde-sandbox/kde-harness click --name demo "$X" "$Y"
./tools/kde-sandbox/kde-harness type --name demo "recorded from the Nested Desktop"
./tools/kde-sandbox/kde-harness key --name demo ctrl+s
./tools/kde-sandbox/kde-harness key --name demo ctrl+q
./tools/kde-sandbox/kde-harness record-stop --name demo   # prints JSON hostPath in the Outbox
```

The clip lands in the Outbox (`~/.cache/kde-sandbox/<slug>/out/record-<N>.webm`),
which is the only artifact route: the video is written into the Outbox mount, not
streamed over the Harness transport. GitHub cannot embed WebM, so derive PR proof
from it on the host (see `docs/agents/verification.md`). There is no automatic
GIF/contact-sheet generation, no audio, and no transcript of actions inside the
video beyond what the desktop shows.

### `windows`

```
./tools/kde-sandbox/kde-harness windows [--name <slug>]
```

Lists Nested Desktop windows as a JSON array using a KWin scripting D-Bus dump
(no extra packages). Each object has `title` (string), `app_id` (string),
`rect` (`{"x", "y", "width", "height"}` integers in Nested Desktop pixels), and
`pid` (integer). The list also includes Plasma shell surfaces (`app_id:
plasmashell`) for the desktop background and bottom panel; do not assume every
entry is an application window. Use the rectangles to target pointer commands
and to check window placement; `launch` also returns the launched pid's window
object.

### `a11y`

```
./tools/kde-sandbox/kde-harness a11y [--name <slug>] [--window <substring>] [--max-chars N]
```

Read the Nested Desktop's AT-SPI accessibility tree as compact JSON:
`{"origin":"window","windows":[{"app","title","pid","rect","screen","nodes":[{"role","name","text","x","y","width","height"}]}],"truncated","note"}`.
Read-only; it does not inject input.

- `--window <substring>` keeps only applications or windows whose app name or
  title contains the substring (case-insensitive). No match returns `windows:
[]` with a `note`.
- `--max-chars N` is a JSON byte budget for the payload, 400–64000 (default
  16384). The `sandbox_a11y` agent tool clamps its own `maxChars` to 500–30000
  (default 12000) and renders the same tree as text lines
  (`role "name" ["text"] @x,y WxH`).
- Node extents come from `pyatspi` `DESKTOP_COORDS`. In this Nested Desktop
  they are window-content-relative (observed `0,0` for a window KWin placed at
  `320,114`), so the payload reports `origin: "window"`: add the matching
  window's `screen` rect (KWin screen pixels, the same frame as `click`,
  allowing for window decoration) to aim a click. Structural widgets that
  report zero extents omit bounds.
- Caps: 120 characters per name/text, 300 nodes per window, and the payload
  byte budget; `truncated: true` marks a cut. A missing accessibility bus or
  `pyatspi` returns an empty payload with a `note` instead of failing.
- Electron apps expose their tree only when started with
  `--force-renderer-accessibility`; canvas/WebGL/custom-painted UI and terminal
  content beyond the `Text` interface are not covered. Prefer `sandbox_a11y`
  (or this verb) to assert UI state as text before reading a screenshot; see
  the AT-SPI section below for semantic write/action scripts.

### Pointer commands

```
./tools/kde-sandbox/kde-harness click [--name <slug>] <x> <y> [left|right|middle]
./tools/kde-sandbox/kde-harness doubleclick [--name <slug>] <x> <y> [left|right|middle]
./tools/kde-sandbox/kde-harness drag [--name <slug>] <x1> <y1> <x2> <y2> [left|right|middle]
./tools/kde-sandbox/kde-harness scroll [--name <slug>] <x> <y> <up|down|left|right> [steps]
```

- Coordinates are Nested Desktop pixels, 1:1 with captured frames and window
  rectangles: `0 <= x < width`, `0 <= y < height`; out-of-range coordinates are
  rejected before input is sent.
- Default button is `left`; `right` and `middle` are accepted. `click` is one
  press/release pair, `doubleclick` is two press/release pairs, `drag` presses,
  interpolates moves over ~300 ms, and releases, and `scroll` sends wheel
  notches (`steps` defaults to 1 and must be a positive integer).
- Each pointer command focuses the nested KWin surface in the outer sway first;
  KWin's click-to-focus then focuses the window under the click. Click inside a
  text area before typing into that text widget.
- There are no `move`/hover, raw press/release, or keydown/keyup verbs in v1.

### Keyboard commands

```
./tools/kde-sandbox/kde-harness type [--name <slug>] <text>
./tools/kde-sandbox/kde-harness key [--name <slug>] <combo>
```

- `type` accepts only printable ASCII (`0x20`–`0x7E`) and spaces, using the US
  evdev/XKB layout. Newlines must be sent with `key Return`. It rejects newline,
  Tab, other control characters, DEL, and non-ASCII characters/emoji with a
  clear nonzero error. An empty string is a no-op.
- `key` takes `+`-joined modifiers (`ctrl`, `shift`, `alt`, `super`) plus exactly
  one key: letter `a-z`, digit `0-9`, or `Return`, `Tab`, `Escape`, `Backspace`,
  `Delete`, `Left`, `Right`, `Up`, `Down`, `Home`, `End`, `F1`–`F12`. Key names
  and modifiers are case-insensitive. It rejects duplicate modifiers, unknown
  modifiers/keys, missing keys, empty components, and multiple non-modifier
  keys, and releases modifiers after each combo. Examples: `ctrl+s`, `shift+Tab`,
  `alt+v`, `ctrl+Home`.
- Keyboard input goes to the focused Nested Desktop window. After `launch`,
  click the target text area/window before `type` or `key` (for example, click
  the centre of the KWrite window) so keyboard events reach it.
- There are no keydown/keyup or raw press/release verbs, and no unicode/IME or
  non-US layout support.

## Input Helper persistence and dead-helper errors

Each Sandbox starts two persistent Input Helpers: a virtual pointer and a
virtual keyboard. They run as uid 1000, hold their virtual devices open for the
Sandbox lifetime, and accept requests on Unix sockets under the runtime state
directory (`pointer-input.sock`, `keyboard-input.sock`; container
`/run/kde-sandbox/`). Logs are in
`~/.cache/kde-sandbox/<slug>/logs/pointer-helper.log` and `keyboard-helper.log`
(container `/run/kde-sandbox-logs/`). They are not respawned on demand.

If an Input Helper dies, pointer or keyboard commands fail nonzero with an error
naming that Input Helper and saying it is not running, with the stop/start
command to recover (`kde-harness stop --name <slug>` then `start`). There is no
silent respawn; stop and start the Sandbox to recreate both Input Helpers.

## Troubleshooting

### App launch fails with a missing systemd service

Symptom (on the KDE host desktop, not inside a Sandbox, which has no systemd
user session): KDE app launch or KRunner fails for any app (not only
Pocockpit) with
`Failed to launch process as service: "app-<id>@<uuid>.service"`,
`org.freedesktop.systemd1.NoSuchUnit`, or
`Unit app-<id>@<uuid>.service not found`. The usual cause is a full user
runtime dir from leftover Sandbox state. Check:

```bash
df -h "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
du -sh "${XDG_RUNTIME_DIR:-/tmp}/kde-sandbox"/* 2>/dev/null
systemd-run --user --unit=probe-$$ --wait --collect /bin/true
```

The host systemd user runtime dir is
`${XDG_RUNTIME_DIR:-/run/user/$(id -u)}`; Harness runtime state is
`${XDG_RUNTIME_DIR:-/tmp}/kde-sandbox/<slug>/`, so the two fallbacks differ
when `XDG_RUNTIME_DIR` is unset. Fix: stop stale Sandboxes with
`./tools/kde-sandbox/kde-harness stop --name <slug>`. Sandbox logs now live on
disk under `~/.cache/kde-sandbox/<slug>/logs/` (not the host runtime tmpfs):
Nested Desktop process logs are capped at 2 MiB, while `launch-*.log` and
`recording.log` are not capped there. `kde-harness start` refuses to start when
the runtime filesystem has less than 64 MiB free and reports a clear
`$XDG_RUNTIME_DIR` full diagnostic instead of letting host app launches fail
with `NoSuchUnit`. Pocockpit stops its owned Sandboxes on shutdown and
reconciles stale app-owned/legacy containers on startup.

## Prerequisite failures and limits

- **Missing Podman**: `start` fails before container/state creation with an
  actionable error. No `sudo` or Docker fallback is attempted.
- **Missing/unreadable render node**: the Sandbox requires the DRM character
  device `/dev/dri/renderD128`, readable and writable by your host uid. Missing,
  wrong-type, or unreadable nodes fail before container creation with an
  actionable error; there is no software-rendering fallback.
- **Image build/pull failure**: `start` fails nonzero with the build error and
  creates no container; fix the error and retry.
- **Missing/stopped Sandbox**: commands other than `start` fail with a clear
  "no Sandbox named ...; start it first" or "not running" error. Missing
  selectors and invalid Sandbox Names are rejected with clear errors.
- **Insufficient runtime free space**: `start` fails before creating a
  container when the `${XDG_RUNTIME_DIR:-/tmp}` filesystem has fewer than
  64 MiB free, naming the runtime directory and cleanup commands; write
  failures caused by `ENOSPC` surface the same `$XDG_RUNTIME_DIR ... is full`
  diagnostic.
- **No X11 host session or xdotool**: the Sandbox uses its own Nested Desktop
  (with nested Xwayland for Electron); host X11/xdotool/ydotool and
  `/dev/uinput` are not available or used.
- **No Unicode/IME/HiDPI/non-US layout**: keyboard input is limited as above;
  HiDPI scaling and non-US layouts are out of scope. Coordinates and screenshots
  are at the configured pixel size.
- **No host desktop/config modification**: the Harness uses rootless Podman with
  `--userns=keep-id`, `--cap-add=sys_nice`, and `/dev/dri/renderD128`; never
  `--privileged`, host Wayland/D-Bus sockets, or `/dev/uinput`.
- **No app toolchains beyond Node.js/npm**: no `pnpm` or baked app dependencies;
  install app dependencies in the mounted repo (or inside the Sandbox) as
  needed.
- **Native file dialogs go through the KDE portal**: native file dialogs use
  `org.freedesktop.portal.FileChooser` on the Sandbox session bus. The Nested
  Desktop's D-Bus activation environment must carry the KDE session env
  (`XDG_CURRENT_DESKTOP=KDE`, nested `WAYLAND_DISPLAY`/`DISPLAY`,
  `QT_QPA_PLATFORM=wayland`); `nested_bootstrap.py` builds that env before
  `dbus-daemon` starts and starts `/usr/libexec/xdg-desktop-portal` when nothing
  owns the portal name. Without it, `kde.portal` (`UseIn=KDE`) does not match,
  the portal frontend omits `FileChooser`, Electron falls back to its GTK
  dialog, and the GTK/glycin SVG loader's `bwrap` fails inside the container,
  aborting the app (SIGABRT, exit 134).
- **Recording limits**: 1–30 s ceiling, 2–15 fps, silent VP9 WebM in the Outbox
  only; no audio, no automatic GIF/contact sheet, no recording of a resolution
  change mid-clip (the recorder aborts with a clear error).

## VM boundary

The Sandbox is **not a booted desktop**. It is a container hosting a Nested
Desktop and the KDE app stack. The Nested Desktop runs the Plasma shell
(desktop containment/wallpaper, bottom panel with Kickoff launcher, icons-only
task manager, system tray, and clock) by directly launching `kactivitymanagerd`,
`kded6`, and `plasmashell` on the Sandbox session bus, with the Fedora look-and-
feel profile applied and the Welcome Center kded module disabled. This makes
panel/launcher/tray rendering and StatusNotifier tray items observable (the
panel's system tray host registers with `org.kde.StatusNotifierWatcher`), but it
is not a full session: there is **no** SDDM/login or display manager, logind
seat, systemd user session, general portal stack (only the portal frontend
used for native file dialogs is started), kernel/driver/firmware/boot stack,
or reboot behavior, and it cannot prove host-specific desktop startup or
portal behavior. Use a **VM** for claims about boot/reboot, login/SDDM, logind
seats, systemd user sessions, portals, kernel/driver/firmware, or OS-level
installs; use the host-desktop fallback only under the explicit handoff rules
in `../docs/agents/live-desktop-testing.md` for host-specific desktop behavior.

## Proof inside a Sandbox / inner Sandbox unavailable

Rootless Podman and the DRM render node `/dev/dri/renderD128` are host-owned, so
a **Sandbox** cannot create a nested Harness Sandbox: `kde-harness start` inside
a Sandbox fails at the Podman or DRM prerequisite. To prove Pocockpit's own
Sandbox UI and agent tools inside an outer Sandbox, use the mock fixtures in
[`tools/kde-sandbox/proofs/sandbox-ui-mock/README.md`](../../tools/kde-sandbox/proofs/sandbox-ui-mock/README.md).
They supply the inner Sandbox backend through the app's existing CLI seams and
modify no product code:

- a fake `podman` placed first on `PATH` (the app runs `execFile('podman', …)`) and a
  fake `kde-harness` placed at `<appPath>/tools/kde-sandbox/kde-harness`;
- `stage_mock.py` builds `/tmp/pocockpit-mock` from the built `dist/` with
  `node_modules` symlinked to `/work`, so the real main process, renderer,
  Session workers, extensions, and tools run unchanged;
- `mock_llm.py` with `mock-models.json` serves a scripted local
  OpenAI-compatible `mock-1` model so a real pi Session makes genuine
  `sandbox_status`, `sandbox_screenshot`, and `present_artifact` tool calls;
- `mock_control.py` drives inner mock state from the host (`mode`, `seed`,
  `set-state`, `snapshot`), while the outer Harness drives the real UI with
  `click`/`type`/`key`/`screenshot`/`windows`.

Limits:

- The inner Sandbox backend is a mock: `fake-kde-harness.py` writes container
  records and the runtime `state.json` / `nested-ready.json` files, and no real
  container or inner Nested Desktop exists.
- `sandbox_launch` returns a fixed window JSON without starting an app, and
  `sandbox_screenshot` copies a template PNG captured from the outer desktop
  rather than an inner display.
- The agent tool call is real (real pi extension, real Harness CLI arguments,
  real Outbox containment check) but the model is deterministic, so the proof
  shows tool wiring, not model behaviour.
- Host Podman state and other containers are untouched; stop the outer Sandbox
  to clear all mock state.
- Proof artifacts are outer Sandbox screenshots of the real app window.

Host desktop handoff remains only for host-specific claims the outer Sandbox
cannot prove (see **VM boundary** above and `../docs/agents/live-desktop-testing.md`).

## Artifact copying

- Everything a command writes under `/out` is in the Sandbox's host **Outbox**
  (default `~/.cache/kde-sandbox/<slug>/out`; explicit `--out` if supplied) and
  survives `stop`. Write artifacts there with `run` or the app under test.
- `screenshot` with no path writes the next unused `screenshot-<N>.png` into the
  Outbox and prints its absolute host path; `screenshot <host path>` copies
  directly to that explicit host path (parent directory must exist). The
  printed path is safe to capture from stdout.
- `record-start` writes `record-<N>.webm` (or the explicit `.webm` Outbox path)
  into the Outbox and prints JSON with `hostPath`, `maxDuration`, and `fps`;
  `record-stop` finalises it and prints the same `hostPath` plus the actual
  `duration`, `fps`, and `frames`.
- **Repo Mount** `/work` is the host directory passed to `start --repo`; writes
  there land directly in the repo. Inside `run`/`launch` commands always use
  `/work` and `/out`, not host paths. Host path arguments to the Harness are
  resolved on the host.
- `launch` logs stay in the Sandbox log directory on host disk
  (`~/.cache/kde-sandbox/<slug>/logs/`, not the Outbox) and are printed as
  `log_path` on success/failure; copy them out with `run` or read the host path
  if you need them before `stop` (the log directory is removed by `stop`).

## Cleanup after an aborted run

If a test run is interrupted or leaves a Sandbox behind, run:

```bash
./tools/kde-sandbox/kde-harness stop --name <slug>
```

`stop` is idempotent, removes only that container, runtime state, and log
directory, and leaves the owned image, Outbox, and Repo Mount files intact. It never stops other
Sandboxes; there is no `stop --all`. If the container is stuck and `stop`
cannot remove it, remove only that derived container manually and then clear
state:

```bash
podman rm -f kde-sandbox-<slug>
./tools/kde-sandbox/kde-harness stop --name <slug>   # clears runtime state if needed
```

Do not remove `localhost/kde-sandbox:43`, the old spike image, or unrelated
containers.

**Concurrency gotcha for acceptance**: `tools/kde-sandbox/acceptance.py` is the
host-level acceptance script and its final cleanup check asserts there are no
leftover `kde-sandbox-*` containers at all. Do not run acceptance while another
agent or another Sandbox may be running `kde-sandbox-*`; stop your own Sandboxes
and coordinate before running it. The acceptance script also asserts its
pre-existing unrelated containers were not modified.

## AT-SPI: reading the tree and semantic actions

`a11y` (and the `sandbox_a11y` agent tool) is the documented read path for
AT-SPI; see [`a11y`](#a11y) above for usage, payload shape, coordinate origin,
and limits. The stock Fedora Kinoite base already ships `at-spi2-core` and
`python3-pyatspi`; the derived image adds no AT-SPI packages. Inside a Sandbox,
apps launched with `launch` receive `QT_ACCESSIBILITY=1`,
`QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1`, and the per-Sandbox D-Bus session bus
(`DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus`).

Semantic write/action fallback (no CLI verb): the Sandbox's `python3` is the
system python that ships `pyatspi` (`/usr/sbin/python3`), so when you need to
write text or invoke an accessible action instead of reading state, run a
`pyatspi` script
yourself with `kde-harness run --name <slug> -- /usr/sbin/python3 /work/setup.py`,
exporting `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus`,
`AT_SPI_BUS_ADDRESS` from `$XDG_RUNTIME_DIR/at-spi/bus` (starting
`/usr/libexec/at-spi-bus-launcher --launch-immediately` first if needed), and
`XDG_RUNTIME_DIR=/run/user/1000`:

1. Start a Sandbox and `launch` the app under test.
2. Use `pyatspi` to locate the app's accessible tree, read/insert text via
   `Text`/`EditableText`, and activate controls via `Action` (for example the
   Save menu item).

Limits of the semantic fallback:

- **Semantic only**: `EditableText.insertText` writes the widget directly and
  `Action.doAction` invokes an accessible action; there are no raw OS key/mouse
  events, so shortcuts, event filters, and IME do not fire, and there is no
  coordinate click.
- **Coverage**: only apps that expose AT-SPI (Qt/KDE verified; GTK via
  at-spi2-atk; Electron only when started with
  `--force-renderer-accessibility`). Some controls may require the menu to be
  opened (`ShowMenu`) before their action is available.
- Use the normal pointer/keyboard commands for real input; use AT-SPI only when
  semantic tree access is what you need.

## Clean KDE desktop proof

From the repository root:

```bash
./tools/kde-sandbox/proofs/kde-desktop.py [--name SLUG] [--out DIR]
```

Defaults: `--name` is `kde-desktop-proof` and `--out` is
`~/.cache/kde-sandbox/<name>/out`. The proof starts its own Sandbox with no
Repo Mount and launches no app. It waits for the Nested Desktop to become
ready, asserts the Plasma shell renders (running `plasmashell` as uid 1000,
Plasma desktop and bottom panel surfaces visible, and no non-shell app windows
present), captures a clean Nested Desktop PNG via inner KWin `ScreenShot2`, and
writes a manifest to the Outbox. It stops the Sandbox on exit (success or
failure) while preserving the Outbox. Expected artifacts are
`kde-desktop-proof.png` and `kde-desktop-proof-manifest.json` in the Outbox
(the screenshot shows the clean Plasma desktop and bottom panel/dock/tray —
wallpaper, launcher, task manager, system tray, and clock; manifest fields and
expected contents are listed in the
[README](../../tools/kde-sandbox/README.md#clean-kde-desktop-proof)). Do not
commit the proof PNG; attach it to the PR description as review evidence
following `../../../docs/agents/proof-and-review.md`.
