# KDE Sandbox

Ephemeral Fedora 43 KDE Plasma desktops in rootless Podman, driven by a host-side
**Harness** CLI. Use the Sandbox to run live GUI, input-injection, and app/install
checks without touching the host desktop, host config, or host input devices.

The Nested Desktop runs the Plasma shell (desktop wallpaper, bottom panel with
Kickoff launcher, task manager, system tray, and clock) as directly launched
processes (`kactivitymanagerd`, `kded6`, `plasmashell`) with the Fedora look-and-
feel profile; the Fedora Welcome Center and the `bluedevil` kded module (which
otherwise retries `org.bluez.obex` without BlueZ) are suppressed. It is still not a booted
session: there is no SDDM/login, logind seat, or systemd user session. Native
file dialogs use the `org.freedesktop.portal.FileChooser` portal, which the
Nested Desktop's D-Bus activation environment supports.

The agent-facing operating rules, limits, and failure modes live in
[`docs/agents/kde-sandbox.md`](../../docs/agents/kde-sandbox.md). Domain terms are
defined in [`GLOSSARY.md`](../../GLOSSARY.md); the compositor/input and uid 1000
decisions are recorded in
[ADR 0005](../../docs/adr/0005-nested-sway-kwin-virtual-input.md) and
[ADR 0006](../../docs/adr/0006-non-root-sandbox-identity.md).

## Quick start

Run from the Pocockpit repository root. Requires rootless Podman and a readable/writable
DRM render node at `/dev/dri/renderD128`; there is no `sudo`, Docker, or
software-rendering fallback. The image is built lazily on the first `start` (it
can take a few minutes).

```bash
# Start a named Sandbox with Repo Mount (/work) and Outbox (/out).
# Optional: --size WxH (default 1280x800); --out defaults to
# ~/.cache/kde-sandbox/<name>/out; --repo is optional.
./tools/kde-sandbox/kde-harness start --name demo --repo . --out /tmp/kde-demo-out

./tools/kde-sandbox/kde-harness list

# run: non-GUI commands inside the Sandbox as uid 1000, workdir /work if mounted.
./tools/kde-sandbox/kde-harness run --name demo -- sh -c 'id -u; pwd'
./tools/kde-sandbox/kde-harness run --name demo -- sh -c \
  'printf "seed\n" > /out/demo.txt'

# launch: start a GUI app inside the Nested Desktop and wait (up to ~10 s)
# for a window belonging to that process.
./tools/kde-sandbox/kde-harness launch --name demo -- kwrite /out/demo.txt

# Find the KWrite window rectangle and click its centre to focus the text area.
read -r X Y < <(
  ./tools/kde-sandbox/kde-harness windows --name demo |
    python3 -c 'import json,sys; w=[x for x in json.load(sys.stdin) if "kwrite" in x["app_id"].lower()][0]; r=w["rect"]; print(r["x"]+r["width"]//2, r["y"]+r["height"]//2)'
)
./tools/kde-sandbox/kde-harness click --name demo "$X" "$Y"

# Keyboard input is US-layout printable ASCII; newlines use `key Return`.
./tools/kde-sandbox/kde-harness type --name demo "hello from the sandbox"
./tools/kde-sandbox/kde-harness key --name demo Return
./tools/kde-sandbox/kde-harness type --name demo "second line"
./tools/kde-sandbox/kde-harness key --name demo ctrl+s

# screenshot: no path writes the next unused Outbox screenshot-<N>.png and
# prints the absolute host path on stdout.
./tools/kde-sandbox/kde-harness screenshot --name demo

# Inspect visible Nested Desktop windows as JSON (title, app_id, rect, pid).
./tools/kde-sandbox/kde-harness windows --name demo

# Stop only this Sandbox; the image, Outbox, and repo files are preserved.
./tools/kde-sandbox/kde-harness stop --name demo
```

The typed text is saved by KWrite to `/tmp/kde-demo-out/demo.txt`, and the
default screenshot is `/tmp/kde-demo-out/screenshot-1.png`. Add
`--size 1400x900` to `start` for a different Nested Desktop size; screenshots
and pointer coordinates then match 1400x900. The Plasma bottom panel occupies
roughly the bottom 55 px of the frame (its `windows` surface rect includes a
shadow margin and is about 62 px high) and KWin places app windows in the work
area above it, so derive window positions from `windows` rather than assuming
the full height.

## Harness commands

Every Sandbox-targeted command other than `start` accepts `--name <slug>` or
falls back to `KDE_SANDBOX_NAME`; with neither, it fails with a clear error.
An explicit `--name` takes precedence over `KDE_SANDBOX_NAME`; `start` requires
`--name <slug>` and ignores the variable. `list` takes no selector. There is no
implicit default name, no `build` verb, and no `stop --all`. In the table,
`kde-harness` means `./tools/kde-sandbox/kde-harness`.

| Command        | Invocation                                                                            |
| -------------- | ------------------------------------------------------------------------------------- |
| `start`        | `kde-harness start --name <slug> [--repo <host dir>] [--out <host dir>] [--size WxH]` |
| `list`         | `kde-harness list`                                                                    |
| `stop`         | `kde-harness stop [--name <slug>]`                                                    |
| `run`          | `kde-harness run [--name <slug>] [--] <command...>`                                   |
| `launch`       | `kde-harness launch [--name <slug>] [--] <app> [args...]`                             |
| `screenshot`   | `kde-harness screenshot [--name <slug>] [path]`                                       |
| `record-start` | `kde-harness record-start [--name <slug>] [--duration N] [--fps N] [path]`            |
| `record-stop`  | `kde-harness record-stop [--name <slug>]`                                             |
| `windows`      | `kde-harness windows [--name <slug>]`                                                 |
| `a11y`         | `kde-harness a11y [--name <slug>] [--window <substring>] [--max-chars N]`             |
| `click`        | `kde-harness click [--name <slug>] <x> <y> [left\|right\|middle]`                     |
| `doubleclick`  | `kde-harness doubleclick [--name <slug>] <x> <y> [left\|right\|middle]`               |
| `drag`         | `kde-harness drag [--name <slug>] <x1> <y1> <x2> <y2> [left\|right\|middle]`          |
| `scroll`       | `kde-harness scroll [--name <slug>] <x> <y> <up\|down\|left\|right> [steps]`          |
| `type`         | `kde-harness type [--name <slug>] <text>`                                             |
| `key`          | `kde-harness key [--name <slug>] <combo>`                                             |

Defaults and key contracts:

- **Sandbox Name**: lowercase slug matching `[a-z0-9][a-z0-9-]*`. The container
  name is `kde-sandbox-<slug>`.
- **`start`**: `--size` defaults to `1280x800`. Repeating `start` with identical
  options succeeds and reports the existing Sandbox; different `--repo`,
  `--out`, or `--size` fails and tells you to stop first. A stale stopped or
  exited container of the same Sandbox Name is replaced.
- **Repo Mount / Outbox**: `--repo` is optional and mounted read-write at `/work`
  with `:z`; `--out` is mounted read-write at `/out` with `:z` and defaults to
  `~/.cache/kde-sandbox/<slug>/out`. `start` prints the resolved paths. Host path
  arguments are resolved by the Harness; commands run inside the Sandbox see
  container paths (`/work`, `/out`).
- **`run`**: runs as uid 1000 with the Sandbox HOME/XDG environment but no GUI
  environment; workdir is `/work` when mounted, otherwise `/`; streams
  stdout/stderr and returns the command's exit code.
- **`launch`**: starts the app detached inside the Nested Desktop environment,
  logs stdout/stderr to `~/.cache/kde-sandbox/<slug>/logs/launch-<N>.log` (off
  the runtime tmpfs), waits up to 10 s for a window belonging to the launched
  pid, and prints a JSON object with `sandbox`, `pid`, `window`, and `log_path`.
  Early exit or timeout returns nonzero with the log path.
- **`screenshot`**: captures via inner KWin `ScreenShot2` at the configured size;
  pixels match pointer coordinates 1:1. Prints the absolute host path on stdout;
  without a path chooses the next unused `$OUT/screenshot-<N>.png`.
- **`record-start` / `record-stop`**: `record-start` begins a silent VP9 WebM
  capture of the Nested Desktop into the Outbox and returns promptly with JSON
  `{sandbox, hostPath, maxDuration, fps}`; `--duration` is the 1–30 s auto-stop
  ceiling (default 30), `--fps` is 2–15 (default 10), and no path chooses the
  next unused `$OUT/record-<N>.webm`; an explicit path must be a `.webm` file
  directly in the Outbox. `record-stop` finalises the encoder and prints JSON
  `{sandbox, hostPath, duration, fps, frames}`, where `duration` is the actual
  clip length (`frames / fps`).
- **Pointer**: coordinates are Nested Desktop pixels (`0 <= x < width`,
  `0 <= y < height`); default button is `left`; `scroll` defaults to 1 notch.
- **Keyboard**: `type` accepts printable ASCII (`0x20`–`0x7E`) and spaces only
  on the US layout; newlines use `key Return`. `key` takes `+`-joined modifiers
  (`ctrl`, `shift`, `alt`, `super`) plus one key: letter `a-z`, digit `0-9`, or
  `Return`, `Tab`, `Escape`, `Backspace`, `Delete`, `Left`, `Right`, `Up`,
  `Down`, `Home`, `End`, `F1`–`F12`.

## Image ownership and lazy build

- The Harness owns `localhost/kde-sandbox:43`, built from
  [`Containerfile`](Containerfile) based on `quay.io/fedora/fedora-kinoite:43`.
- The derived image adds the real uid 1000 `sandbox` user with a fixed
  `/home/sandbox` and XDG tree, plus only the required packages: `sway`, `grim`
  (debug outer capture only), `wayland-utils`, `procps-ng`, `psmisc`, `nodejs`,
  `npm`, and `ffmpeg-free` (VP9/VP8/AV1/GIF/MPEG-4 encoders for the recorder; no
  `libx264`). It does not add `wtype`, `wlrctl`, `pnpm`, or app-specific
  dependencies.
- The image is built lazily on first `start` if missing; build progress goes to
  stderr. There is no separate `build` verb. `stop` never removes the image, and
  the Harness does not prune or rebuild images automatically. Pre-existing spike
  images are left untouched.
- Sandbox processes run as non-root uid 1000 under `--userns=keep-id`, with
  `--cap-add=sys_nice` and `--device /dev/dri/renderD128`. The Harness never uses
  `--privileged`, host Wayland/D-Bus sockets, `/dev/uinput`, `sudo`, Docker, or a
  software-rendering fallback. Missing Podman or a missing/unreadable render node
  fails before container creation with an actionable error.

## Clean KDE desktop proof

From the repository root:

```bash
./tools/kde-sandbox/proofs/kde-desktop.py
# or with explicit options:
./tools/kde-sandbox/proofs/kde-desktop.py --name proof-1 --out /tmp/proof-out
```

Defaults: `--name` is `kde-desktop-proof`, and `--out` is
`~/.cache/kde-sandbox/<name>/out`. The proof starts its own Sandbox with no Repo
Mount and launches no app. It waits for the Nested Desktop to report readiness,
asserts the Plasma shell processes run as uid 1000, waits for the Plasma desktop
and bottom panel surfaces in `windows`, asserts no non-shell windows or
`plasma-welcome` process are present, and captures a clean 1280x800 Nested
Desktop PNG via inner KWin `ScreenShot2`. It verifies the wallpaper, bottom
panel/dock/tray strip, and shell surface regions rendered, writes and verifies a
manifest, and stops the Sandbox on exit (success or failure). Outbox artifacts
are preserved.

Expected artifacts in the Outbox (default
`~/.cache/kde-sandbox/kde-desktop-proof/out/`):

- `kde-desktop-proof.png` — 1280x800 capture via inner KWin `ScreenShot2`
  showing the clean Fedora 43 KDE Plasma desktop: wallpaper, bottom panel with
  Kickoff launcher, icons-only task manager, system tray, and clock. No app
  window, KWrite editor, or Welcome Center is present.
- `kde-desktop-proof-manifest.json` — capture manifest also printed to stdout.
  Provenance fields: `sandbox_name`, `container_name`, full `container_id`,
  `container_short_id`, `captured_at`, `png_path`, `png_outbox_path`
  (`/out/kde-desktop-proof.png`), `png_sha256`, `png_size_bytes`,
  `png_dimensions`, `total_pixels`, `non_black_pixels`, `non_black_percent`,
  `unique_colors`, `non_black_threshold`. Shell fields: `shell_processes`
  (`plasmashell`, `kwin_wayland`, `kded6`, `kactivitymanagerd` pids),
  `shell_process_uid`, `shell_window_count`, `non_shell_windows`,
  `plasma_desktop_rect`, `plasma_panel_rect`,
  `desktop_region_non_black_pixels`, `desktop_region_unique_colors`,
  `panel_region_non_black_pixels`, `panel_region_unique_colors`,
  `panel_strip_rect`, `panel_strip_non_black_pixels`,
  `panel_strip_unique_colors`, `panel_strip_neutral_fraction`,
  `wallpaper_top_rect`, `wallpaper_top_non_black_pixels`,
  `wallpaper_top_unique_colors`.

Do not commit the proof PNG as a repository binary. Attach it to the PR
description as review evidence together with the manifest and command
transcript.
