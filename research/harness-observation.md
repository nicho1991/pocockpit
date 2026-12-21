# Harness Sandbox observation and control contract — research (issue #56)

Research date: 2026-12-21. Ticket: `nicho1991/pocockpit#56`.

Question: Pocockpit must show all Harness-managed Sandboxes with live state and
linkage, start a Sandbox for a Draft/Session, and stop a Sandbox, using the
workspace toolset `tools/kde-sandbox/kde-harness` (rootless Podman).

This note reports **facts** (sections 1–5, each with primary-source citations or
observed command output) and keeps **options** and a **recommendation** in
separate sections (6–7). Section 8 lists what was not verified.

## 0. Sources and method

| Source | Version / location |
|---|---|
| Harness CLI (single Python 3 script, stdlib only) | `/home/nicholas/workspace/tools/kde-sandbox/kde-harness`, 1421 lines, workspace git HEAD `90a0c9c` (last touched by `e7626d4`, 2026-12-21) |
| Container PID 1 (`nested_bootstrap`) | `tools/kde-sandbox/kde_sandbox/nested_bootstrap.py` (595 lines) |
| Image recipe | `tools/kde-sandbox/Containerfile` (33 lines) |
| Toolset docs | `tools/kde-sandbox/README.md` (229 lines), `docs/agents/kde-sandbox.md` (412 lines) |
| Host-level acceptance suite | `tools/kde-sandbox/acceptance.py` (109683 bytes; read only the `list` and image-label sections) |
| Pocockpit side | `pocockpit` at `origin/master` `b64ac76`; `AGENTS.md`, `docs/agents/verification.md`, `src/main/index.ts`, `src/main/clipboard.ts` |

Method: read the harness source line by line; ran only read-only host commands
(`kde-harness --help`, `kde-harness list`, `podman ps -a`, `podman images`,
`podman inspect`, `podman image inspect`, `ls`). No Sandbox was started or
stopped and no host container was created, modified, or removed.

Observed host environment at the time of research:

```
$ podman --version
podman version 5.8.9
$ python3 --version
Python 3.14.10
$ echo $XDG_RUNTIME_DIR
/run/user/1000
$ ls -ld /run/user/1000/kde-sandbox ; ls /tmp/kde-sandbox
drwxr-xr-x. 2 nicholas nicholas 40 Dec 21 16:07 /run/user/1000/kde-sandbox
ls: cannot access '/tmp/kde-sandbox': No such file or directory
$ ls -l /dev/dri/renderD128
crw-rw-rw-. 1 root render 226, 128 Dec 11 07:16 /dev/dri/renderD128
$ podman images --format '{{.Repository}}:{{.Tag}}' | grep kde-sandbox
localhost/kde-sandbox:43        (24 hours old; image id a83a3faa29b7)
$ tools/kde-sandbox/kde-harness list
No Sandboxes.
$ podman ps -a --filter label=org.kde-sandbox.managed-by=kde-harness --format '{{.Names}}|{{.Status}}'
(empty, exit 0)
```

So at research time: no Sandboxes existed, the runtime root existed but was
empty, the owned image `localhost/kde-sandbox:43` was already built, and no
`state.json` existed anywhere on disk to sample. All runtime-state field names
below therefore come from the source, not from a live file.

## 1. Facts — enumerating Harness-managed Sandboxes

### 1.1 `kde-harness list` is a human table, and only that

`cmd_list` (`kde-harness:581-611`):

- Runs `podman ps -a --format "{{.Names}}"` — every container, all states — then
  keeps names starting with `kde-sandbox-` (`:585-594`), then calls
  `podman inspect` on each and keeps only containers whose
  `org.kde-sandbox.managed-by` label equals `kde-harness` (`:595-597`,
  `is_managed` at `:221-224`).
- Prints `No Sandboxes.` when the filtered set is empty (`:605-607`).
- Otherwise prints a fixed-column table (`:608-610`):

  ```python
  print(f"{'NAME':<28} {'STATE':<10} {'REPO MOUNT':<44} OUTBOX")
  print(f"{slug:<28} {state:<10} {(repo or '-'):<44} {outbox or '-'}")
  ```

  Columns are `NAME`, `STATE`, `REPO MOUNT`, `OUTBOX`; missing repo/outbox render
  as `-`.
- **Not machine-readable, in three specific ways**: (a) no `--json`, `--format`,
  or any option at all — `parse_args(argv)` is called with no arguments declared
  (`:582-583`), so any extra flag exits 2; (b) no quoting/escaping — a host path
  containing a space is indistinguishable from the column separator, and a path
  longer than 44 characters overflows its field and shifts `OUTBOX` right
  (`:610`); (c) nothing in the row is structured, so a consumer must parse text.
- Fields *absent* from `list`: size, image tag, created time, container id,
  Sandbox runtime state directory, and Nested Desktop readiness.
- It is genuinely read-only (no writes, no podman mutations): asserted by the
  acceptance suite, `acceptance.py:486-511` ("`list` is read-only: every
  container and file must be untouched").
- `list` calls `require_podman()` (`:584`) but **not** `check_render_node()`; it
  needs `podman` on PATH and nothing else (not even an existing Sandbox).

### 1.2 There is no machine-readable listing mode in the Harness

`USAGE` (`kde-harness:56-75`) lists `list` with no options. The only command
that emits JSON is `windows` (`:882-920`), which lists Nested Desktop app
windows, not Sandboxes. `start` and `launch` print key/value text and a one-line
JSON object respectively (`print_start` at `:369-391`; `cmd_launch` at
`:1002-1011`).

### 1.3 Querying Podman directly works and is the only fully faithful view

The managed marker is a container label added unconditionally by
`start_container` (`kde-harness:414-415`):

```
--label org.kde-sandbox.managed-by=kde-harness
```

plus `org.kde-sandbox.sandbox-name=<slug>`, `org.kde-sandbox.outbox=<host path>`,
`org.kde-sandbox.size=<WxH>` (`:416-421`), and `org.kde-sandbox.repo=<host path>`
only when `--repo` was given (`:423-424`). The same label pair is also on the
image itself (`Containerfile:3-4`, observed: `org.kde-sandbox.managed-by:
kde-harness` and `org.kde-sandbox.image: localhost/kde-sandbox:43` in
`podman image inspect localhost/kde-sandbox:43`), so an image-label filter is a
separate (not sufficient) signal.

Observed proof the label filter syntax works on this Podman 5.8.9:

```
$ podman ps -a --filter label=com.docker.compose.project=odysseus --format '{{.Names}}'
odysseus-ntfy-1
odysseus-searxng-1
odysseus-chromadb-1
odysseus-odysseus-1
$ podman ps -a --filter label=org.kde-sandbox.managed-by=kde-harness --format '{{.Names}}|{{.Status}}'
(empty output, exit 0)
```

Useful per-container `podman inspect` fields (the harness uses the same ones):
`.State.Status` (`container_state` at `:213-216`), `.Config.Labels`
(`:217-219`), `.Mounts[]` (`:225-229`), `.Id` (`:543`, `:457`).

Note that `list` itself does the same thing less efficiently: `podman ps -a`
plus one `podman inspect` per `kde-sandbox-*` container (`:585-603`) — N+1 podman
invocations per refresh, because the name list is not label-filtered first.

### 1.4 Runtime `state.json` and the runtime root

Runtime root (`kde-harness:112-119`):

```python
def runtime_root() -> Path:
    base = os.environ.get("XDG_RUNTIME_DIR") or "/tmp"
    return Path(base) / "kde-sandbox"
def state_dir(slug: str) -> Path:
    return runtime_root() / slug
```

so the directory is `${XDG_RUNTIME_DIR:-/tmp}/kde-sandbox/<slug>/`, mode 0700
(`create_state_dir`, `:280-288`), also bind-mounted into the container at
`/run/kde-sandbox` (`CONTAINER_STATE_MOUNT = "/run/kde-sandbox"`, `:20`;
mount at `:436`).

Contents of `<slug>/`:

| File | Written by | Notes |
|---|---|---|
| `state.json` | host `write_state` (`:321-366`) | Written only at the end of a successful `start` (`:576`) and on an idempotent `start` hit (`:544`). Mode 0600, atomic `os.replace` (`:363-366`). |
| `nested-ready.json` | container PID 1, `nested_bootstrap.py:509-545` | Written when the Nested Desktop is up; unlinked at bootstrap start (`:203-207`) and in the `finally` block (`:584-590`). |
| `kde_sandbox/` | host `install_container_package` (`:290-306`) | Copy of the container-side modules, mounted at `/run/kde-sandbox` and used via `PYTHONPATH`. |
| `logs/` | `create_state_dir` (`:287`), `launch` (`:966-972`), Input Helpers | `launch-<N>.log`, `pointer-helper.log`, `keyboard-helper.log`, `dbus.log`. |
| `pointer-input.sock`, `keyboard-input.sock` | container Input Helpers | Paths recorded in `nested-ready.json` (`nested_bootstrap.py:527-534`) and looked up host-side at `kde-harness:1073` (`state_dir(slug) / f"{kind}-input.sock"`). |

`state.json` keys (`kde-harness:350-362`): `sandbox_name`, `container_name`,
`container_id`, `image`, `repo`, `outbox`, `size`, `created_at`, `options`
(`{repo, outbox, size}`), `nested`, `input_helpers`. `created_at` is preserved
across an idempotent restart when `container_id` is unchanged (`:333-341`).

`nested-ready.json` keys (`nested_bootstrap.py:509-540`): `ready`, `size`,
`width`, `height`, `outer_wayland_display`, `inner_wayland_display`,
`sway_socket`, `dbus_session_bus_address`, `pids` (`dbus`, `sway`, `kwin`,
`activity`, `kded`, `plasmashell`), `env` (the full Nested Desktop environment),
`input_helpers` (`pointer`/`keyboard`: `pid`, `socket`, `log`,
`wayland_display`), `started_at`.

**`state.json` is a snapshot, not live state.** It is never rewritten when a
Nested Desktop dies, and `write_state` carries the previous `nested` value
forward if it cannot re-read `nested-ready.json` (`:342-343`), so a stale
"ready" can persist in `state.json` after a crash. Decisions that need liveness
must combine `podman inspect` state with the presence and parse of
`nested-ready.json` (which is what `read_nested_info` does: returns `None` unless
the file parses and `ready` is truthy, `:308-319`).

## 2. Facts — unmanaged and broken states, and what can detect them

| Case | `list` | `start` | `stop` | Detectable by |
|---|---|---|---|---|
| Foreign container named `kde-sandbox-<slug>` without the managed label | **silently omitted** (`:596-597`) | refuses, exit 1 (`:523-527`) | refuses, exit 1 (`:626-629`) | direct podman query only (name prefix `kde-sandbox-` **and** missing label) |
| Managed container `running`, state dir or `nested-ready.json` missing | shown as `STATE=running` (no state-dir check at all, `:590-603`) | fails: "running but its Nested Desktop is not ready; stop and start it again" (`:537-541`) | removes container and state dir, exit 0 | compare podman state with `nested-ready.json` presence; or `windows`/`run` error text (`require_running_sandbox`, `:718-743`; `cmd_run`, `:683-700`) |
| Managed container `exited`/`created`/`paused` (stale) | shown with that `STATE` | force-removes it and its state dir, then starts fresh; prints "Removing stale ..." to stderr (`:552-557`) | removes it, prints "Stopped ..." (`:630-634`) | podman state; `list` STATE column |
| Exited container with a leftover `nested-ready.json` (PID 1 killed by SIGKILL, so the `finally` unlink never ran, `nested_bootstrap.py:579-591`) | shown as `exited` | replaced as stale | removed | podman state is checked before readiness on every path (`:528-529`, `:731-739`, `:474-489`), so a stale ready file does not fool the harness |
| State dir present, no container (manual `podman rm -f`, or `stop` run under a different `XDG_RUNTIME_DIR`) | invisible | `remove_state_dir` before starting (`:558-559`) | removed, exit 0 ("nothing to stop") | filesystem walk of `${XDG_RUNTIME_DIR:-/tmp}/kde-sandbox/*` only |
| `state.json` `container_id` ≠ live container `.Id` (name reuse or tampering) | not checked | not checked | not checked | only a consumer that compares the two |
| Duplicate Sandboxes with one name | impossible | — | — | container names are unique (`--name kde-sandbox-<slug>`, `:412-413`) |

The harness's own contract for "unmanaged" is: it only ever touches containers
that both match the `kde-sandbox-` prefix and carry the managed label
(`docs/agents/kde-sandbox.md:44-47`); everything else it refuses or ignores.

Consequence: **`list` is not a complete inventory.** A `kde-sandbox-*` container
that lacks the label is invisible in `list` but will still block `start`/`stop`
for that Sandbox Name with a refusal. Showing "all Harness-managed Sandboxes"
truthfully therefore means either querying Podman directly or accepting that
unmanaged look-alikes are out of scope.

## 3. Facts — observability fields per Sandbox

| Ticket field | Where it is available | Notes / caveats |
|---|---|---|
| **Sandbox Name** | container name suffix after `kde-sandbox-` (`:598`); label `org.kde-sandbox.sandbox-name` (`:417`); `state.json.sandbox_name` (`:351`); `KDE_SANDBOX_NAME` env inside the container (`:439`) | Name shape is fixed: `[a-z0-9][a-z0-9-]*` (`SLUG_RE`, `:50`; `validate_slug`, `:84-91`) — no uppercase, no `_`, no leading/trailing `-`, no length limit. `list` derives it from the container name, not the label. |
| **state** (`running`/`exited`/stopped) | `podman inspect` `.State.Status` via `container_state` (`:213-216`); `list` STATE column (`:610`) | The harness prints whatever Podman reports (`:552-553` interpolates `status`) and only ever branches on `status == "running"` (`:529`, `:685`, `:731`). Observed on unrelated containers, Podman prints `exited` and `running`; treat only `running` as live. There is no separate "stopped" state — `stop` removes the container (`:630`), so a stopped Sandbox has **no row at all** (`acceptance.py:538-541`). |
| **Nested Desktop ready** | `nested-ready.json` presence + `ready` truthy (`read_nested_info`, `:308-319`); last-known snapshot in `state.json.nested` (`:360`); `nested.size`, `width`, `height`, `pids`, `input_helpers` (`nested_bootstrap.py:509-540`) | Not in `list`, not in Podman metadata. Only the file is a live-ish signal; `state.json.nested` can be stale (see §1.4). `start` writes it via `wait_nested_ready` (`:474-501`). |
| **container id** | `podman inspect` `.Id` (`:457`, `:543`); `state.json.container_id` (`:353`); `print_start` prints the first 12 chars (`:384`) | `podman ps --format '{{.ID}}'` is 12 chars by default; full id needs `inspect`. |
| **Repo Mount** | `.Mounts[Destination="/work"].Source`, falling back to label `org.kde-sandbox.repo` (`:601`); `state.json.repo` / `options.repo` (`:355`, `:359`) | `null`/absent when `start` was called without `--repo` (`:423-424`, `:433-434`). `list` renders `-`. |
| **Outbox** | `.Mounts[Destination="/out"].Source` or label `org.kde-sandbox.outbox` (`:602`); `state.json.outbox` / `options.outbox` (`:356`, `:359`) | Default is `~/.cache/kde-sandbox/<slug>/out` (`default_outbox`, `:121-123`), always mounted (`:435`). |
| **size** | label `org.kde-sandbox.size` (`:421`); `state.json.size` and `options.size` (`:357`, `:359`); `nested-ready.json.size/width/height` (`nested_bootstrap.py:510-512`) | **Not in `list` and not in `podman inspect` mounts.** Default `1280x800` (`:508`); validated by `SIZE_RE` (`:51`, `:101-107`). |
| **created time** | `podman inspect` `.Created`; `state.json.created_at` (epoch float, `:358`) | Observed Podman format on an existing container: `2026-06-07 13:08:12.704310208 +0200 CEST`. `created_at` is preserved across idempotent `start` when the container id is unchanged (`:333-341`). **Not in `list`.** |
| **externally started vs Pocockpit** | **nothing in the harness distinguishes them** | See below. |

Why origin is not observable in container metadata (facts):

- `start` accepts only `--name`, `--repo`, `--out`, `--size` (`:502-514`); there
  is no `--label`, `--env`, or metadata pass-through.
- The label set is fixed (`:414-424`) and the environment is fixed:
  `SANDBOX_ENV` (`:37-46`), plus `KDE_SANDBOX_NAME=<slug>` (`:439`), plus
  `PYTHONPATH=/run/kde-sandbox` (`:443`).
- `state.json` has no origin/owner/creator field (`:350-362`) and is written
  only by the harness.
- There is no harness command to attach a label after creation (`stop`, `run`,
  `launch`, `screenshot`, `windows`, `list` are the only mutation-adjacent verbs;
  `cmd_run` just `podman exec`s, `:679-715`).

The only origin signals available to Pocockpit are therefore its own bookkeeping
(its session store / `userData` state) or a Sandbox Name convention it chooses.

## 4. Facts — `start` / `stop` behaviour Pocockpit will call

### 4.1 Name validation and collisions

- `start` requires `--name` (`:507`); every other command takes `--name` and
  falls back to `KDE_SANDBOX_NAME`, erroring if neither is present
  (`require_name`, `:92-100`). Explicit `--name` wins. `start` never reads
  `KDE_SANDBOX_NAME` (`docs/agents/kde-sandbox.md:29-33`).
- `validate_slug` (`:84-91`) rejects anything not matching
  `[a-z0-9][a-z0-9-]*`, so a Pocockpit-derived name must be lowercased and
  stripped of anything outside that set.
- Container name is `kde-sandbox-<slug>` (`container_name`, `:108-110`).
- Collision handling on `start` (`:520-559`):
  1. Existing container not managed → error, exit 1, nothing touched.
  2. Existing managed, `running`, and recorded `(repo, outbox, size)` equal to
     the requested ones → **idempotent success**: refreshes `state.json`,
     prints `Sandbox '<slug>' is already running with identical options.` plus
     `Status: existing`, exit 0 (`:536-546`, `print_start` `:379-391`). Requires
     `nested-ready.json` to be readable; otherwise it fails (`:537-541`).
  3. Existing managed, `running`, different options → error naming current and
     requested options and telling you to `stop` first, exit 1 (`:547-551`).
  4. Existing managed, any other state → force-removes container and state dir,
     then starts fresh (`:552-557`).
- Option comparison is label-based (`recorded_options`, `:231-237`) against the
  *resolved* desired paths (`:531-535`); `resolve_repo`/`resolve_outbox`
  `expanduser`+`resolve()` (`:125-146`), so passing the default Outbox path
  explicitly compares equal to a Sandbox started without `--out`.

### 4.2 `stop`

`cmd_stop` (`:614-637`):

- Name from `--name` or `KDE_SANDBOX_NAME`; `require_podman()`; `podman inspect`.
- No container → removes any leftover state dir, prints
  `Sandbox '<slug>' is not running; nothing to stop.`, **exit 0** (idempotent).
- Container present but unmanaged → error, exit 1, nothing removed.
- Container present and managed → `podman rm -f` (`remove_container_force`,
  `:394-399`), then `remove_state_dir(slug)` (`:632`), prints `Stopped Sandbox
  '<slug>' (container <cname> removed).`, exit 0.
- Never removes the image, the Outbox, or Repo Mount files; no `stop --all`
  (`docs/agents/kde-sandbox.md:103-111`).
- There is no graceful shutdown handshake: `podman rm -f` sends the kill and the
  container's `finally` cleanup (`nested_bootstrap.py:579-591`) may or may not
  run in time. Consequence for Pocockpit: after a successful `stop`, expect the
  container gone and the state dir gone; do not expect anything from the
  container's logs to be preserved (they are removed with the state dir).

### 4.3 Exit codes and error channel

- `0` success; `1` any `HarnessError` with `Error: <message>` on stderr
  (`main`, `:1393-1417`); `2` argparse/usage errors (argparse's own
  `SystemExit(2)`, raised before `main`'s handler; usage errors print the usage
  text, `:56-75`).
- Errors are human-readable sentences, not codes; Pocockpit should not parse
  them for control flow beyond maybe display, and must not rely on message text
  staying stable. stdout on `start` is the `print_start` block (`:379-391`);
  stderr carries build progress, stale-container notices, and errors.

### 4.4 Prerequisites and failure modes

| Prerequisite failure | Where | Behaviour |
|---|---|---|
| `podman` not on PATH | `require_podman`, `:158-164` | `all` commands (start/list/stop/...) fail exit 1 with an actionable message; no sudo/Docker fallback. Note: `start` checks this *after* argument/path validation (`:515-517`). |
| `/dev/dri/renderD128` missing, wrong file type, or not r/w by the host uid | `check_render_node`, `:166-191` | `start` fails exit 1 **before** any container is created; no software-rendering fallback. Only `start` calls it (`:518`); `list`/`stop` do not. |
| `--repo` missing or not a directory | `resolve_repo`, `:125-135` | fails exit 1 before podman is touched. |
| `--out` exists and is not a directory, or cannot be created/written | `resolve_outbox`/`ensure_outbox_dir`, `:136-157` | fails exit 1 (the `mkdir` check happens in `start` at `:561`). |
| Image missing and `podman build` fails | `ensure_image`, `:255-275` | fails exit 1, no container created; build output is on the harness's inherited stdout/stderr, not captured. |
| Image missing (first start) | `ensure_image`, `:255-275` | `podman build` runs **synchronously with no timeout**, `capture_output` unset, progress inherited; the notice `Building image localhost/kde-sandbox:43 ... this may take a few minutes` goes to stderr (`:261-265`). |
| Nested Desktop never becomes ready | `wait_nested_ready`, `:474-501` | `NESTED_READY_TIMEOUT = 45.0` (`:54`), polling every 0.1 s; on expiry (or if the container vanishes or its state stops being `running`) the start exception handler force-removes the container **and** the state dir (`:569-575`) and the error includes `podman logs --tail 40` (truncated to 2000 chars, `:462-472`). |
| Container start itself (`podman run`) fails or hangs | `start_container`, `:449-454` | non-zero exit becomes a `HarnessError` with stderr; **no timeout**, so a hung `podman run` hangs `start`. |
| Another start races for the same name | not handled | There is no lock file; two concurrent `start` calls for one name race on `podman run --name` (second fails) and on the state dir. Pocockpit should serialise per Sandbox Name. |

Normal timing: readiness is expected in roughly 6–10 s after the container
starts (`docs/agents/kde-sandbox.md:70-75`), bounded by the 45 s timeout; a first
run that must build the image can take "a few minutes" (`README.md:24-26`).

### 4.5 `XDG_RUNTIME_DIR` is part of the contract

`runtime_root()` reads the environment **at call time** (`:112-115`), so the
Sandbox's state directory is whatever `XDG_RUNTIME_DIR` the harness process saw.
Three concrete consequences (all derived from the source above):

1. **Different `XDG_RUNTIME_DIR` on `start` for an already-running Sandbox**:
   `read_nested_info(slug)` looks in the wrong directory → returns `None` →
   `start` fails with "running but its Nested Desktop is not ready; stop and
   start it again" (`:537-541`) even though the Sandbox is healthy. This is the
   single sharpest idempotency trap for a GUI caller.
2. **Different `XDG_RUNTIME_DIR` on `stop`**: the container is removed (Podman
   does not depend on the env) but `remove_state_dir` clears the wrong directory
   (`:632`), leaving the real state dir orphaned on disk (case 5 in §2).
3. **Unset `XDG_RUNTIME_DIR`** (common when a GUI app is launched from a
   desktop entry without the user-session env): the harness falls back to
   `/tmp/kde-sandbox` (`:113`), a different namespace from
   `/run/user/1000/kde-sandbox`. The container mount also follows this
   (`:436`), so a Sandbox started that way is internally consistent but
   invisible to a caller that looks in `/run/user/<uid>/kde-sandbox` — and vice
   versa.

`list` is immune to this (it reads only Podman metadata); every other verb,
including `start`'s idempotency check and `stop`'s cleanup, is not.

## 5. Facts — locating the toolset and the environment Pocockpit must supply

- The Harness is **not** in the Pocockpit repository. In the workspace layout it
  lives at `../tools/kde-sandbox/kde-harness` relative to the Pocockpit repo root
  (`pocockpit/AGENTS.md` "Live desktop testing"; `pocockpit/docs/agents/verification.md:11`
  cites the same relative path). A standalone clone of `nicho1991/pocockpit` has
  no `../tools/` directory at all, and Pocockpit's `package.json`/`scripts/` do
  not reference or vendor the harness (grep for `kde-sandbox|kde-harness|
  kde_sandbox` across `src`, `scripts`, `docs`, `tests`, `package.json` matches
  only `docs/agents/verification.md:11`).
- The script is self-contained in code but **not** in files: it reads sibling
  paths relative to its own location — `CONTAINERFILE = SCRIPT_DIR / "Containerfile"`
  (`kde-harness:19`), `CONTAINER_PACKAGE_DIR = SCRIPT_DIR / "kde_sandbox"` and
  the required modules (`:22-29`, checked in `install_container_package`,
  `:290-306`). Copying only the script breaks a first-run `start` (image recipe
  missing, `:258-260`; container modules missing, `:291-293`).
- Runtime requirements of the child process: `podman` on `PATH` (`:159`),
  `python3` via the shebang `#!/usr/bin/env python3` (`:1`; 3.14.10 here, stdlib
  only), the render node (only for `start`), and a consistent `XDG_RUNTIME_DIR`
  (§4.5). `HOME` matters for `default_outbox` (`:122`) — a different `HOME` than
  the one used at `start` changes the *requested* default Outbox and therefore
  turns an idempotent `start` into an option-mismatch error (`:531-535`,
  `:547-551`).
- Pocockpit's existing conventions that a path setting would fit into:
  `userData` is pinned to `<appData>/dev.nicho.pocockpit`
  (`src/main/index.ts:30-33`) and the app state store is
  `<userData>/<APP_STATE_FILENAME>` (`src/main/index.ts:96`); there is currently
  no configuration key for external tool paths. `src/main/clipboard.ts:80`
  shows the existing pattern for shelling out to a helper CLI with an explicit
  `env` argument — the same seam shape a harness adapter would use.

## 6. Options (not a decision)

### 6.1 How to enumerate

- **A — Parse `kde-harness list`.** Zero new surface, honours "managed only" by
  construction, but the table loses size/created/container-id/readiness, and
  whitespace-parsing breaks on paths with spaces or > 44 chars (§1.1). It also
  cannot see unmanaged `kde-sandbox-*` look-alikes.
- **B — Query Podman directly** (`podman ps -a --filter
  label=org.kde-sandbox.managed-by=kde-harness --format json`, or
  `podman inspect` over the filtered names) and read the runtime state files for
  readiness/size/created. Gets every field in §3, sees unmanaged look-alikes by
  filtering on the `kde-sandbox-` prefix instead of the label, and needs only
  `podman` (no harness process for observation). Costs Pocockpit a dependency on
  harness-internal label names and on the `state.json`/`nested-ready.json`
  schema — both undocumented as a stable API but both fixed in the source.
- **C — Ask for a `list --json` (or `--format json`) option in the Harness.**
  Small, localised change to `cmd_list` (`:581-611`), gives one authoritative
  machine-readable source; but it is a change in the workspace toolset
  (`/home/nicholas/workspace`), a different repository from Pocockpit, so it
  lands as a separate branch/change and becomes a version skew Pocockpit must
  tolerate either way (an older harness without `--json`).

### 6.2 How to control (start/stop)

- **A — Shell out to `kde-harness start` / `kde-harness stop`.** Reuses all the
  validation, idempotency, stale-replacement, unmanaged-refusal, image-build and
  readiness logic described in §4; Pocockpit's own code stays a thin spawn +
  timeout + error-normalisation layer. Drawbacks: text output, exit-code-only
  errors, and the `start` call can be long (image build unbounded) or hang,
  so the adapter must own a timeout and orphan cleanup.
- **B — Call `podman` directly for control too.** Would require Pocockpit to
  replicate the label scheme, the mount/env/device/userns argument list
  (`:408-448`), the `kde_sandbox` package copy into the state dir, the
  `nested-ready.json` wait, and the option-mismatch/unmanaged-refusal rules —
  i.e. reimplement ~150 lines of harness contract that would silently drift.
- **C — A small adapter module in Pocockpit** (recommended shape in §7) that
  wraps A for control and B for observation, with an explicit "harness not
  found" state.

### 6.3 How to find the Harness and configure paths/env

Candidate resolution strategies, in isolation or combined:

1. **Env override** (e.g. `POCOCKPIT_KDE_HARNESS` or `KDE_HARNESS`): absolute
   path to the `kde-harness` script; trivially set by a developer or a test.
2. **User setting** persisted in Pocockpit's own state (`userData` JSON, same
   store as `index.ts:96`), editable in the UI.
3. **Search order**: `<repo root>/../tools/kde-sandbox/kde-harness` (workspace
   layout), then `kde-harness` on `PATH`, then common user locations. Must
   validate that the sibling `Containerfile` and `kde_sandbox/` exist next to
   the found script (§5), and report the paths checked when nothing is found.
4. **Vendor a copy** (subtree, submodule, or copy into `scripts/`) so a
   standalone clone works with no configuration. Highest convenience, but
   creates a second copy of the harness that can skew from the workspace one,
   and the harness is a distinct owned toolset in this workspace.
5. **Degrade cleanly**: if no harness is found (standalone clone with no
   override), Pocockpit shows the Sandbox feature as unavailable and names what
   it looked for, rather than failing at click time.

Environment the adapter must set/keep for the child: inherit Electron's env;
force `XDG_RUNTIME_DIR` to `process.env.XDG_RUNTIME_DIR ?? '/run/user/<uid>'`
(never unset — §4.5); keep `HOME` consistent (it determines the default
Outbox); ensure `PATH` includes `podman`; always pass `--name` explicitly and
never rely on `KDE_SANDBOX_NAME`.

## 7. Recommendation (separate from the facts above)

- **Control: shell out to `kde-harness start` / `kde-harness stop`.** The
  contract in §4 is rich and subtle (idempotency, stale replacement, unmanaged
  refusal, readiness wait, XDG_RUNTIME_DIR sensitivity); reimplementing it over
  Podman is the riskiest option for the least gain.
- **Observation: query Podman + read the runtime state files, not the `list`
  table.** `list` cannot supply readiness, size, created time, container id, or
  unmanaged look-alikes, and its column layout is not safely machine-readable.
  A single `podman ps -a --filter label=org.kde-sandbox.managed-by=kde-harness
  --format json` (or label filter + `podman inspect`) plus a read of
  `<state dir>/nested-ready.json` and `state.json` covers every field in §3.
  Isolate the label names and file schema in one adapter module so a harness
  bump touches one file.
- **Do not block on a `list --json` in the toolset.** It is a nice-to-have and
  would be a small change to `cmd_list`, but it is a second repository and a
  version-skew risk; the adapter still needs Podman + state files for readiness
  and size regardless.
- **Make `XDG_RUNTIME_DIR` explicit and shared.** Compute it once in the adapter
  (`process.env.XDG_RUNTIME_DIR` or `/run/user/<uid>`), pass it to every harness
  spawn and use the same value for the state-file reads. This is the difference
  between "start is idempotent" and "start fails on a healthy Sandbox".
- **Own the timeout.** Pre-check whether `localhost/kde-sandbox:43` exists (`podman
  image exists`) to decide between a long first-run budget (minutes, image
  build) and a short one (> 45 s readiness + margin). On timeout, kill the child
  and re-inspect rather than assuming failure; a killed `start` mid-build or
  mid-wait can leave a container behind (`:569-575` only runs when the harness
  itself raises).
- **Origin tagging: use a Pocockpit name convention + own store.** The harness
  has no creator field and no label/env pass-through, so the only reliable
  "started by Pocockpit" signal is a naming rule Pocockpit controls, backed by
  its own session store. Derive the slug by lowercasing and stripping to
  `[a-z0-9-]` (`:50`) with a length cap.
- **Path configuration: env override → user setting → workspace-relative search
  → PATH**, with a "not found" state that names the checked paths. Skip vendoring
  in the first pass; revisit if standalone-clone support without configuration
  becomes a requirement.

## 8. Not verified / open questions

- No Sandbox was started (by brief), so no live `state.json` or
  `nested-ready.json` was sampled; field names come from source. The exact
  Podman `State.Status` vocabulary for Sandboxes is inferred: only `running` and
  `exited` are observed here (on unrelated containers), and the harness only
  ever compares against `"running"`.
- `podman inspect` cost per refresh: `list` does N+1 invocations (`:585-603`);
  a single `podman ps --format json` or a multi-name `podman inspect` would be
  cheaper. Not benchmarked here.
- Whether killing `kde-harness start` during `podman build` or during the 45 s
  readiness wait leaves a partial image, a dangling container, or a state dir
  behind — plausible from `:562-575` (the exception handler only runs inside the
  harness) but not tested, because it would require mutating host state.
- Behaviour when `podman` exists but rootless storage/user-namespace setup is
  broken (e.g. `/etc/subuid` missing): `start` would surface it as a `podman
  run`/build failure string; not exercised.
- What `PATH`/`XDG_RUNTIME_DIR`/`HOME` the installed Pocockpit desktop entry
  actually provides (the entry is generated by `scripts/`); needs a live check
  before relying on the `process.env` fallbacks in §7.
- Whether `podman rm -f` reliably lets the container's `finally` block
  (`nested_bootstrap.py:579-591`) run before the state dir is deleted host-side
  (`kde-harness:632`) — irrelevant to the caller except for log preservation,
  which is not part of the contract.
