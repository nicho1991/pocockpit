#!/usr/bin/env python3
"""Host-level acceptance for the KDE Sandbox Harness.

Exercises the public CLI seam only: tools/kde-sandbox/kde-harness. Uses the host's
rootless Podman to inspect image ownership, isolation, and container cleanup;
never imports Harness internals. Covers lifecycle, run, Nested Desktop launch,
screenshot, windows, pointer/keyboard Input Helpers, error paths, and prints
stable metrics for comparing consecutive runs.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
HARNESS = HERE / "kde-harness"
OWNED_IMAGE = "localhost/kde-sandbox:43"
SPIKE_IMAGE = "localhost/fedora-kde-input-spike:43"
MANAGED_LABEL = "org.kde-sandbox.managed-by"
MANAGED_VALUE = "kde-harness"
SANDBOX_ENV = {
    "HOME": "/home/sandbox",
    "XDG_RUNTIME_DIR": "/run/user/1000",
    "XDG_CONFIG_HOME": "/home/sandbox/.config",
    "XDG_CACHE_HOME": "/home/sandbox/.cache",
    "XDG_DATA_HOME": "/home/sandbox/.local/share",
    "XDG_STATE_HOME": "/home/sandbox/.local/state",
}
FORBIDDEN_GUI_ENV = (
    "WAYLAND_DISPLAY",
    "DISPLAY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_SESSION_TYPE",
    "XDG_CURRENT_DESKTOP",
    "DESKTOP_SESSION",
    "QT_QPA_PLATFORM",
    "KDE_FULL_SESSION",
)
HOST_UID = os.getuid()
POINTER_HELPER_PATTERN = r"kde_sandbox\.pointer_helper"
KEYBOARD_HELPER_PATTERN = r"kde_sandbox\.keyboard_helper"


class SkipCheck(Exception):
    pass


class Results:
    def __init__(self) -> None:
        self.rows: list[tuple[str, bool, str]] = []

    def run(self, name: str, fn) -> None:
        try:
            detail = fn() or ""
            self.rows.append((name, True, detail))
            print(f"PASS: {name}")
            if detail:
                print(f"      {detail}")
        except SkipCheck as exc:
            self.rows.append((name, True, f"skipped: {exc}"))
            print(f"SKIP: {name} - {exc}")
        except Exception as exc:
            self.rows.append((name, False, f"{type(exc).__name__}: {exc}"))
            print(f"FAIL: {name} - {type(exc).__name__}: {exc}")

    def failed(self) -> int:
        return sum(1 for _, ok, _ in self.rows if not ok)

    def summary(self) -> None:
        passed = sum(1 for _, ok, _ in self.rows if ok)
        failed = self.failed()
        print(f"\nSummary: {passed} passed, {failed} failed, {len(self.rows)} criteria")


class Context:
    def __init__(self) -> None:
        self.temp_root = Path(tempfile.mkdtemp(prefix="kde-sandbox-acceptance-"))
        self.prefix = f"acc-{os.getpid()}-{int(time.time())}"
        self.primary_name = f"{self.prefix}-a"
        self.repo_default_outbox_name = f"{self.prefix}-b"
        self.no_repo_name = f"{self.prefix}-c"
        self.d_name = f"{self.prefix}-d"
        self.stale_name = f"{self.prefix}-stale"
        self.size_name = f"{self.prefix}-size"
        self.repo_a = self.temp_root / "repo-a"
        self.repo_b = self.temp_root / "repo-b"
        self.repo_d = self.temp_root / "repo-d"
        self.out_a = self.temp_root / "out-a"
        self.out_d = self.temp_root / "out-d"
        self.out_other = self.temp_root / "out-other"
        self.out_ptr = self.temp_root / "out-ptr"
        self.out_kbd = self.temp_root / "out-kbd"
        self.repo_other = self.temp_root / "repo-other"
        self.ptr_name = f"{self.prefix}-ptr"
        self.kbd_name = f"{self.prefix}-kbd"
        self.keyboard_kwrite: dict | None = None
        for d in (
            self.repo_a,
            self.repo_b,
            self.repo_d,
            self.out_other,
            self.out_ptr,
            self.out_kbd,
            self.repo_other,
        ):
            d.mkdir(parents=True, exist_ok=True)
        self.spike_before = podman_image_id(SPIKE_IMAGE)
        self.owned_before = podman_image_id(OWNED_IMAGE)
        self.foreign_containers_before = self._container_names()
        self.started_procs: dict[str, subprocess.CompletedProcess] = {}
        self.touched_names: list[str] = []
        self.default_outbox_slugs: list[str] = []
        self.a_start_proc: subprocess.CompletedProcess | None = None
        self.notes: list[str] = []
        self.metrics: dict[str, str] = {}

    @staticmethod
    def _container_names() -> set[str]:
        proc = podman("ps", "-a", "--format", "{{.Names}}")
        if proc.returncode != 0:
            return set()
        return {line.strip() for line in proc.stdout.splitlines() if line.strip()}

    def record_metric(self, key: str, value: object) -> None:
        self.metrics[key] = str(value)

    def print_metrics(self) -> None:
        if not self.metrics:
            return
        print("\nMetrics (stable values for comparing consecutive runs):")
        for key in sorted(self.metrics):
            print(f"  {key}={self.metrics[key]}")

    def foreign_containers(self) -> set[str]:
        return {name for name in self.foreign_containers_before if not name.startswith("kde-sandbox-")}

    def tracked(self, name: str) -> str:
        if name not in self.touched_names:
            self.touched_names.append(name)
        return name

    def runtime_dir(self) -> Path:
        base = os.environ.get("XDG_RUNTIME_DIR") or "/tmp"
        return Path(base) / "kde-sandbox"

    def default_outbox(self, slug: str) -> Path:
        return Path.home() / ".cache" / "kde-sandbox" / slug / "out"

    def default_logs(self, slug: str) -> Path:
        return Path.home() / ".cache" / "kde-sandbox" / slug / "logs"


def run_cli(
    args: list[str],
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess:
    return subprocess.run(
        [str(HARNESS), *args],
        cwd=str(cwd) if cwd else None,
        env=env,
        capture_output=True,
        text=True,
    )


def podman(*args: str, capture: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["podman", *args],
        capture_output=capture,
        text=True,
    )


def podman_image_id(image: str) -> str | None:
    proc = podman("image", "exists", image)
    if proc.returncode == 1:
        return None
    if proc.returncode != 0:
        raise AssertionError(f"podman image exists {image} failed: {proc.stderr.strip()}")
    proc = podman("image", "inspect", image, "--format", "{{.Id}}")
    if proc.returncode != 0:
        raise AssertionError(f"podman image inspect {image} failed: {proc.stderr.strip()}")
    return proc.stdout.strip()


def inspect_container(cname: str) -> dict | None:
    exists = podman("container", "exists", cname)
    if exists.returncode == 1:
        return None
    if exists.returncode != 0:
        raise AssertionError(f"podman container exists {cname} failed: {exists.stderr.strip()}")
    proc = podman("inspect", cname)
    if proc.returncode != 0:
        raise AssertionError(f"podman inspect {cname} failed: {proc.stderr.strip()}")
    import json

    data = json.loads(proc.stdout)
    return data[0]


def container_state(cname: str) -> str:
    info = inspect_container(cname)
    assert info is not None, f"container {cname} not found"
    return (info.get("State") or {}).get("Status", "")


def container_mounts(info: dict) -> dict[str, dict]:
    return {m.get("Destination"): m for m in (info.get("Mounts") or [])}


def labels(info: dict) -> dict:
    return (info.get("Config") or {}).get("Labels") or {}


def assert_ok(proc: subprocess.CompletedProcess, what: str) -> str:
    if proc.returncode != 0:
        raise AssertionError(
            f"{what} failed (rc={proc.returncode})\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
        )
    return proc.stdout


def sandbox_pids(slug: str, process_pattern: str) -> list[int]:
    proc = run_cli(["run", "--name", slug, "pgrep", "-f", process_pattern])
    if proc.returncode == 1:
        return []
    assert_ok(proc, f"pgrep -f {process_pattern} in Sandbox '{slug}'")
    return [int(token) for token in proc.stdout.split() if token.strip()]


def sandbox_helper_command(slug: str, module_name: str) -> str:
    pattern = re.escape(module_name)
    stdout = assert_ok(
        run_cli(["run", "--name", slug, "pgrep", "-a", "-f", pattern]),
        f"pgrep -a -f {pattern} in Sandbox '{slug}'",
    )
    lines = [line for line in stdout.splitlines() if module_name in line]
    assert lines, f"{module_name} process not found in Sandbox '{slug}': {stdout!r}"
    return lines[0]


def assert_input_helper_ready(slug: str, kind: str) -> tuple[int, str]:
    module_name = f"kde_sandbox.{kind}_helper"
    command = sandbox_helper_command(slug, module_name)
    pid = int(command.split(None, 1)[0])
    uid_proc = assert_ok(
        run_cli(["run", "--name", slug, "ps", "-o", "uid=", "-p", str(pid)]),
        f"{kind} Input Helper uid",
    )
    assert uid_proc.strip() == "1000", (
        f"{kind} Input Helper pid {pid} runs as uid {uid_proc.strip()!r}, expected 1000"
    )
    socket_path = f"/run/kde-sandbox/{kind}-input.sock"
    log_path = f"/run/kde-sandbox-logs/{kind}-helper.log"
    assert_ok(
        run_cli(["run", "--name", slug, "test", "-S", socket_path]),
        f"{kind} Input Helper socket {socket_path} in Sandbox '{slug}'",
    )
    assert_ok(
        run_cli(["run", "--name", slug, "test", "-f", log_path]),
        f"{kind} Input Helper log {log_path} in Sandbox '{slug}'",
    )
    return pid, socket_path


def snapshot_path(path: Path) -> dict[str, bytes]:
    if path.is_file():
        return {"": path.read_bytes()}
    if path.is_dir():
        return {
            str(entry.relative_to(path)): entry.read_bytes()
            for entry in sorted(path.rglob("*"))
            if entry.is_file()
        }
    raise AssertionError(f"snapshot path does not exist: {path}")


def require_running(ctx: Context, slug: str) -> dict:
    cname = f"kde-sandbox-{slug}"
    info = inspect_container(cname)
    assert info is not None, f"container {cname} does not exist"
    status = (info.get("State") or {}).get("Status")
    assert status == "running", f"container {cname} state is {status!r}, expected running"
    return info


def cached_start(
    ctx: Context,
    key: str,
    args: list[str],
    *,
    cwd: Path | None = None,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess:
    if key not in ctx.started_procs:
        if "--name" in args:
            name_val = args[args.index("--name") + 1]
            ctx.tracked(name_val)
        ctx.started_procs[key] = run_cli(["start", *args], cwd=cwd, env=env)
    return ctx.started_procs[key]


def ensure_primary_sandbox(ctx: Context) -> subprocess.CompletedProcess:
    """Explicit --repo repo-a and --out out-a: the main bring-up/launch Sandbox."""
    return cached_start(
        ctx,
        "primary",
        ["--name", ctx.primary_name, "--repo", "repo-a", "--out", "out-a"],
        cwd=ctx.temp_root,
    )


def ensure_repo_default_outbox_sandbox(ctx: Context) -> subprocess.CompletedProcess:
    """Explicit --repo repo-b with the default per-name Outbox."""
    ctx.default_outbox_slugs.append(ctx.repo_default_outbox_name)
    return cached_start(
        ctx,
        "repo-default-outbox",
        ["--name", ctx.repo_default_outbox_name, "--repo", str(ctx.repo_b)],
    )


def ensure_no_repo_sandbox(ctx: Context) -> subprocess.CompletedProcess:
    """No --repo mount and the default per-name Outbox."""
    ctx.default_outbox_slugs.append(ctx.no_repo_name)
    return cached_start(ctx, "no-repo", ["--name", ctx.no_repo_name])


def check_image_build_and_spike(ctx: Context) -> str:
    proc = ensure_primary_sandbox(ctx)
    assert_ok(proc, f"start {ctx.primary_name}")
    assert podman_image_id(OWNED_IMAGE) is not None, f"{OWNED_IMAGE} missing after first start"
    inspect = podman("image", "inspect", OWNED_IMAGE)
    assert_ok(inspect, f"image inspect {OWNED_IMAGE}")
    import json

    image_info = json.loads(inspect.stdout)[0]
    image_labels = (image_info.get("Config") or {}).get("Labels") or {}
    assert image_labels.get(MANAGED_LABEL) == MANAGED_VALUE, (
        f"{OWNED_IMAGE} is not labelled owned by the Harness: {image_labels}"
    )
    spike_after = podman_image_id(SPIKE_IMAGE)
    assert spike_after == ctx.spike_before, (
        f"spike image {SPIKE_IMAGE} changed: before={ctx.spike_before} after={spike_after}"
    )
    combined = (proc.stdout + proc.stderr).lower()
    if ctx.owned_before is None:
        assert "building image" in combined, (
            f"first start did not show visible image build progress; output={proc.stdout + proc.stderr!r}"
        )
        return "lazily built localhost/kde-sandbox:43 on first start; old spike image untouched"
    return (
        "owned image already present and labelled; old spike image untouched "
        "(lazy build path not re-exercised; remove image to exercise it)"
    )


def check_start_paths_and_explicit_outbox(ctx: Context) -> str:
    proc = ensure_primary_sandbox(ctx)
    out = assert_ok(proc, f"start {ctx.primary_name}")
    repo_abs = str(ctx.repo_a.resolve())
    out_abs = str(ctx.out_a.resolve())
    assert repo_abs in out, f"start did not print resolved Repo Mount path {repo_abs}: {out!r}"
    assert out_abs in out, f"start did not print resolved Outbox path {out_abs}: {out!r}"
    assert ctx.out_a.is_dir(), f"explicit Outbox {ctx.out_a} was not created"
    info = require_running(ctx, ctx.primary_name)
    mounts = container_mounts(info)
    assert "/work" in mounts and Path(mounts["/work"]["Source"]).resolve() == ctx.repo_a.resolve(), (
        f"Repo Mount source mismatch: {mounts.get('/work')}"
    )
    assert "/out" in mounts and Path(mounts["/out"]["Source"]).resolve() == ctx.out_a.resolve(), (
        f"Outbox mount source mismatch: {mounts.get('/out')}"
    )
    return f"start printed {repo_abs} and {out_abs}"


def check_uid_and_mount_writes(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    require_running(ctx, ctx.primary_name)
    uid_proc = run_cli(["run", "--name", ctx.primary_name, "id", "-u"])
    assert_ok(uid_proc, "run id -u")
    assert uid_proc.stdout.strip() == "1000", f"id -u returned {uid_proc.stdout!r}, expected 1000"
    write = run_cli(
        [
            "run",
            "--name",
            ctx.primary_name,
            "sh",
            "-c",
            "echo repo-write > /work/sandbox-write.txt && echo out-write > /out/sandbox-write.txt",
        ]
    )
    assert_ok(write, "run write to /work and /out")
    repo_file = ctx.repo_a / "sandbox-write.txt"
    out_file = ctx.out_a / "sandbox-write.txt"
    assert repo_file.read_text() == "repo-write\n", f"repo file content wrong: {repo_file!r}"
    assert out_file.read_text() == "out-write\n", f"outbox file content wrong: {out_file!r}"
    assert repo_file.stat().st_uid == HOST_UID, (
        f"/work write owned by uid {repo_file.stat().st_uid}, expected host uid {HOST_UID}"
    )
    assert out_file.stat().st_uid == HOST_UID, (
        f"/out write owned by uid {out_file.stat().st_uid}, expected host uid {HOST_UID}"
    )
    return f"uid 1000; host-owned writes in /work and /out"


def check_default_and_explicit_outboxes(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    b_proc = ensure_repo_default_outbox_sandbox(ctx)
    c_proc = ensure_no_repo_sandbox(ctx)
    a_out = assert_ok(ensure_primary_sandbox(ctx), f"start {ctx.primary_name}")
    b_out = assert_ok(b_proc, f"start {ctx.repo_default_outbox_name}")
    c_out = assert_ok(c_proc, f"start {ctx.no_repo_name}")
    default_b = ctx.default_outbox(ctx.repo_default_outbox_name)
    default_c = ctx.default_outbox(ctx.no_repo_name)
    assert str(default_b) in b_out, f"start did not print default Outbox {default_b}: {b_out!r}"
    assert str(default_c) in c_out, f"start did not print default Outbox {default_c}: {c_out!r}"
    assert default_b.is_dir(), f"default Outbox {default_b} not created"
    assert default_c.is_dir(), f"default Outbox {default_c} not created"
    assert str(ctx.out_a.resolve()) in a_out
    assert default_b.resolve() != default_c.resolve()
    b_mounts = container_mounts(require_running(ctx, ctx.repo_default_outbox_name))
    c_mounts = container_mounts(require_running(ctx, ctx.no_repo_name))
    assert Path(b_mounts["/out"]["Source"]).resolve() == default_b.resolve()
    assert Path(c_mounts["/out"]["Source"]).resolve() == default_c.resolve()
    assert "/work" not in c_mounts, f"Sandbox without --repo must not mount /work: {c_mounts}"
    default_a = ctx.default_outbox(ctx.primary_name)
    assert not default_a.exists(), f"explicit --out should not also create default Outbox {default_a}"
    return f"defaults under ~/.cache/kde-sandbox/<slug>/out and explicit --out honored"


def check_concurrent_isolation_and_list(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    b_proc = ensure_repo_default_outbox_sandbox(ctx)
    ensure_no_repo_sandbox(ctx)
    assert_ok(b_proc, f"start {ctx.repo_default_outbox_name}")
    info_a = require_running(ctx, ctx.primary_name)
    info_b = require_running(ctx, ctx.repo_default_outbox_name)
    info_c = require_running(ctx, ctx.no_repo_name)
    ids = {info_a["Id"], info_b["Id"], info_c["Id"]}
    assert len(ids) == 3, f"expected three distinct container IDs, got {ids}"
    assert info_a["Name"].lstrip("/") == f"kde-sandbox-{ctx.primary_name}"
    assert info_b["Name"].lstrip("/") == f"kde-sandbox-{ctx.repo_default_outbox_name}"
    assert info_c["Name"].lstrip("/") == f"kde-sandbox-{ctx.no_repo_name}"
    mounts_a = container_mounts(info_a)
    mounts_b = container_mounts(info_b)
    assert "/work" in mounts_a and "/work" in mounts_b
    assert Path(mounts_a["/work"]["Source"]).resolve() == ctx.repo_a.resolve()
    assert Path(mounts_b["/work"]["Source"]).resolve() == ctx.repo_b.resolve()
    assert Path(mounts_a["/out"]["Source"]).resolve() != Path(mounts_b["/out"]["Source"]).resolve()

    # Write markers used for preservation checks before stopping b.
    assert_ok(
        run_cli(
            [
                "run",
                "--name",
                ctx.repo_default_outbox_name,
                "sh",
                "-c",
                "echo keep-repo > /work/keep.txt && echo keep-out > /out/keep.txt",
            ]
        ),
        "write markers in b",
    )
    assert_ok(
        run_cli(
            ["run", "--name", ctx.primary_name, "sh", "-c", "echo keep-a > /work/keep-a.txt"]
        ),
        "write marker in a",
    )

    # `list` is read-only: every container and file must be untouched.
    readonly_paths = [
        ctx.repo_a,
        ctx.repo_b,
        ctx.out_a,
        ctx.default_outbox(ctx.repo_default_outbox_name),
        ctx.default_outbox(ctx.no_repo_name),
    ]
    readonly_before = {str(path): snapshot_path(path) for path in readonly_paths}
    ids_before_list = {
        slug: require_running(ctx, slug)["Id"]
        for slug in (ctx.primary_name, ctx.repo_default_outbox_name, ctx.no_repo_name)
    }
    listing = assert_ok(run_cli(["list"]), "list")
    readonly_after = {str(path): snapshot_path(path) for path in readonly_paths}
    assert readonly_after == readonly_before, "list modified container state, repo, or Outbox files"
    assert {
        slug: require_running(ctx, slug)["Id"]
        for slug in (ctx.primary_name, ctx.repo_default_outbox_name, ctx.no_repo_name)
    } == ids_before_list, "list modified container identities/state"
    for slug in (ctx.primary_name, ctx.repo_default_outbox_name, ctx.no_repo_name):
        assert slug in listing, f"list output missing Sandbox Name {slug}: {listing!r}"
    assert "running" in listing.lower(), f"list output missing state: {listing!r}"
    for path in (
        str(ctx.repo_a.resolve()),
        str(ctx.repo_b.resolve()),
        str(ctx.out_a.resolve()),
        str(ctx.default_outbox(ctx.repo_default_outbox_name).resolve()),
        str(ctx.default_outbox(ctx.no_repo_name).resolve()),
    ):
        assert path in listing, f"list output missing path {path}: {listing!r}"

    # Stop the repo-default-outbox Sandbox via KDE_SANDBOX_NAME fallback; the
    # primary and no-repo Sandboxes must remain untouched.
    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.repo_default_outbox_name
    stop_b = run_cli(["stop"], env=env)
    assert_ok(stop_b, f"stop {ctx.repo_default_outbox_name} via KDE_SANDBOX_NAME")
    assert inspect_container(f"kde-sandbox-{ctx.repo_default_outbox_name}") is None, (
        "repo-default-outbox container still exists after stop"
    )
    assert require_running(ctx, ctx.primary_name)["Id"] == info_a["Id"], (
        "primary container changed when repo-default-outbox stopped"
    )
    assert require_running(ctx, ctx.no_repo_name)["Id"] == info_c["Id"], (
        "no-repo container changed when repo-default-outbox stopped"
    )
    assert_ok(
        run_cli(["run", "--name", ctx.primary_name, "id", "-u"]),
        "run primary after stopping repo-default-outbox",
    )
    assert (ctx.repo_b / "keep.txt").read_text() == "keep-repo\n"
    assert (ctx.default_outbox(ctx.repo_default_outbox_name) / "keep.txt").read_text() == "keep-out\n"
    assert (ctx.repo_a / "keep-a.txt").read_text() == "keep-a\n"
    listing_after = assert_ok(run_cli(["list"]), "list after stop")
    assert ctx.repo_default_outbox_name not in listing_after, (
        "stopped repo-default-outbox Sandbox still listed"
    )
    return (
        "three concurrent Sandboxes isolated; list showed all and was read-only; "
        "stopping repo-default-outbox left primary and no-repo untouched"
    )


def check_run_streams_workdir_env(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    ensure_no_repo_sandbox(ctx)
    pwd_work = assert_ok(run_cli(["run", "--name", ctx.primary_name, "pwd"]), "run pwd with repo")
    assert pwd_work.strip() == "/work", f"workdir with --repo was {pwd_work.strip()!r}"
    pwd_root = assert_ok(run_cli(["run", "--name", ctx.no_repo_name, "pwd"]), "run pwd without repo")
    assert pwd_root.strip() == "/", f"workdir without --repo was {pwd_root.strip()!r}"
    env_selector = os.environ.copy()
    env_selector["KDE_SANDBOX_NAME"] = ctx.no_repo_name
    selected = run_cli(["run", "id", "-u"], env=env_selector)
    assert_ok(selected, "run via KDE_SANDBOX_NAME")
    assert selected.stdout.strip() == "1000", (
        f"run via KDE_SANDBOX_NAME returned {selected.stdout!r}"
    )
    override_env = os.environ.copy()
    override_env["KDE_SANDBOX_NAME"] = ctx.no_repo_name
    override = run_cli(["run", "--name", ctx.primary_name, "pwd"], env=override_env)
    assert_ok(override, "run --name overrides KDE_SANDBOX_NAME")
    assert override.stdout.strip() == "/work", (
        "explicit --name did not override KDE_SANDBOX_NAME: "
        f"expected primary /work, got {override.stdout!r}"
    )

    passthrough = run_cli(["run", "--name", ctx.no_repo_name, "echo", "-n", "dash-flag"])
    assert_ok(passthrough, "run command flags passthrough")
    assert passthrough.stdout == "dash-flag", (
        f"run swallowed command flags; stdout={passthrough.stdout!r}"
    )

    stream = run_cli(
        [
            "run",
            "--name",
            ctx.no_repo_name,
            "sh",
            "-c",
            "echo out-marker; echo err-marker >&2; exit 23",
        ]
    )
    assert stream.returncode == 23, f"run did not propagate exit code 23: rc={stream.returncode}"
    assert "out-marker" in stream.stdout, f"stdout not streamed: {stream.stdout!r}"
    assert "err-marker" in stream.stderr, f"stderr not streamed: {stream.stderr!r}"
    assert "err-marker" not in stream.stdout, "stderr leaked into stdout"
    assert "out-marker" not in stream.stderr, "stdout leaked into stderr"

    env = os.environ.copy()
    env.update(
        {
            "WAYLAND_DISPLAY": "host-wayland-0",
            "DISPLAY": ":99",
            "DBUS_SESSION_BUS_ADDRESS": "unix:path=/nonexistent-host-bus",
            "XDG_SESSION_TYPE": "wayland",
            "XDG_CURRENT_DESKTOP": "KDE",
            "DESKTOP_SESSION": "plasma",
            "QT_QPA_PLATFORM": "wayland",
            "KDE_FULL_SESSION": "true",
        }
    )
    env_proc = run_cli(["run", "--name", ctx.no_repo_name, "env"], env=env)
    env_out = assert_ok(env_proc, "run env")
    env_map = {}
    for line in env_out.splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            env_map[key] = value
    for key, expected in SANDBOX_ENV.items():
        assert env_map.get(key) == expected, (
            f"sandbox env {key}={env_map.get(key)!r}, expected {expected!r}"
        )
    for key in FORBIDDEN_GUI_ENV:
        assert key not in env_map, f"GUI/host variable {key} leaked into run env: {env_map.get(key)!r}"
    assert "PYTHONPATH" not in env_map, (
        f"PYTHONPATH leaked into run env: {env_map.get('PYTHONPATH')!r}"
    )
    return (
        "exit code 23 and separate streams; /work vs /; clean sandbox HOME/XDG env without GUI vars "
        "or PYTHONPATH; KDE_SANDBOX_NAME selector resolved Sandbox and explicit --name overrode it"
    )


def check_missing_name_and_invalid_slug(ctx: Context) -> str:
    env = os.environ.copy()
    env.pop("KDE_SANDBOX_NAME", None)
    cases = [
        (["stop"], "missing name for stop"),
        (["run", "echo", "hi"], "missing name for run"),
        (["start"], "missing name for start"),
        (["launch", "true"], "missing name for launch"),
        (["screenshot"], "missing name for screenshot"),
        (["windows"], "missing name for windows"),
    ]
    for args, label in cases:
        proc = run_cli(args, env=env)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly"
        assert any(word in combined for word in ("name", "--name", "kde_sandbox_name")), (
            f"{label} error not clear: {proc.stdout + proc.stderr!r}"
        )
    bad_slugs = ["Bad_Name", "UPPER", "has_underscore", "-leading"]
    for bad in bad_slugs:
        start_proc = run_cli(["start", f"--name={bad}"], env=env)
        combined = (start_proc.stdout + start_proc.stderr).lower()
        assert start_proc.returncode != 0, f"start accepted invalid slug {bad!r}"
        assert "invalid" in combined or "sandbox name" in combined or "slug" in combined, (
            f"start error for invalid slug {bad!r} not clear: {combined!r}"
        )
        stop_proc = run_cli(["stop", f"--name={bad}"], env=env)
        assert stop_proc.returncode != 0, f"stop accepted invalid slug {bad!r}"
        run_proc = run_cli(["run", f"--name={bad}", "echo", "hi"], env=env)
        assert run_proc.returncode != 0, f"run accepted invalid slug {bad!r}"
    missing_run = run_cli(["run", "--name", f"{ctx.prefix}-missing", "id", "-u"], env=env)
    assert missing_run.returncode != 0, "run on nonexistent Sandbox succeeded"
    assert "no sandbox" in (missing_run.stdout + missing_run.stderr).lower() or (
        "not" in (missing_run.stdout + missing_run.stderr).lower()
    ), f"run missing-sandbox error unclear: {missing_run.stdout + missing_run.stderr!r}"
    return "missing selectors and invalid slugs rejected with clear nonzero errors"


def check_start_idempotency_options_stale(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    info_before = require_running(ctx, ctx.primary_name)
    id_before = info_before["Id"]

    same = run_cli(
        [
            "start",
            "--name",
            ctx.primary_name,
            "--repo",
            "repo-a",
            "--out",
            "out-a",
            "--size",
            "1280x800",
        ],
        cwd=ctx.temp_root,
    )
    same_out = assert_ok(same, "idempotent start")
    assert "already" in same_out.lower(), (
        f"idempotent start did not report existing Sandbox: {same_out!r}"
    )
    after_same = require_running(ctx, ctx.primary_name)
    assert after_same["Id"] == id_before, "idempotent start replaced the running container"

    mismatch_cases = [
        (["--size", "1400x900"], "different size"),
        (["--out", "out-other"], "different Outbox"),
        (["--repo", "repo-other"], "different Repo Mount"),
    ]
    for extra, label in mismatch_cases:
        proc = run_cli(
            ["start", "--name", ctx.primary_name, "--repo", "repo-a", "--out", "out-a", *extra],
            cwd=ctx.temp_root,
        )
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"start with {label} succeeded unexpectedly"
        assert "stop" in combined, f"start differing-options error for {label} did not say stop first: {combined!r}"
    after_mismatch = require_running(ctx, ctx.primary_name)
    assert after_mismatch["Id"] == id_before, "differing-options start modified the running container"

    # Stale (manually stopped) container of the same name is replaced.
    stale_out = ctx.temp_root / "out-stale"
    stale_proc = cached_start(
        ctx,
        "stale",
        ["--name", ctx.stale_name, "--out", str(stale_out)],
    )
    assert_ok(stale_proc, f"start {ctx.stale_name}")
    stale_cname = f"kde-sandbox-{ctx.stale_name}"
    stale_first = require_running(ctx, ctx.stale_name)
    stop_manual = podman("stop", "-t", "1", stale_cname)
    assert_ok(stop_manual, f"manual podman stop {stale_cname}")
    assert container_state(stale_cname) != "running"
    stale_list = assert_ok(run_cli(["list"]), "list with stopped stale Sandbox")
    stale_lines = [line for line in stale_list.splitlines() if ctx.stale_name in line]
    assert stale_lines, f"list omitted stopped Sandbox {ctx.stale_name}: {stale_list!r}"
    stale_line_lower = stale_lines[0].lower()
    assert "exited" in stale_line_lower or "stopped" in stale_line_lower, (
        f"list did not report stopped state for stale Sandbox: {stale_lines[0]!r}"
    )
    assert str(stale_out.resolve()) in stale_lines[0], (
        f"list did not report Outbox for stale Sandbox: {stale_lines[0]!r}"
    )
    restart = run_cli(["start", "--name", ctx.stale_name, "--out", str(stale_out)])
    restart_out = assert_ok(restart, "start replacing stale container")
    assert "already" not in restart_out.lower(), "stale container was treated as running"
    stale_second = require_running(ctx, ctx.stale_name)
    assert stale_second["Id"] != stale_first["Id"], "stale container was not replaced with a new container"
    assert_ok(
        run_cli(["run", "--name", ctx.stale_name, "id", "-u"]),
        "run in restarted stale Sandbox",
    )
    assert_ok(run_cli(["stop", "--name", ctx.stale_name]), "stop stale test Sandbox")
    return "identical start idempotent; different options rejected; stale stopped container replaced"


def check_stop_idempotent_preserves(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    ensure_no_repo_sandbox(ctx)
    d_proc = cached_start(
        ctx,
        "d",
        ["--name", ctx.d_name, "--repo", str(ctx.repo_d), "--out", str(ctx.out_d)],
    )
    assert_ok(d_proc, f"start {ctx.d_name}")
    require_running(ctx, ctx.d_name)
    assert_ok(
        run_cli(
            [
                "run",
                "--name",
                ctx.d_name,
                "sh",
                "-c",
                "echo repo-keep > /work/preserved.txt && echo out-keep > /out/preserved.txt",
            ]
        ),
        "write preserved markers",
    )
    image_before = podman_image_id(OWNED_IMAGE)
    stop1 = run_cli(["stop", "--name", ctx.d_name])
    assert_ok(stop1, f"first stop {ctx.d_name}")
    assert inspect_container(f"kde-sandbox-{ctx.d_name}") is None, "container remains after stop"
    assert (ctx.repo_d / "preserved.txt").read_text() == "repo-keep\n"
    assert (ctx.out_d / "preserved.txt").read_text() == "out-keep\n"
    assert podman_image_id(OWNED_IMAGE) == image_before, "stop modified the owned image"

    stop2 = run_cli(["stop", "--name", ctx.d_name])
    assert_ok(stop2, f"second stop {ctx.d_name}")
    assert (ctx.repo_d / "preserved.txt").read_text() == "repo-keep\n"
    assert (ctx.out_d / "preserved.txt").read_text() == "out-keep\n"
    assert podman_image_id(OWNED_IMAGE) == image_before

    # No stop --all: rejected and leaves other Sandboxes alone.
    a_before = require_running(ctx, ctx.primary_name)["Id"]
    c_before = require_running(ctx, ctx.no_repo_name)["Id"]
    all_proc = run_cli(["stop", "--all"])
    assert all_proc.returncode != 0, "stop --all should not exist"
    assert require_running(ctx, ctx.primary_name)["Id"] == a_before
    assert require_running(ctx, ctx.no_repo_name)["Id"] == c_before

    # Stopping a never-started name is idempotent success.
    never = run_cli(["stop", "--name", f"{ctx.prefix}-never"])
    assert_ok(never, "stop nonexistent Sandbox")
    return "stop idempotent; preserved image/Outbox/repo; no stop --all; other Sandboxes untouched"


def check_missing_podman_and_render_node(ctx: Context) -> str:
    shim_dir = ctx.temp_root / "shim"
    shim_dir.mkdir()
    (shim_dir / "python3").symlink_to(sys.executable)
    marker = ctx.temp_root / "fallback-called.log"
    for name in ("sudo", "docker"):
        script = shim_dir / name
        script.write_text(f"#!/bin/sh\necho {name} >> {marker}\nexit 1\n")
        script.chmod(0o755)
    nopod = f"{ctx.prefix}-nopod"
    env = os.environ.copy()
    env["PATH"] = str(shim_dir)
    proc = run_cli(["start", "--name", nopod], env=env)
    combined = (proc.stdout + proc.stderr).lower()
    assert proc.returncode != 0, "start succeeded without podman on PATH"
    assert "podman" in combined, f"missing-podman error does not mention podman: {combined!r}"
    assert any(
        word in combined
        for word in ("not found", "install", "missing", "path", "required")
    ), f"missing-podman error not actionable: {combined!r}"
    assert not marker.exists(), f"Harness attempted sudo/Docker fallback: {marker.read_text()!r}"
    assert inspect_container(f"kde-sandbox-{nopod}") is None
    assert not (ctx.runtime_dir() / nopod).exists(), "state dir created despite missing podman"

    if shutil.which("unshare") is None:
        raise SkipCheck("unshare not available to safely hide /dev/dri/renderD128")
    probe = subprocess.run(
        [
            "unshare",
            "-Urm",
            "sh",
            "-c",
            "mount -t tmpfs tmpfs /dev/dri && test ! -e /dev/dri/renderD128",
        ],
        capture_output=True,
        text=True,
    )
    if probe.returncode != 0:
        raise SkipCheck(
            "cannot hide /dev/dri/renderD128 in an unprivileged mount namespace: "
            + probe.stderr.strip()
        )
    node_name = f"{ctx.prefix}-node"
    node_out = ctx.temp_root / "out-node"
    script = 'mount -t tmpfs tmpfs /dev/dri && exec "$1" start --name "$2" --out "$3"'
    proc = subprocess.run(
        [
            "unshare",
            "-Urm",
            "sh",
            "-c",
            script,
            "_",
            str(HARNESS),
            node_name,
            str(node_out),
        ],
        capture_output=True,
        text=True,
        env=os.environ.copy(),
    )
    combined = (proc.stdout + proc.stderr).lower()
    assert proc.returncode != 0, "start succeeded without /dev/dri/renderD128"
    assert "/dev/dri/renderd128" in combined, (
        f"missing-render-node error does not name /dev/dri/renderD128: {combined!r}"
    )
    assert any(
        word in combined for word in ("render", "missing", "not found", "unreadable", "unavailable", "no software")
    ), f"missing-render-node error not actionable: {combined!r}"
    assert inspect_container(f"kde-sandbox-{node_name}") is None
    assert not (ctx.runtime_dir() / node_name).exists(), "state dir created despite missing render node"

    unreadable_detail = "unreadable render node probe skipped (no safe unreadable char device candidate)"
    candidate = None
    for path in ("/dev/mem", "/dev/port", "/dev/kmsg", "/dev/console"):
        try:
            info = os.stat(path)
        except OSError:
            continue
        if not stat.S_ISCHR(info.st_mode) or os.access(path, os.R_OK | os.W_OK):
            continue
        probe_ro = subprocess.run(
            [
                "unshare",
                "-Urm",
                "sh",
                "-c",
                'mount --bind "$1" /dev/dri/renderD128 && test ! -r /dev/dri/renderD128',
                "_",
                path,
            ],
            capture_output=True,
            text=True,
        )
        if probe_ro.returncode == 0:
            candidate = path
            break
    if candidate is not None:
        node_ro = f"{ctx.prefix}-node-ro"
        node_ro_out = ctx.temp_root / "out-node-ro"
        script_ro = 'mount --bind "$1" /dev/dri/renderD128 && exec "$2" start --name "$3" --out "$4"'
        proc_ro = subprocess.run(
            [
                "unshare",
                "-Urm",
                "sh",
                "-c",
                script_ro,
                "_",
                candidate,
                str(HARNESS),
                node_ro,
                str(node_ro_out),
            ],
            capture_output=True,
            text=True,
            env=os.environ.copy(),
        )
        combined_ro = (proc_ro.stdout + proc_ro.stderr).lower()
        assert proc_ro.returncode != 0, "start succeeded with an unreadable /dev/dri/renderD128"
        assert "/dev/dri/renderd128" in combined_ro, (
            f"unreadable-render-node error does not name /dev/dri/renderD128: {combined_ro!r}"
        )
        assert any(
            word in combined_ro for word in ("not readable", "unreadable", "permission", "access")
        ), f"unreadable-render-node error not actionable: {combined_ro!r}"
        assert "no software" in combined_ro, (
            f"unreadable-render-node error does not rule out software fallback: {combined_ro!r}"
        )
        assert inspect_container(f"kde-sandbox-{node_ro}") is None
        assert not (ctx.runtime_dir() / node_ro).exists(), (
            "state dir created despite unreadable render node"
        )
        unreadable_detail = (
            f"unreadable render node ({candidate} bind-mounted) failed before container creation"
        )
    return (
        "missing podman (PATH shim), missing render node (private mount ns), and "
        f"{unreadable_detail}"
    )


def png_stats(path: Path) -> tuple[int, int, dict[str, int]]:
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{path} is not a PNG"
    pos = 8
    idat = bytearray()
    width = height = 0
    color_type = 0
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and color_type in (2, 6) and interlace == 0, (
                f"unsupported PNG format depth={depth} color={color_type} interlace={interlace}"
            )
        elif tag == b"IDAT":
            idat.extend(body)
        elif tag == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    prev = bytearray(stride)
    pixels = bytearray()
    offset = 0
    for _ in range(height):
        filt = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        if filt == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif filt == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif filt == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif filt == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        elif filt != 0:
            raise AssertionError(f"invalid PNG filter type {filt}")
        prev = line
        pixels.extend(line)
    nonblack = 0
    colors: set[tuple[int, int, int]] = set()
    for i in range(0, len(pixels), bpp):
        r, g, b = pixels[i], pixels[i + 1], pixels[i + 2]
        if r or g or b:
            nonblack += 1
            if len(colors) < 4096:
                colors.add((r, g, b))
    return width, height, {"nonblack": nonblack, "colors": len(colors), "total": width * height}


def read_png_rgb(path: Path) -> tuple[int, int, bytearray]:
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{path} is not a PNG"
    pos = 8
    idat = bytearray()
    width = height = 0
    color_type = 0
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and color_type in (2, 6) and interlace == 0
        elif tag == b"IDAT":
            idat.extend(body)
        elif tag == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    prev = bytearray(stride)
    pixels = bytearray()
    offset = 0
    for _ in range(height):
        filt = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        if filt == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 255
        elif filt == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 255
        elif filt == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 255
        elif filt == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 255
        elif filt != 0:
            raise AssertionError(f"invalid PNG filter type {filt}")
        prev = line
        if bpp == 3:
            pixels.extend(line)
        else:
            rgb = bytearray(width * 3)
            rgb[0::3] = line[0::4]
            rgb[1::3] = line[1::4]
            rgb[2::3] = line[2::4]
            pixels.extend(rgb)
    return width, height, pixels


def region_pixel_summary(
    width: int,
    height: int,
    pixels: bytearray,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
) -> dict[str, float | int]:
    x0 = max(0, x0)
    y0 = max(0, y0)
    x1 = min(width, x1)
    y1 = min(height, y1)
    total = nonblack = neutral_bright = neutral_dark = dark = bright = 0
    colors: set[tuple[int, int, int]] = set()
    for y in range(y0, y1):
        row = y * width * 3
        for x in range(x0, x1):
            i = row + x * 3
            r, g, b = pixels[i], pixels[i + 1], pixels[i + 2]
            total += 1
            lum = (r + g + b) / 3
            if r or g or b:
                nonblack += 1
            spread = max(r, g, b) - min(r, g, b)
            if lum > 195 and spread < 18:
                neutral_bright += 1
            if lum < 60 and spread < 18:
                neutral_dark += 1
            if lum < 80:
                dark += 1
            if lum > 200:
                bright += 1
            if len(colors) < 8192:
                colors.add((r, g, b))
    if not total:
        return {
            "total": 0,
            "nonblack_fraction": 0.0,
            "neutral_bright_fraction": 0.0,
            "neutral_dark_fraction": 0.0,
            "dark_fraction": 0.0,
            "bright_fraction": 0.0,
            "unique_colors": 0,
        }
    return {
        "total": total,
        "nonblack_fraction": nonblack / total,
        "neutral_bright_fraction": neutral_bright / total,
        "neutral_dark_fraction": neutral_dark / total,
        "dark_fraction": dark / total,
        "bright_fraction": bright / total,
        "unique_colors": len(colors),
    }


def sandbox_process_pids(slug: str, pattern: str) -> list[int]:
    proc = run_cli(["run", "--name", slug, "pgrep", "-f", pattern])
    if proc.returncode == 1:
        return []
    assert_ok(proc, f"pgrep -f {pattern} in Sandbox '{slug}'")
    return [int(token) for token in proc.stdout.split() if token.strip()]


def sandbox_session_gdbus(slug: str, *args: str) -> str:
    proc = run_cli(
        [
            "run",
            "--name",
            slug,
            "--",
            "env",
            "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus",
            "/usr/sbin/gdbus",
            "call",
            "--session",
            *args,
        ]
    )
    return assert_ok(proc, f"gdbus call {' '.join(args)} in Sandbox '{slug}'")


def changed_pixels(a: Path, b: Path, region: tuple[int, int, int, int] | None = None) -> int:
    wa, ha, pa = read_png_rgb(a)
    wb, hb, pb = read_png_rgb(b)
    assert (wa, ha) == (wb, hb), f"frame sizes differ: {(wa, ha)} vs {(wb, hb)}"
    if region is None:
        x0, y0, x1, y1 = 0, 0, wa, ha
    else:
        x0, y0, x1, y1 = region
        x0 = max(0, x0)
        y0 = max(0, y0)
        x1 = min(wa, x1)
        y1 = min(ha, y1)
    count = 0
    for y in range(y0, y1):
        row = y * wa * 3
        for x in range(x0, x1):
            i = row + x * 3
            if (
                abs(pa[i] - pb[i]) > 24
                or abs(pa[i + 1] - pb[i + 1]) > 24
                or abs(pa[i + 2] - pb[i + 2]) > 24
            ):
                count += 1
    return count


def check_nested_desktop_bringup(ctx: Context) -> str:
    proc = ensure_primary_sandbox(ctx)
    out = assert_ok(proc, f"start {ctx.primary_name}")
    info = require_running(ctx, ctx.primary_name)
    assert info["Id"], "primary container has no ID"
    kwin_proc = assert_ok(
        run_cli(["run", "--name", ctx.primary_name, "pgrep", "-a", "-f", "kwin_wayland"]),
        "pgrep kwin_wayland in Sandbox",
    )
    assert "--socket wayland-kwin" in kwin_proc, (
        f"nested KWin not started with inner socket: {kwin_proc!r}"
    )
    assert "--width 1280" in kwin_proc and "--height 800" in kwin_proc, (
        f"nested KWin not started at default 1280x800: {kwin_proc!r}"
    )
    sway_proc = assert_ok(
        run_cli(["run", "--name", ctx.primary_name, "pgrep", "-a", "-f", "sway --unsupported-gpu"]),
        "pgrep sway in Sandbox",
    )
    assert "sway" in sway_proc, f"outer headless sway not running: {sway_proc!r}"
    dbus_proc = assert_ok(
        run_cli(["run", "--name", ctx.primary_name, "pgrep", "-a", "-f", "dbus-daemon --session"]),
        "pgrep dbus-daemon in Sandbox",
    )
    assert "unix:path=/run/user/1000/bus" in dbus_proc, (
        f"session D-Bus daemon not using Sandbox runtime socket: {dbus_proc!r}"
    )
    for socket_path, label in (
        ("/run/user/1000/bus", "session D-Bus socket"),
        ("/run/user/1000/wayland-kwin", "inner KWin Wayland socket"),
    ):
        assert_ok(
            run_cli(["run", "--name", ctx.primary_name, "test", "-S", socket_path]),
            f"{label} {socket_path} in Sandbox",
        )
    outer_socket = assert_ok(
        run_cli(
            [
                "run",
                "--name",
                ctx.primary_name,
                "sh",
                "-c",
                'for p in /run/user/1000/wayland-*; do '
                'case "$p" in /run/user/1000/wayland-kwin) continue;; esac; '
                '[ -S "$p" ] && { printf "%s\\n" "$p"; exit 0; }; done; exit 1',
            ]
        ),
        "outer sway Wayland socket in Sandbox runtime dir",
    ).strip()
    assert_ok(
        run_cli(
            [
                "run",
                "--name",
                ctx.primary_name,
                "sh",
                "-c",
                "ls /run/user/1000/sway-ipc.*.sock >/dev/null",
            ]
        ),
        "outer sway IPC socket in Sandbox runtime dir",
    )
    windows = json.loads(
        assert_ok(run_cli(["windows", "--name", ctx.primary_name]), "windows after nested bringup")
    )
    assert isinstance(windows, list), f"windows did not return a JSON list: {windows!r}"
    assert "Nested Desktop" in out, f"start did not report Nested Desktop readiness: {out!r}"
    return (
        f"Nested Desktop ready at 1280x800 via public run/windows: inner wayland-kwin, "
        f"outer sway {outer_socket}, session D-Bus, kwin/sway processes"
    )


def check_plasma_shell_panel_and_tray(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    require_running(ctx, ctx.primary_name)
    shell_pids: dict[str, int] = {}
    for label, pattern in (
        ("plasmashell", r"^plasmashell$"),
        ("kded6", r"^kded6$"),
        ("kactivitymanagerd", r"^/usr/libexec/kactivitymanagerd$"),
    ):
        pids = sandbox_process_pids(ctx.primary_name, pattern)
        assert pids, f"{label} process not running in Sandbox '{ctx.primary_name}'"
        pid = pids[0]
        uid_proc = run_cli(
            ["run", "--name", ctx.primary_name, "ps", "-o", "uid=", "-p", str(pid)]
        )
        uid = assert_ok(uid_proc, f"ps uid for {label} pid {pid}").strip()
        assert uid == "1000", f"{label} pid {pid} runs as uid {uid!r}, expected 1000"
        shell_pids[label] = pid

    watcher = sandbox_session_gdbus(
        ctx.primary_name,
        "--dest",
        "org.freedesktop.DBus",
        "--object-path",
        "/org/freedesktop/DBus",
        "--method",
        "org.freedesktop.DBus.NameHasOwner",
        "org.kde.StatusNotifierWatcher",
    )
    assert "true" in watcher.lower(), (
        f"org.kde.StatusNotifierWatcher is not owned on the Sandbox session bus: {watcher!r}"
    )
    bus_names = sandbox_session_gdbus(
        ctx.primary_name,
        "--dest",
        "org.freedesktop.DBus",
        "--object-path",
        "/org/freedesktop/DBus",
        "--method",
        "org.freedesktop.DBus.ListNames",
    )
    assert "org.kde.StatusNotifierHost-" in bus_names, (
        f"plasmashell tray host is not registered with the session bus: {bus_names!r}"
    )

    windows = json.loads(
        assert_ok(run_cli(["windows", "--name", ctx.primary_name]), "windows for Plasma shell check")
    )
    for window in windows:
        label = f"{window.get('title', '')} {window.get('app_id', '')}".lower()
        assert "welcome" not in label, f"Welcome Center window is still present: {window}"
    welcome_proc = run_cli(
        ["run", "--name", ctx.primary_name, "pgrep", "-a", "-f", "plasma-welcome"]
    )
    assert welcome_proc.returncode == 1 and not welcome_proc.stdout.strip(), (
        f"plasma-welcome process is still running: {welcome_proc.stdout!r}"
    )

    plasma_windows = [
        w for w in windows if "plasmashell" in str(w.get("app_id", "")).lower()
    ]
    assert plasma_windows, f"windows missing plasmashell desktop/panel surfaces: {windows}"
    desktop = [
        w
        for w in plasma_windows
        if w["rect"]["x"] == 0
        and w["rect"]["y"] == 0
        and w["rect"]["width"] >= 1200
        and w["rect"]["height"] >= 700
    ]
    assert desktop, f"windows missing Plasma desktop surface: {plasma_windows}"
    panel = [
        w
        for w in plasma_windows
        if w["rect"]["y"] > 0
        and w["rect"]["width"] >= 1024
        and w["rect"]["height"] >= 20
        and 780 <= w["rect"]["y"] + w["rect"]["height"] <= 800
    ]
    assert panel, f"windows missing bottom Plasma panel surface: {plasma_windows}"

    target = (ctx.temp_root / "plasma-shell-clean.png").resolve()
    assert_ok(
        run_cli(["screenshot", "--name", ctx.primary_name, str(target)]),
        "clean Plasma shell screenshot",
    )
    width, height, pixels = read_png_rgb(target)
    assert (width, height) == (1280, 800), (
        f"Plasma shell screenshot {width}x{height}, expected 1280x800"
    )
    full = region_pixel_summary(width, height, pixels, 0, 0, width, height)
    top = region_pixel_summary(width, height, pixels, 0, 0, width, 100)
    panel_strip = region_pixel_summary(width, height, pixels, 0, height - 40, width, height)
    assert full["nonblack_fraction"] > 0.5 and full["unique_colors"] >= 50, (
        f"Plasma desktop screenshot not rendered: {full}"
    )
    assert top["nonblack_fraction"] > 0.3 and top["unique_colors"] >= 10, (
        f"wallpaper/desktop background not rendered: {top}"
    )
    panel_background = max(
        panel_strip["neutral_bright_fraction"], panel_strip["neutral_dark_fraction"]
    )
    assert panel_strip["nonblack_fraction"] > 0.95, (
        f"bottom panel strip not painted: {panel_strip}"
    )
    assert panel_background > 0.5, (
        f"bottom panel background not rendered: {panel_strip}"
    )
    assert panel_strip["unique_colors"] >= 20, (
        f"bottom panel strip has no rendered icons/tray/clock: {panel_strip}"
    )
    ctx.record_metric("plasma_panel_strip_neutral_fraction", round(panel_background, 3))
    ctx.record_metric("plasma_panel_strip_unique_colors", panel_strip["unique_colors"])
    ctx.record_metric("plasma_top_strip_unique_colors", top["unique_colors"])
    return (
        f"plasmashell={shell_pids['plasmashell']} kded6={shell_pids['kded6']} "
        f"kactivitymanagerd={shell_pids['kactivitymanagerd']} uid=1000; "
        "StatusNotifierWatcher + StatusNotifierHost present; no Welcome Center; "
        f"desktop+panel surfaces in windows; panel strip neutral={panel_background:.2f} "
        f"colors={panel_strip['unique_colors']}, wallpaper top colors={top['unique_colors']}"
    )


def check_launch_screenshot_windows(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    sample = ctx.out_a / "sample.txt"
    sample.write_text("sample text\n")
    started = time.monotonic()
    launch = run_cli(["launch", "--name", ctx.primary_name, "kwrite", "/out/sample.txt"])
    elapsed = time.monotonic() - started
    launch_out = assert_ok(launch, "launch kwrite")
    assert elapsed < 15.0, f"launch waited too long: {elapsed:.1f}s"
    launch_data = json.loads(launch_out.strip())
    pid = launch_data["pid"]
    assert isinstance(pid, int) and pid > 0, f"launch pid invalid: {launch_data}"
    log_path = Path(launch_data["log_path"])
    assert log_path.is_absolute(), f"launch log_path not absolute: {log_path}"
    assert log_path.is_file(), f"launch log file missing: {log_path}"
    assert str(ctx.default_logs(ctx.primary_name)) in str(log_path), (
        f"launch log should live under the Sandbox log directory: {log_path}"
    )
    window = launch_data["window"]
    assert window["pid"] == pid, f"launch window pid mismatch: {launch_data}"
    assert "sample.txt" in window["title"] or "KWrite" in window["title"], window
    assert "kwrite" in window["app_id"].lower(), window

    shot1 = run_cli(["screenshot", "--name", ctx.primary_name])
    shot1_out = assert_ok(shot1, "screenshot default")
    expected1 = (ctx.out_a / "screenshot-1.png").resolve()
    assert shot1_out.strip() == str(expected1), (
        f"default screenshot stdout should be absolute host path {expected1}: {shot1_out!r}"
    )
    assert expected1.is_file(), f"default screenshot not written: {expected1}"
    w1, h1, stats1 = png_stats(expected1)
    assert (w1, h1) == (1280, 800), f"screenshot size {w1}x{h1}, expected 1280x800"
    assert stats1["nonblack"] > 1000, f"screenshot appears blank: {stats1}"
    assert stats1["colors"] >= 10, f"screenshot has too few colors: {stats1}"

    explicit = (ctx.temp_root / "explicit-shot.png").resolve()
    shot_explicit = run_cli(["screenshot", "--name", ctx.primary_name, str(explicit)])
    explicit_out = assert_ok(shot_explicit, "screenshot explicit path")
    assert explicit_out.strip() == str(explicit), (
        f"explicit screenshot stdout should be {explicit}: {explicit_out!r}"
    )
    assert explicit.is_file(), f"explicit screenshot not written: {explicit}"
    we, he, stats_e = png_stats(explicit)
    assert (we, he) == (1280, 800), f"explicit screenshot size {we}x{he}"
    assert stats_e["nonblack"] > 1000, f"explicit screenshot blank: {stats_e}"
    selector_env = os.environ.copy()
    selector_env["KDE_SANDBOX_NAME"] = ctx.primary_name
    relative_name = "relative-shot.png"
    relative = (ctx.temp_root / relative_name).resolve()
    shot_relative = run_cli(
        ["screenshot", relative_name], cwd=ctx.temp_root, env=selector_env
    )
    relative_out = assert_ok(shot_relative, "screenshot relative host path via KDE_SANDBOX_NAME")
    assert relative_out.strip() == str(relative), (
        f"relative screenshot stdout should resolve against host cwd {relative}: {relative_out!r}"
    )
    assert relative.is_file(), f"relative screenshot not written: {relative}"
    wr, hr, stats_r = png_stats(relative)
    assert (wr, hr) == (1280, 800), f"relative screenshot size {wr}x{hr}"
    assert stats_r["nonblack"] > 1000, f"relative screenshot blank: {stats_r}"
    assert not (ctx.out_a / "screenshot-2.png").exists(), (
        "explicit/relative screenshot must not consume the next Outbox number"
    )

    shot2 = run_cli(["screenshot", "--name", ctx.primary_name])
    shot2_out = assert_ok(shot2, "second default screenshot")
    expected2 = (ctx.out_a / "screenshot-2.png").resolve()
    assert shot2_out.strip() == str(expected2), (
        f"second default screenshot should be next unused {expected2}: {shot2_out!r}"
    )
    w2, h2, stats2 = png_stats(expected2)
    assert (w2, h2) == (1280, 800), f"second screenshot size {w2}x{h2}"
    assert 0.33 <= stats2["nonblack"] / max(stats1["nonblack"], 1) <= 3.0, (
        f"repeated screenshot stats not comparable: {stats1} vs {stats2}"
    )

    windows_proc = run_cli(["windows", "--name", ctx.primary_name])
    windows_out = assert_ok(windows_proc, "windows")
    windows = json.loads(windows_out)
    assert isinstance(windows, list) and windows, f"windows should be a non-empty JSON list: {windows_out!r}"
    by_pid = {w["pid"]: w for w in windows}
    assert pid in by_pid, f"windows missing launched kwrite pid {pid}: {windows}"
    w = by_pid[pid]
    for key in ("title", "app_id", "rect", "pid"):
        assert key in w, f"window missing {key}: {w}"
    rect = w["rect"]
    assert all(isinstance(rect.get(k), int) for k in ("x", "y", "width", "height")), rect
    assert rect["width"] > 0 and rect["height"] > 0, rect
    assert 0 <= rect["x"] < 1280 and 0 <= rect["y"] < 800, rect
    assert rect["x"] + rect["width"] <= 1280 and rect["y"] + rect["height"] <= 800, rect
    assert "sample.txt" in w["title"] or "KWrite" in w["title"], w
    assert "kwrite" in w["app_id"].lower(), w

    # Repeated cycle with a second app returns equivalent dimensions/stats.
    dolphin = run_cli(["launch", "dolphin", "/out"], env=selector_env)
    dolphin_out = assert_ok(dolphin, "launch dolphin via KDE_SANDBOX_NAME")
    dolphin_data = json.loads(dolphin_out.strip())
    dolphin_pid = dolphin_data["pid"]
    shot3 = run_cli(["screenshot", "--name", ctx.primary_name])
    shot3_out = assert_ok(shot3, "third default screenshot")
    expected3 = (ctx.out_a / "screenshot-3.png").resolve()
    assert shot3_out.strip() == str(expected3), shot3_out
    w3, h3, stats3 = png_stats(expected3)
    assert (w3, h3) == (1280, 800), f"third screenshot size {w3}x{h3}"
    assert stats3["nonblack"] > 1000, f"third screenshot blank: {stats3}"
    assert 0.1 <= stats3["nonblack"] / max(stats1["nonblack"], 1) <= 10.0, (
        f"second-app screenshot stats not comparable: {stats1} vs {stats3}"
    )
    windows2 = json.loads(
        assert_ok(run_cli(["windows"], env=selector_env), "windows via KDE_SANDBOX_NAME")
    )
    pids2 = {w["pid"] for w in windows2}
    assert pid in pids2 and dolphin_pid in pids2, (
        f"windows should include both launched apps {pid}, {dolphin_pid}: {windows2}"
    )

    # Early-exit launch fails boundedly with a usable log path.
    started = time.monotonic()
    early = run_cli(["launch", "--name", ctx.primary_name, "sh", "-c", "echo boom >&2; exit 7"])
    early_elapsed = time.monotonic() - started
    assert early.returncode != 0, "launch of immediately-exiting process succeeded"
    assert early_elapsed < 8.0, f"early-exit launch did not fail promptly: {early_elapsed:.1f}s"
    combined_early = early.stdout + early.stderr
    match = re.search(r"(/[^\s;]+\.log)", combined_early)
    assert match, f"early-exit launch error did not include log path: {combined_early!r}"
    early_log = Path(match.group(1))
    assert early_log.is_file(), f"early-exit launch log missing: {early_log}"
    assert "boom" in early_log.read_text(), (
        f"early-exit launch log missing process output: {early_log.read_text()!r}"
    )
    assert "7" in combined_early or "exit" in combined_early.lower(), (
        f"early-exit error lacks exit detail: {combined_early!r}"
    )

    # A process that stays alive without showing a window fails at the bounded timeout.
    started = time.monotonic()
    stalled = run_cli(["launch", "--name", ctx.primary_name, "sleep", "30"])
    stalled_elapsed = time.monotonic() - started
    assert stalled.returncode != 0, "launch of a windowless process succeeded"
    assert 8.0 <= stalled_elapsed <= 17.0, (
        f"windowless launch timeout not bounded around 10s: {stalled_elapsed:.1f}s"
    )
    combined_stalled = stalled.stdout + stalled.stderr
    assert "timed out" in combined_stalled.lower() and "window" in combined_stalled.lower(), (
        f"windowless launch error lacks timeout detail: {combined_stalled!r}"
    )
    stalled_match = re.search(r"(/[^\s;]+\.log)", combined_stalled)
    assert stalled_match, f"windowless launch error did not include log path: {combined_stalled!r}"
    stalled_log = Path(stalled_match.group(1))
    assert stalled_log.is_file(), f"windowless launch log missing: {stalled_log}"

    ctx.record_metric("sample_txt_sha256", hashlib.sha256(sample.read_bytes()).hexdigest())
    ctx.record_metric("screenshot_1280x800_nonblack", stats1["nonblack"])
    ctx.record_metric("screenshot_1280x800_colors", stats1["colors"])
    ctx.record_metric("screenshot_1280x800_repeat_nonblack", stats2["nonblack"])
    ctx.record_metric("screenshot_1280x800_second_app_nonblack", stats3["nonblack"])
    ctx.record_metric("screenshot_1280x800_explicit_nonblack", stats_e["nonblack"])
    ctx.record_metric("screenshot_1280x800_relative_nonblack", stats_r["nonblack"])
    return (
        f"launch kwrite+dolphin (KDE_SANDBOX_NAME), default screenshot-1/2/3 1280x800 "
        f"nonblack={stats1['nonblack']}/{stats2['nonblack']}/{stats3['nonblack']}, explicit+relative "
        f"paths, windows real fields, early-exit log={early_log.name}, "
        f"windowless timeout={stalled_elapsed:.1f}s"
    )


def ensure_pointer_sandbox(ctx: Context) -> None:
    proc = cached_start(
        ctx,
        "ptr",
        ["--name", ctx.ptr_name, "--out", str(ctx.out_ptr)],
    )
    assert_ok(proc, f"start {ctx.ptr_name}")


def ensure_pointer_kwrite(ctx: Context) -> dict:
    cached = getattr(ctx, "pointer_kwrite", None)
    if cached is not None:
        return cached
    ensure_pointer_sandbox(ctx)
    text_file = ctx.out_ptr / "pointer.txt"
    if not text_file.exists():
        long_first = (
            "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu " * 3
            + "omega"
        )
        lines = [long_first]
        lines += [
            f"line {n:03d} lorem ipsum dolor sit amet consectetur adipiscing elit"
            for n in range(1, 220)
        ]
        text_file.write_text("\n".join(lines) + "\n")
        ctx.record_metric(
            "pointer_txt_sha256", hashlib.sha256(text_file.read_bytes()).hexdigest()
        )
    launch = run_cli(["launch", "--name", ctx.ptr_name, "kwrite", "/out/pointer.txt"])
    data = json.loads(assert_ok(launch, "launch kwrite in pointer Sandbox").strip())
    time.sleep(0.8)
    ctx.pointer_kwrite = data
    return data


def pointer_frame(ctx: Context, tag: str) -> Path:
    target = (ctx.temp_root / f"pointer-{tag}.png").resolve()
    proc = run_cli(["screenshot", "--name", ctx.ptr_name, str(target)])
    assert_ok(proc, f"screenshot {tag} in pointer Sandbox")
    return target


def find_text_pixels(frame: Path, rect: dict) -> tuple[int, int, int, int, int]:
    width, height, pixels = read_png_rgb(frame)
    assert (width, height) == (1280, 800), (width, height)
    x0 = max(0, rect["x"] + 4)
    x1 = min(width, rect["x"] + rect["width"] - 4)
    y0 = max(0, rect["y"] + 112)
    y1 = min(height, rect["y"] + 175)
    dark: list[tuple[int, int]] = []
    for y in range(y0, y1):
        row = y * width * 3
        for x in range(x0, x1):
            i = row + x * 3
            if pixels[i] + pixels[i + 1] + pixels[i + 2] < 260:
                dark.append((x, y))
    assert len(dark) >= 20, (
        f"could not locate KWrite text glyphs in window region ({x0},{y0})-({x1},{y1}); "
        f"found {len(dark)} dark pixels"
    )
    xs = [p[0] for p in dark]
    ys = [p[1] for p in dark]
    # Restrict to the first contiguous line of text so drag/word selection
    # stays on one line regardless of document line spacing.
    row_ys = sorted(set(ys))
    first_line_ys = [row_ys[0]]
    for y in row_ys[1:]:
        if y - first_line_ys[-1] > 6:
            break
        first_line_ys.append(y)
    line_dark = [(x, y) for x, y in dark if y in set(first_line_ys)]
    xs = [p[0] for p in line_dark]
    ys = [p[1] for p in line_dark]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    mid_y = (min_y + max_y) // 2
    # A dark pixel on the first glyph is a reliable pointer target inside a word.
    first_x, first_y = line_dark[0]
    return min_x, max_x, mid_y, first_x, first_y


def check_pointer_helper_and_click(ctx: Context) -> str:
    ensure_pointer_sandbox(ctx)
    require_running(ctx, ctx.ptr_name)
    pid, socket_path = assert_input_helper_ready(ctx.ptr_name, "pointer")

    data = ensure_pointer_kwrite(ctx)
    rect = data["window"]["rect"]
    blank = (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] - 60)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1])]),
        "focus KWrite before menu click",
    )
    time.sleep(0.35)
    base = pointer_frame(ctx, "base")
    file_menu = (rect["x"] + 16, rect["y"] + 62)
    clicked = run_cli(
        ["click", "--name", ctx.ptr_name, str(file_menu[0]), str(file_menu[1])]
    )
    assert_ok(clicked, "default left click File menu")
    time.sleep(0.35)
    menu_frame = pointer_frame(ctx, "menu")
    menu_region = (rect["x"], rect["y"], rect["x"] + rect["width"], rect["y"] + rect["height"] + 300)
    menu_diff = changed_pixels(base, menu_frame, menu_region)
    assert menu_diff > 500, f"clicking File menu did not visibly change KWrite: {menu_diff} px"

    # Dismiss the menu and focus the document by left-clicking a blank text area point.
    blank = (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] - 60)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1]), "left"]),
        "explicit left click",
    )
    time.sleep(0.35)
    pre_right = pointer_frame(ctx, "pre-right")

    min_x, max_x, mid_y, first_x, first_y = find_text_pixels(pre_right, rect)
    right_pt = (min_x + 4, mid_y)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(right_pt[0]), str(right_pt[1]), "right"]),
        "right click in text area",
    )
    time.sleep(0.35)
    right_frame = pointer_frame(ctx, "right")
    right_diff = changed_pixels(pre_right, right_frame, menu_region)
    assert right_diff > 500, f"right click did not open KWrite context menu: {right_diff} px"

    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1])]),
        "dismiss context menu",
    )
    time.sleep(0.25)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(first_x), str(first_y), "middle"]),
        "middle click in text area",
    )
    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.ptr_name
    assert_ok(
        run_cli(["click", str(blank[0]), str(blank[1])], env=env),
        "click via KDE_SANDBOX_NAME fallback",
    )
    return (
        f"helper pid={pid} uid=1000 socket={socket_path}; default-left File menu diff={menu_diff}px; "
        f"right context menu diff={right_diff}px; middle click and KDE_SANDBOX_NAME acknowledged"
    )


def check_pointer_doubleclick(ctx: Context) -> str:
    data = ensure_pointer_kwrite(ctx)
    rect = data["window"]["rect"]
    blank = (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] - 60)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1])]),
        "focus blank text click",
    )
    time.sleep(0.3)
    frame0 = pointer_frame(ctx, "dc-base")
    min_x, max_x, mid_y, first_x, first_y = find_text_pixels(frame0, rect)
    word_pt = (first_x, first_y)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(word_pt[0]), str(word_pt[1])]),
        "single click on word",
    )
    time.sleep(0.3)
    single = pointer_frame(ctx, "dc-single")
    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.ptr_name
    assert_ok(
        run_cli([
            "doubleclick", str(word_pt[0]), str(word_pt[1])
        ], env=env),
        "doubleclick on word via KDE_SANDBOX_NAME",
    )
    time.sleep(0.3)
    double = pointer_frame(ctx, "dc-double")
    doc_region = (rect["x"], rect["y"] + 100, rect["x"] + rect["width"], rect["y"] + rect["height"])
    diff = changed_pixels(single, double, doc_region)
    assert diff > 100, (
        f"doubleclick did not visibly select the word (single click vs doubleclick diff={diff}px)"
    )
    # Clear selection and verify the double-click highlight disappears.
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1])]),
        "clear selection",
    )
    time.sleep(0.3)
    cleared = pointer_frame(ctx, "dc-cleared")
    cleared_diff = changed_pixels(double, cleared, doc_region)
    assert cleared_diff > 100, f"selection highlight did not clear after click: {cleared_diff}px"
    return f"doubleclick word selection diff={diff}px (single-click baseline), cleared={cleared_diff}px"


def check_pointer_drag(ctx: Context) -> str:
    data = ensure_pointer_kwrite(ctx)
    rect = data["window"]["rect"]
    blank = (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] - 60)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(blank[0]), str(blank[1])]),
        "focus blank text click before drag",
    )
    time.sleep(0.3)
    before = pointer_frame(ctx, "drag-before")
    min_x, max_x, mid_y, first_x, first_y = find_text_pixels(before, rect)
    start = (min_x, mid_y)
    end = (max_x + 4, mid_y)
    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.ptr_name
    assert_ok(
        run_cli([
            "drag",
            str(start[0]), str(start[1]), str(end[0]), str(end[1]), "left",
        ], env=env),
        "drag select text line via KDE_SANDBOX_NAME",
    )
    time.sleep(0.3)
    after = pointer_frame(ctx, "drag-after")
    doc_region = (rect["x"], rect["y"] + 100, rect["x"] + rect["width"], rect["y"] + rect["height"])
    diff = changed_pixels(before, after, doc_region)
    assert diff > 300, f"drag did not visibly select text range: {diff}px"
    return f"drag across first text line selected {diff}px"


def check_pointer_scroll(ctx: Context) -> str:
    data = ensure_pointer_kwrite(ctx)
    rect = data["window"]["rect"]
    text_pt = (rect["x"] + rect["width"] // 2, rect["y"] + 260)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(text_pt[0]), str(text_pt[1])]),
        "focus text before scroll",
    )
    time.sleep(0.3)
    before = pointer_frame(ctx, "scroll-before")
    assert_ok(
        run_cli(["scroll", "--name", ctx.ptr_name,
            str(text_pt[0]), str(text_pt[1]), "down", "4"],
        ),
        "scroll down 4 notches",
    )
    time.sleep(0.35)
    down = pointer_frame(ctx, "scroll-down")
    doc_region = (rect["x"], rect["y"] + 110, rect["x"] + rect["width"], rect["y"] + rect["height"])
    down_diff = changed_pixels(before, down, doc_region)
    assert down_diff > 500, f"scroll down did not move long file content: {down_diff}px"

    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.ptr_name
    assert_ok(
        run_cli(["scroll", str(text_pt[0]), str(text_pt[1]), "up"], env=env),
        "scroll up default 1 notch via KDE_SANDBOX_NAME",
    )
    time.sleep(0.35)
    up = pointer_frame(ctx, "scroll-up")
    up_diff = changed_pixels(down, up, doc_region)
    assert up_diff > 200, f"scroll up did not change the frame: {up_diff}px"

    # Disable KWrite Dynamic Word Wrap from the View menu so long lines overflow
    # horizontally and left/right wheel scrolling has an observable effect.
    assert_ok(
        run_cli(["key", "--name", ctx.ptr_name, "alt+v"]), "open KWrite View menu"
    )
    for _ in range(5):
        assert_ok(
            run_cli(["key", "--name", ctx.ptr_name, "Down"]), "navigate to Word Wrap"
        )
    assert_ok(
        run_cli(["key", "--name", ctx.ptr_name, "Right"]), "open Word Wrap submenu"
    )
    assert_ok(
        run_cli(["key", "--name", ctx.ptr_name, "Return"]),
        "disable Dynamic Word Wrap",
    )
    time.sleep(0.4)
    assert_ok(
        run_cli(["click", "--name", ctx.ptr_name, str(text_pt[0]), str(text_pt[1])]),
        "focus text before horizontal scroll",
    )
    assert_ok(
        run_cli(["key", "--name", ctx.ptr_name, "ctrl+Home"]),
        "jump to start of document before horizontal scroll",
    )
    time.sleep(0.3)
    h_before = pointer_frame(ctx, "scroll-h-before")
    assert_ok(
        run_cli([
            "scroll", "--name", ctx.ptr_name,
            str(text_pt[0]), str(text_pt[1]), "right", "5",
        ]),
        "scroll right 5 notches",
    )
    time.sleep(0.35)
    h_right = pointer_frame(ctx, "scroll-h-right")
    right_diff = changed_pixels(h_before, h_right, doc_region)
    assert right_diff > 300, f"scroll right did not move unwrapped long line: {right_diff}px"
    assert_ok(
        run_cli([
            "scroll", "--name", ctx.ptr_name,
            str(text_pt[0]), str(text_pt[1]), "left", "5",
        ]),
        "scroll left 5 notches",
    )
    time.sleep(0.35)
    h_left = pointer_frame(ctx, "scroll-h-left")
    left_diff = changed_pixels(h_right, h_left, doc_region)
    assert left_diff > 300, f"scroll left did not move unwrapped long line back: {left_diff}px"
    restore_diff = changed_pixels(h_before, h_left, doc_region)
    assert restore_diff < 1000, (
        f"scroll left did not restore the horizontal offset: {restore_diff}px"
    )
    return (
        f"scroll down 4 diff={down_diff}px; scroll up diff={up_diff}px; "
        f"right 5 diff={right_diff}px; left 5 diff={left_diff}px (restore={restore_diff}px)"
    )


def check_pointer_errors(ctx: Context) -> str:
    ensure_primary_sandbox(ctx)
    env = os.environ.copy()
    env.pop("KDE_SANDBOX_NAME", None)
    missing_name_cases = [
        (["click", "100", "100"], "click missing name"),
        (["doubleclick", "100", "100"], "doubleclick missing name"),
        (["drag", "100", "100", "200", "200"], "drag missing name"),
        (["scroll", "100", "100", "down"], "scroll missing name"),
    ]
    for args, label in missing_name_cases:
        proc = run_cli(args, env=env)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly"
        assert any(word in combined for word in ("name", "--name", "kde_sandbox_name")), (
            f"{label} error not clear: {proc.stdout + proc.stderr!r}"
        )

    for slug in (f"{ctx.prefix}-missing", ctx.d_name):
        for args, label in (
            (["click", "--name", slug, "100", "100"], f"click {slug}"),
            (["doubleclick", "--name", slug, "100", "100"], f"doubleclick {slug}"),
            (["drag", "--name", slug, "100", "100", "200", "200"], f"drag {slug}"),
            (["scroll", "--name", slug, "100", "100", "down"], f"scroll {slug}"),
        ):
            proc = run_cli(args, env=env)
            combined = (proc.stdout + proc.stderr).lower()
            assert proc.returncode != 0, f"{label} succeeded for missing/stopped Sandbox"
            assert "sandbox" in combined and (
                "no sandbox" in combined or "not running" in combined or "not found" in combined
            ), f"{label} error not clear: {proc.stdout + proc.stderr!r}"

    bad = [
        (["click", "--name", ctx.primary_name, "-1", "10"], "negative x"),
        (["click", "--name", ctx.primary_name, "1280", "10"], "x at width"),
        (["click", "--name", ctx.primary_name, "10", "800"], "y at height"),
        (["doubleclick", "--name", ctx.primary_name, "10", "abc"], "non-integer y"),
        (["drag", "--name", ctx.primary_name, "10", "10", "5000", "10"], "drag out of bounds"),
        (["click", "--name", ctx.primary_name, "10", "10", "sideways"], "invalid button"),
        (["scroll", "--name", ctx.primary_name, "10", "10", "diagonal"], "invalid direction"),
        (["scroll", "--name", ctx.primary_name, "10", "10", "down", "0"], "zero steps"),
        (["scroll", "--name", ctx.primary_name, "10", "10", "down", "-2"], "negative steps"),
        (["scroll", "--name", ctx.primary_name, "10", "10", "down", "abc"], "non-integer steps"),
        (["click", "--name", "Bad_Name", "10", "10"], "invalid Sandbox Name"),
    ]
    for args, label in bad:
        proc = run_cli(args, env=env)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly: {args}"
        assert any(
            word in combined
            for word in (
                "coordinate", "outside", "invalid", "button", "direction", "step", "positive", "slug", "sandbox name"
            )
        ), f"{label} error not clear: {proc.stdout + proc.stderr!r}"
    return "missing names, missing/stopped Sandboxes, invalid coords/buttons/directions/steps rejected"


def check_pointer_dead_helper(ctx: Context) -> str:
    ensure_pointer_sandbox(ctx)
    require_running(ctx, ctx.ptr_name)
    assert sandbox_pids(ctx.ptr_name, POINTER_HELPER_PATTERN), (
        "pointer helper not running before dead-helper test"
    )
    assert_ok(
        run_cli(["run", "--name", ctx.ptr_name, "pkill", "-9", "-f", POINTER_HELPER_PATTERN]),
        "kill pointer helper via public run",
    )
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if not sandbox_pids(ctx.ptr_name, POINTER_HELPER_PATTERN):
            break
        time.sleep(0.2)
    else:
        raise AssertionError("pointer helper process still present after kill")
    failed = run_cli(["click", "--name", ctx.ptr_name, "400", "400"])
    assert failed.returncode != 0, "pointer command succeeded with dead helper"
    combined = (failed.stdout + failed.stderr).lower()
    assert "helper" in combined, f"dead-helper error does not mention Input Helper: {combined!r}"
    assert "stop" in combined and "start" in combined, (
        f"dead-helper error does not tell the agent to stop and start the Sandbox: {combined!r}"
    )
    assert "respawn" in combined or "not running" in combined or "dead" in combined, (
        f"dead-helper error does not explain the helper is gone: {combined!r}"
    )
    time.sleep(0.5)
    assert not sandbox_pids(ctx.ptr_name, POINTER_HELPER_PATTERN), (
        "pointer helper was silently respawned after death"
    )
    second = run_cli(["click", "--name", ctx.ptr_name, "400", "400"])
    assert second.returncode != 0, "second pointer command succeeded with dead helper"
    require_running(ctx, ctx.ptr_name)
    assert_ok(run_cli(["stop", "--name", ctx.ptr_name]), f"stop {ctx.ptr_name}")
    assert inspect_container(f"kde-sandbox-{ctx.ptr_name}") is None, (
        "pointer Sandbox container remains after stop"
    )
    return "dead pointer helper yields clear stop/start error without respawn; stop removes container"


def ensure_keyboard_sandbox(ctx: Context) -> None:
    proc = cached_start(
        ctx,
        "kbd",
        ["--name", ctx.kbd_name, "--out", str(ctx.out_kbd)],
    )
    assert_ok(proc, f"start {ctx.kbd_name}")


def ensure_keyboard_kwrite(ctx: Context) -> dict:
    if ctx.keyboard_kwrite is not None:
        return ctx.keyboard_kwrite
    ensure_keyboard_sandbox(ctx)
    key_file = ctx.out_kbd / "keys.txt"
    key_file.write_text("seed\n")
    launch = run_cli(["launch", "--name", ctx.kbd_name, "kwrite", "/out/keys.txt"])
    data = json.loads(assert_ok(launch, "launch kwrite in keyboard Sandbox").strip())
    time.sleep(0.8)
    rect = data["window"]["rect"]
    focus = (rect["x"] + rect["width"] // 2, rect["y"] + rect["height"] // 2)
    assert_ok(
        run_cli(["click", "--name", ctx.kbd_name, str(focus[0]), str(focus[1])]),
        "focus KWrite for keyboard input",
    )
    time.sleep(0.3)
    ctx.keyboard_kwrite = data
    return data


def wait_kwrite_saved(path: Path, body: str, what: str, timeout: float = 6.0) -> None:
    """Wait for KWrite to save `body`; KWrite ensures a trailing newline in the file."""
    deadline = time.monotonic() + timeout
    last: str | None = None
    accepted = (body, body + "\n")
    while time.monotonic() < deadline:
        if path.exists():
            last = path.read_text()
            if last in accepted:
                return
        time.sleep(0.1)
    raise AssertionError(
        f"{what}: expected {body!r} (KWrite may add a final newline), file contains {last!r}"
    )


def wait_file_matches(path: Path, predicate, what: str, timeout: float = 6.0) -> str:
    deadline = time.monotonic() + timeout
    last: str | None = None
    while time.monotonic() < deadline:
        if path.exists():
            last = path.read_text()
            if predicate(last):
                return last
        time.sleep(0.1)
    raise AssertionError(f"{what}: file contains {last!r}")


def check_keyboard_helper_and_type_save(ctx: Context) -> str:
    ensure_keyboard_sandbox(ctx)
    require_running(ctx, ctx.kbd_name)
    pid, socket_path = assert_input_helper_ready(ctx.kbd_name, "keyboard")
    keyboard_cmd = sandbox_helper_command(ctx.kbd_name, "kde_sandbox.keyboard_helper")
    display_match = re.search(r"--display\s+(\S+)", keyboard_cmd)
    assert display_match, (
        f"keyboard helper process missing --display outer sway socket: {keyboard_cmd!r}"
    )
    outer_display = display_match.group(1)
    assert outer_display != "wayland-kwin", (
        f"keyboard helper points at the inner display instead of outer sway: {keyboard_cmd!r}"
    )
    assert_ok(
        run_cli(["run", "--name", ctx.kbd_name, "test", "-S", f"/run/user/1000/{outer_display}"]),
        f"keyboard helper outer Wayland display socket /run/user/1000/{outer_display}",
    )
    assert sandbox_pids(ctx.kbd_name, POINTER_HELPER_PATTERN), (
        "pointer Input Helper not running alongside keyboard helper"
    )

    ensure_keyboard_kwrite(ctx)
    # Every printable ASCII code (0x20-0x7E), with the double quote as a balanced
    # pair because KWrite auto-inserts a closing quote for an unmatched quote.
    all_printable = "".join(
        chr(code) for code in range(0x20, 0x7F) if code != 0x22
    ) + ' "quoted"'
    assert_ok(
        run_cli(["type", "--name", ctx.kbd_name, all_printable]),
        "type printable ASCII and spaces",
    )
    assert_ok(
        run_cli(["key", "--name", ctx.kbd_name, "ctrl+s"]),
        "key ctrl+s saves typed text",
    )
    key_file = ctx.out_kbd / "keys.txt"
    expected = "seed\n" + all_printable
    wait_kwrite_saved(key_file, expected, "KWrite saved typed printable ASCII")

    # Modifiers from ctrl+s must be released; plain lowercase stays lowercase.
    assert_ok(
        run_cli(["type", "--name", ctx.kbd_name, "lower after save"]),
        "type lowercase after ctrl+s",
    )
    assert_ok(
        run_cli(["key", "--name", ctx.kbd_name, "ctrl+s"]),
        "save lowercase text after modifier combo",
    )
    wait_kwrite_saved(key_file, expected + "lower after save", "KWrite saved lowercase text")
    return (
        f"keyboard helper pid={pid} uid=1000 socket={socket_path} on outer {outer_display}; "
        "typed all printable ASCII chars + spaces and saved via ctrl+s; lowercase typing after "
        "ctrl+s confirms modifier release"
    )


def check_keyboard_named_keys_and_modifiers(ctx: Context) -> str:
    ensure_keyboard_sandbox(ctx)
    ensure_keyboard_kwrite(ctx)
    key_file = ctx.out_kbd / "keys.txt"

    def kb(args: list[str], what: str) -> None:
        assert_ok(run_cli(args), what)

    kb(["key", "--name", ctx.kbd_name, "ctrl+a"], "ctrl+a select all")
    kb(["key", "--name", ctx.kbd_name, "Backspace"], "Backspace clears selection")
    kb(["type", "--name", ctx.kbd_name, "line"], "type line")
    kb(["key", "--name", ctx.kbd_name, "return"], "lowercase return inserts newline")
    kb(["type", "--name", ctx.kbd_name, "second"], "type second")
    kb(["key", "--name", ctx.kbd_name, "ctrl+S"], "case-insensitive ctrl+S saves")
    wait_kwrite_saved(key_file, "line\nsecond", "Return inserted newline between typed lines")

    # No stuck modifiers remain after ctrl+a/ctrl+S: plain lowercase appends as-is.
    kb(["type", "--name", ctx.kbd_name, "plain"], "type plain after ctrl+S")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save plain text")
    wait_kwrite_saved(key_file, "line\nsecondplain", "lowercase text after modifier combos")

    # Home/End/Left/Right/Delete move the caret and edit text as expected.
    kb(["key", "--name", ctx.kbd_name, "ctrl+a"], "select all before cursor keys")
    kb(["key", "--name", ctx.kbd_name, "Backspace"], "clear before cursor keys")
    kb(["type", "--name", ctx.kbd_name, "ab"], "type ab")
    kb(["key", "--name", ctx.kbd_name, "home"], "lowercase home")
    kb(["type", "--name", ctx.kbd_name, "X"], "type X at home")
    kb(["key", "--name", ctx.kbd_name, "END"], "uppercase END")
    kb(["type", "--name", ctx.kbd_name, "Y"], "type Y at end")
    kb(["key", "--name", ctx.kbd_name, "Left"], "Left moves before Y")
    kb(["type", "--name", ctx.kbd_name, "Z"], "type Z before Y")
    kb(["key", "--name", ctx.kbd_name, "Right"], "Right moves after Y")
    kb(["type", "--name", ctx.kbd_name, "W"], "type W after Y")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save cursor key text")
    wait_kwrite_saved(key_file, "XabZYW", "Home/End/Left/Right cursor movement")
    kb(["key", "--name", ctx.kbd_name, "Home"], "Home before Delete")
    kb(["key", "--name", ctx.kbd_name, "Delete"], "Delete first character")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save after Delete")
    wait_kwrite_saved(key_file, "abZYW", "Delete removed first character")

    # Tab inserts whitespace in the editor (tab character or indent spaces).
    kb(["key", "--name", ctx.kbd_name, "ctrl+a"], "select all before Tab")
    kb(["key", "--name", ctx.kbd_name, "Backspace"], "clear before Tab")
    kb(["type", "--name", ctx.kbd_name, "t1"], "type t1")
    kb(["key", "--name", ctx.kbd_name, "Tab"], "Tab")
    kb(["type", "--name", ctx.kbd_name, "t2"], "type t2")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save Tab text")
    tab_content = wait_file_matches(
        key_file,
        lambda text: re.fullmatch(r"t1[ \t]+t2\n?", text) is not None,
        "Tab inserted whitespace between t1 and t2",
    )
    ctx.record_metric("tab_saved_content", repr(tab_content))

    # Up/Down move the caret between lines and insert at the expected position.
    kb(["key", "--name", ctx.kbd_name, "ctrl+a"], "select all for Up/Down")
    kb(["key", "--name", ctx.kbd_name, "Backspace"], "clear for Up/Down")
    kb(["type", "--name", ctx.kbd_name, "one"], "type one")
    kb(["key", "--name", ctx.kbd_name, "Return"], "Return before two")
    kb(["type", "--name", ctx.kbd_name, "two"], "type two")
    kb(["key", "--name", ctx.kbd_name, "Home"], "Home on second line")
    kb(["key", "--name", ctx.kbd_name, "Up"], "Up moves to first line")
    kb(["type", "--name", ctx.kbd_name, "X"], "type X at start of first line")
    kb(["key", "--name", ctx.kbd_name, "End"], "End on first line")
    kb(["key", "--name", ctx.kbd_name, "Down"], "Down moves to second line")
    kb(["type", "--name", ctx.kbd_name, "Y"], "type Y at end of second line")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save Up/Down text")
    wait_kwrite_saved(key_file, "Xone\ntwoY", "Up/Down moved caret between lines")

    # Shift combo produces uppercase and releases the modifier for subsequent typing.
    kb(["key", "--name", ctx.kbd_name, "ctrl+a"], "select all before shift combo")
    kb(["key", "--name", ctx.kbd_name, "Backspace"], "clear before shift combo")
    kb(["key", "--name", ctx.kbd_name, "shift+a"], "shift+a types uppercase A")
    kb(["type", "--name", ctx.kbd_name, "b"], "type lowercase b after shift combo")
    kb(["key", "--name", ctx.kbd_name, "ctrl+s"], "save shift combo text")
    wait_kwrite_saved(key_file, "Ab", "shift combo typed uppercase and released shift")
    return (
        "named keys observable: Return newline; ctrl+a+Backspace; Home/End/Left/Right/Up/Down "
        "caret edits; Delete; Tab whitespace; shift+a uppercase with modifier release; "
        f"lowercase/case-insensitive key names; saved Tab content={tab_content!r}"
    )


def check_keyboard_rejected_inputs(ctx: Context) -> str:
    ensure_keyboard_sandbox(ctx)
    ensure_keyboard_kwrite(ctx)
    key_file = ctx.out_kbd / "keys.txt"
    assert_ok(run_cli(["key", "--name", ctx.kbd_name, "ctrl+a"]), "select all for baseline")
    assert_ok(run_cli(["key", "--name", ctx.kbd_name, "Backspace"]), "clear for baseline")
    assert_ok(run_cli(["type", "--name", ctx.kbd_name, "before"]), "type baseline")
    assert_ok(run_cli(["key", "--name", ctx.kbd_name, "ctrl+s"]), "save baseline")
    wait_kwrite_saved(key_file, "before", "baseline content saved")

    bad_types = [
        ("line1\nline2", "newline", ("newline", "return")),
        ("a\tb", "tab", ("control", "unsupported")),
        ("a\x01b", "control 0x01", ("control", "unsupported")),
        ("\x7f", "DEL control", ("control", "unsupported")),
        ("caf\u00e9", "non-ASCII e-acute", ("ascii", "non-ascii")),
        ("emoji \U0001F600", "non-ASCII emoji", ("ascii", "non-ascii")),
    ]
    for text, label, keywords in bad_types:
        proc = run_cli(["type", "--name", ctx.kbd_name, text])
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"type accepted unsupported {label}: {text!r}"
        assert "type" in combined and any(word in combined for word in keywords), (
            f"type rejection for {label} not clear: {proc.stdout + proc.stderr!r}"
        )

    empty = run_cli(["type", "--name", ctx.kbd_name, ""])
    assert_ok(empty, "empty type is a documented no-op")
    assert_ok(run_cli(["type", "--name", ctx.kbd_name, "after"]), "type marker after rejections")
    assert_ok(run_cli(["key", "--name", ctx.kbd_name, "ctrl+s"]), "save marker after rejections")
    wait_kwrite_saved(key_file, "beforeafter", "rejected type requests typed nothing")

    bad_keys = [
        ("ctrl+meta+a", "unknown modifier", ("unknown modifier", "meta")),
        ("meta+a", "unknown modifier without known mod", ("unknown modifier", "meta")),
        ("ctrl+ctrl+s", "duplicate modifier", ("duplicate",)),
        ("ctrl", "modifier with missing key", ("missing key",)),
        ("ctrl+", "trailing plus", ("empty", "missing key")),
        ("", "empty combo", ("missing", "combo")),
        ("a+b", "multiple keys", ("multiple", "one key")),
        ("ctrl+a+b", "multiple keys with modifier", ("multiple", "one key")),
        ("ctrl+F13", "unsupported F13", ("unsupported", "unknown modifier")),
        ("ctrl+\u00e9", "unsupported non-ASCII key", ("unsupported", "unknown modifier")),
    ]
    for combo, label, keywords in bad_keys:
        proc = run_cli(["key", "--name", ctx.kbd_name, combo])
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"key accepted invalid combo {combo!r} ({label})"
        assert "key" in combined and any(word in combined for word in keywords), (
            f"key rejection for {label} not clear: {proc.stdout + proc.stderr!r}"
        )

    # Invalid combos must not have left modifiers pressed or emitted keys.
    env = os.environ.copy()
    env["KDE_SANDBOX_NAME"] = ctx.kbd_name
    assert_ok(run_cli(["type", "k"], env=env), "type via KDE_SANDBOX_NAME fallback")
    assert_ok(run_cli(["key", "ctrl+s"], env=env), "key via KDE_SANDBOX_NAME fallback")
    wait_kwrite_saved(
        key_file, "beforeafterk", "rejected key combos sent nothing and broke no modifier state"
    )
    final_saved = key_file.read_bytes()
    ctx.record_metric("keys_txt_sha256", hashlib.sha256(final_saved).hexdigest())
    ctx.record_metric("keys_txt_content", repr(final_saved.decode()))

    env_no_name = os.environ.copy()
    env_no_name.pop("KDE_SANDBOX_NAME", None)
    for args, label in (
        (["type", "hello"], "type missing name"),
        (["key", "ctrl+s"], "key missing name"),
    ):
        proc = run_cli(args, env=env_no_name)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly"
        assert any(word in combined for word in ("name", "--name", "kde_sandbox_name")), (
            f"{label} error not clear: {proc.stdout + proc.stderr!r}"
        )

    for slug in (f"{ctx.prefix}-missing", ctx.d_name):
        for args, label in (
            (["type", "--name", slug, "hello"], f"type {slug}"),
            (["key", "--name", slug, "ctrl+s"], f"key {slug}"),
        ):
            proc = run_cli(args, env=env_no_name)
            combined = (proc.stdout + proc.stderr).lower()
            assert proc.returncode != 0, f"{label} succeeded for missing/stopped Sandbox"
            assert "sandbox" in combined and (
                "no sandbox" in combined or "not running" in combined or "not found" in combined
            ), f"{label} error not clear: {proc.stdout + proc.stderr!r}"

    for args, label in (
        (["type", "--name", "Bad_Name", "hello"], "type invalid Sandbox Name"),
        (["key", "--name", "Bad_Name", "ctrl+s"], "key invalid Sandbox Name"),
    ):
        proc = run_cli(args, env=env_no_name)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly"
        assert "slug" in combined or "sandbox name" in combined, (
            f"{label} error not clear: {proc.stdout + proc.stderr!r}"
        )

    for args, label in (
        (["type", "--name", ctx.kbd_name], "type missing text argument"),
        (["key", "--name", ctx.kbd_name], "key missing combo argument"),
    ):
        proc = run_cli(args, env=env_no_name)
        combined = (proc.stdout + proc.stderr).lower()
        assert proc.returncode != 0, f"{label} succeeded unexpectedly"
        assert "usage" in combined, f"{label} did not print usage: {proc.stdout + proc.stderr!r}"

    return (
        "rejected newline/tab/control/non-ASCII type and unknown/duplicate/missing/multi/unsupported "
        "key combos with clear errors and no typed side effects; missing/stopped Sandbox errors"
    )


def check_keyboard_dead_helper(ctx: Context) -> str:
    ensure_keyboard_sandbox(ctx)
    require_running(ctx, ctx.kbd_name)
    assert sandbox_pids(ctx.kbd_name, KEYBOARD_HELPER_PATTERN), (
        "keyboard helper not running before dead-helper test"
    )
    assert_ok(
        run_cli(["run", "--name", ctx.kbd_name, "pkill", "-9", "-f", KEYBOARD_HELPER_PATTERN]),
        "kill keyboard helper via public run",
    )
    deadline = time.monotonic() + 5.0
    while time.monotonic() < deadline:
        if not sandbox_pids(ctx.kbd_name, KEYBOARD_HELPER_PATTERN):
            break
        time.sleep(0.2)
    else:
        raise AssertionError("keyboard helper process still present after kill")

    for args, label in (
        (["type", "--name", ctx.kbd_name, "x"], "type with dead helper"),
        (["key", "--name", ctx.kbd_name, "ctrl+s"], "key with dead helper"),
    ):
        failed = run_cli(args)
        assert failed.returncode != 0, f"{label} succeeded with dead keyboard helper"
        combined = (failed.stdout + failed.stderr).lower()
        assert "keyboard" in combined and "helper" in combined, (
            f"{label} error does not mention keyboard Input Helper: {combined!r}"
        )
        assert "stop" in combined and "start" in combined, (
            f"{label} error does not tell the agent to stop and start the Sandbox: {combined!r}"
        )
        assert "respawn" in combined or "not running" in combined or "dead" in combined, (
            f"{label} error does not explain the helper is gone: {combined!r}"
        )

    time.sleep(0.5)
    assert not sandbox_pids(ctx.kbd_name, KEYBOARD_HELPER_PATTERN), (
        "keyboard helper was silently respawned after death"
    )
    second = run_cli(["type", "--name", ctx.kbd_name, "x"])
    assert second.returncode != 0, "second keyboard command succeeded with dead helper"
    require_running(ctx, ctx.kbd_name)
    assert_ok(run_cli(["stop", "--name", ctx.kbd_name]), f"stop {ctx.kbd_name}")
    assert inspect_container(f"kde-sandbox-{ctx.kbd_name}") is None, (
        "keyboard Sandbox container remains after stop"
    )
    return (
        "dead keyboard helper yields clear stop/start error for type and key without respawn; "
        "stop removes container"
    )


def check_custom_size_and_teardown(ctx: Context) -> str:
    start_proc = cached_start(
        ctx,
        "size",
        ["--name", ctx.size_name, "--out", "out-size", "--size", "1400x900"],
        cwd=ctx.temp_root,
    )
    out = assert_ok(start_proc, f"start {ctx.size_name}")
    require_running(ctx, ctx.size_name)
    kwin_proc = assert_ok(
        run_cli(["run", "--name", ctx.size_name, "pgrep", "-a", "-f", "kwin_wayland"]),
        "pgrep kwin_wayland in custom-size Sandbox",
    )
    assert "--width 1400" in kwin_proc and "--height 900" in kwin_proc, (
        f"nested KWin not started at requested 1400x900: {kwin_proc!r}"
    )
    out_size = ctx.temp_root / "out-size"
    out_size.mkdir(parents=True, exist_ok=True)
    sentinel = out_size / "screenshot-1.png"
    sentinel.write_text("pre-existing screenshot sentinel")
    (out_size / "size.txt").write_text("size sample\n")
    launch = run_cli(["launch", "--name", ctx.size_name, "kwrite", "/out/size.txt"])
    assert_ok(launch, f"launch kwrite in {ctx.size_name}")
    shot = run_cli(["screenshot", "--name", ctx.size_name])
    shot_out = assert_ok(shot, f"screenshot {ctx.size_name}")
    expected = (out_size / "screenshot-2.png").resolve()
    assert shot_out.strip() == str(expected), (
        f"default screenshot should skip pre-existing screenshot-1.png and use {expected}: {shot_out!r}"
    )
    assert sentinel.read_text() == "pre-existing screenshot sentinel", (
        "pre-existing screenshot-1.png was overwritten"
    )
    width, height, stats = png_stats(expected)
    assert (width, height) == (1400, 900), f"custom-size screenshot {width}x{height}, expected 1400x900"
    assert stats["nonblack"] > 1000, f"custom-size screenshot blank: {stats}"
    ctx.record_metric("screenshot_1400x900_nonblack", stats["nonblack"])
    ctx.record_metric("screenshot_1400x900_colors", stats["colors"])
    stopped = run_cli(["stop", "--name", ctx.size_name])
    assert_ok(stopped, f"stop {ctx.size_name}")
    assert inspect_container(f"kde-sandbox-{ctx.size_name}") is None, (
        "custom-size Sandbox container remains after stop"
    )
    return (
        f"1400x900 start/screenshot nonblack={stats['nonblack']} "
        "(skipped pre-existing screenshot-1 -> screenshot-2); stop removed container"
    )


def check_nested_error_paths(ctx: Context) -> str:
    env = os.environ.copy()
    env.pop("KDE_SANDBOX_NAME", None)
    for slug in (f"{ctx.prefix}-missing", ctx.d_name):
        for args, label in (
            (["launch", "--name", slug, "true"], f"launch {slug}"),
            (["screenshot", "--name", slug], f"screenshot {slug}"),
            (["windows", "--name", slug], f"windows {slug}"),
        ):
            proc = run_cli(args, env=env)
            combined = (proc.stdout + proc.stderr).lower()
            assert proc.returncode != 0, f"{label} succeeded for missing/stopped Sandbox"
            assert "sandbox" in combined and (
                "no sandbox" in combined or "not running" in combined or "not found" in combined
            ), f"{label} error not clear: {proc.stdout + proc.stderr!r}"
    return "launch/screenshot/windows fail clearly for missing and stopped Sandbox Names"


def check_final_images_and_no_leftovers(ctx: Context) -> str:
    # All test Sandboxes are stopped before this check runs; artifacts must remain.
    for name in ctx.touched_names:
        assert inspect_container(f"kde-sandbox-{name}") is None, (
            f"leftover harness container kde-sandbox-{name}"
        )
    assert podman_image_id(OWNED_IMAGE) is not None, "owned image missing after cleanup"
    inspect = podman("image", "inspect", OWNED_IMAGE)
    assert_ok(inspect, f"image inspect {OWNED_IMAGE}")
    import json

    image_info = json.loads(inspect.stdout)[0]
    image_labels = (image_info.get("Config") or {}).get("Labels") or {}
    assert image_labels.get(MANAGED_LABEL) == MANAGED_VALUE
    assert podman_image_id(SPIKE_IMAGE) == ctx.spike_before, "spike image changed during acceptance"
    ps = podman("ps", "-a", "--format", "{{.Names}}")
    assert_ok(ps, "podman ps -a")
    all_names = {line.strip() for line in ps.stdout.splitlines() if line.strip()}
    leftovers = sorted(name for name in all_names if name.startswith("kde-sandbox-"))
    assert not leftovers, f"leftover harness containers: {', '.join(leftovers)}"
    missing_foreign = sorted(ctx.foreign_containers() - all_names)
    assert not missing_foreign, (
        f"unrelated pre-existing containers were modified: {', '.join(missing_foreign)}"
    )
    # `stop` must preserve Outbox and repo artifacts from every stopped Sandbox.
    preserved = {
        ctx.repo_d / "preserved.txt": "repo-keep\n",
        ctx.out_d / "preserved.txt": "out-keep\n",
        ctx.repo_b / "keep.txt": "keep-repo\n",
        ctx.default_outbox(ctx.repo_default_outbox_name) / "keep.txt": "keep-out\n",
    }
    for path, expected in preserved.items():
        assert path.is_file(), f"preserved artifact missing after stop/cleanup: {path}"
        assert path.read_text() == expected, f"preserved artifact changed: {path}"
    assert (ctx.out_a / "screenshot-1.png").is_file(), "Outbox screenshot removed by stop"
    listing = assert_ok(run_cli(["list"]), "list after cleanup")
    for name in ctx.touched_names:
        assert name not in listing, f"list still shows stopped Sandbox {name}: {listing!r}"
    return (
        "owned image preserved; spike image untouched; no leftover harness containers; "
        "unrelated containers untouched; Outbox/repo artifacts preserved"
    )


def stop_sandboxes(ctx: Context) -> None:
    """Stop only this run's tracked Sandboxes; never remove artifacts."""
    if HARNESS.exists():
        env = os.environ.copy()
        env.pop("KDE_SANDBOX_NAME", None)
        for name in list(ctx.touched_names):
            try:
                run_cli(["stop", "--name", name], env=env)
            except Exception:
                pass
    # Fallback: remove only containers matching this run's unique prefix.
    if shutil.which("podman"):
        ps = podman("ps", "-a", "--format", "{{.Names}}")
        if ps.returncode == 0:
            for raw in ps.stdout.splitlines():
                name = raw.strip()
                if name.startswith(f"kde-sandbox-{ctx.prefix}-"):
                    podman("rm", "-f", name)


def cleanup(ctx: Context) -> None:
    """Stop this run's Sandboxes, then remove scratch/default-Outbox files."""
    stop_sandboxes(ctx)
    cache_parent = Path.home() / ".cache" / "kde-sandbox"
    for slug in set(ctx.default_outbox_slugs):
        shutil.rmtree(cache_parent / slug, ignore_errors=True)
    try:
        cache_parent.rmdir()
    except OSError:
        pass
    for slug in set(ctx.touched_names):
        shutil.rmtree(cache_parent / slug / "logs", ignore_errors=True)
    runtime = ctx.runtime_dir()
    for slug in set(ctx.touched_names):
        shutil.rmtree(runtime / slug, ignore_errors=True)
    try:
        runtime.rmdir()
    except OSError:
        pass
    shutil.rmtree(ctx.temp_root, ignore_errors=True)


def run_slice_checks(ctx: Context, results: Results) -> None:
    results.run("owned image built lazily and old spike image untouched", lambda: check_image_build_and_spike(ctx))
    results.run("start prints resolved paths and honors explicit --out", lambda: check_start_paths_and_explicit_outbox(ctx))
    results.run("run id -u is 1000 and /work, /out writes are host-owned", lambda: check_uid_and_mount_writes(ctx))
    results.run("default and explicit Outbox resolution", lambda: check_default_and_explicit_outboxes(ctx))
    results.run("concurrent Sandboxes isolated; list shows them and is read-only; stop one leaves others", lambda: check_concurrent_isolation_and_list(ctx))
    results.run("run streams stdout/stderr, exit status, workdir /work vs /, no GUI env", lambda: check_run_streams_workdir_env(ctx))
    results.run("missing Sandbox Name and invalid slug fail clearly", lambda: check_missing_name_and_invalid_slug(ctx))
    results.run("start idempotent; differing options fail; stale container replaced", lambda: check_start_idempotency_options_stale(ctx))
    results.run("stop idempotent; preserves image/Outbox/repo; no stop --all", lambda: check_stop_idempotent_preserves(ctx))
    results.run("missing podman and missing/unreadable render node error paths", lambda: check_missing_podman_and_render_node(ctx))
    results.run("Nested Desktop bring-up ready at configured size via processes/sockets/windows", lambda: check_nested_desktop_bringup(ctx))
    results.run("Plasma shell desktop, panel and tray render without Welcome Center", lambda: check_plasma_shell_panel_and_tray(ctx))
    results.run("launch, screenshot default/explicit/relative/repeated, windows, early exit and timeout", lambda: check_launch_screenshot_windows(ctx))
    results.run("custom --size Nested Desktop, pre-existing screenshot numbering, teardown", lambda: check_custom_size_and_teardown(ctx))
    results.run("launch/screenshot/windows error paths for missing/stopped Sandbox", lambda: check_nested_error_paths(ctx))
    results.run("pointer helper starts with Sandbox; click opens File menu; right/middle/default clicks", lambda: check_pointer_helper_and_click(ctx))
    results.run("doubleclick selects a word distinct from single click", lambda: check_pointer_doubleclick(ctx))
    results.run("drag selects a text range", lambda: check_pointer_drag(ctx))
    results.run("scroll moves long KWrite content vertically and horizontally", lambda: check_pointer_scroll(ctx))
    results.run("pointer missing name/Sandbox and invalid arg errors", lambda: check_pointer_errors(ctx))
    results.run("dead pointer helper fails clearly with no respawn; stop cleans up", lambda: check_pointer_dead_helper(ctx))
    results.run("keyboard helper starts with Sandbox; type all printable ASCII + ctrl+s saves file", lambda: check_keyboard_helper_and_type_save(ctx))
    results.run("named keys Return/Backspace/Home/End/Left/Right/Up/Down/Delete/Tab/shift observable", lambda: check_keyboard_named_keys_and_modifiers(ctx))
    results.run("rejected type/key inputs fail clearly with no side effects; missing/stopped Sandbox errors", lambda: check_keyboard_rejected_inputs(ctx))
    results.run("dead keyboard helper fails clearly with no respawn; stop cleans up", lambda: check_keyboard_dead_helper(ctx))


def main() -> int:
    if not HARNESS.exists():
        print(f"FAIL: Harness CLI not found at {HARNESS}", file=sys.stderr)
        return 1
    ctx = Context()
    results = Results()
    try:
        run_slice_checks(ctx, results)
        stop_sandboxes(ctx)
        results.run(
            "cleanup leaves no harness container and preserves owned/spike images and Outbox/repo files",
            lambda: check_final_images_and_no_leftovers(ctx),
        )
    finally:
        cleanup(ctx)
    results.summary()
    ctx.print_metrics()
    return 1 if results.failed() else 0


if __name__ == "__main__":
    sys.exit(main())
