"""Shared build-freshness, provenance, and staging helpers for KDE proof fixtures.

The proof fixtures under `tools/kde-sandbox/proofs/*` stage the built Pocockpit
app inside an outer KDE Sandbox.  Each fixture owns its own paths, seeded agent
data, and `state.json`, but the rules that refuse a stale or incomplete build,
stage and hash-verify `dist`, record build provenance in `build-info.json`,
derive the fixture project location/branch from the running worktree, and
resolve the seeded window size live here so every fixture checks the same
things.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import zlib
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, NoReturn

Fail = Callable[[str], NoReturn]

DEFAULT_SOURCE_INPUTS = (
    "src/main",
    "src/preload",
    "src/renderer",
    "src/shared",
    "electron.vite.config.ts",
    "package.json",
)

DEFAULT_NESTED_DESKTOP = (1280, 800)
PANEL_ALLOWANCE = 54
DEFAULT_WINDOW_SEED = {
    "width": DEFAULT_NESTED_DESKTOP[0],
    "height": DEFAULT_NESTED_DESKTOP[1] - PANEL_ALLOWANCE,
}
DEFAULT_PROJECT_BRANCH = "master"

PROJECT_DIRECTORY_ENV = "POCOCKPIT_PROOF_PROJECT_DIRECTORY"
PROJECT_BRANCH_ENV = "POCOCKPIT_PROOF_PROJECT_BRANCH"
WINDOW_ENV = "POCOCKPIT_PROOF_WINDOW"
DESKTOP_SIZE_ENV = "POCOCKPIT_PROOF_DESKTOP_SIZE"

SIZE_PATTERN = re.compile(r"^(\d+)x(\d+)$")
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


def fail(message: str) -> NoReturn:
    print(f"stage_proof: {message}", file=sys.stderr)
    raise SystemExit(1)


def iso_utc(timestamp: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(timestamp))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def default_source_inputs(repo: Path) -> tuple[Path, ...]:
    return tuple(repo / entry for entry in DEFAULT_SOURCE_INPUTS)


def _resolve_source_inputs(
    repo: Path, source_inputs: Sequence[Path | str] | None
) -> tuple[Path, ...]:
    if source_inputs is None:
        return default_source_inputs(repo)
    return tuple(
        entry if isinstance(entry, Path) else repo / entry for entry in source_inputs
    )


def dist_paths(repo: Path, *, fail: Fail = fail) -> list[Path]:
    dist = repo / "dist"
    if not dist.is_dir():
        fail(f"missing built dist directory {dist}; run `npm run build` before staging")
    paths = sorted(path for path in dist.rglob("*") if path.is_file())
    if not paths:
        fail(f"built dist directory {dist} is empty; run `npm run build` before staging")
    return paths


def newest_source(
    repo: Path,
    source_inputs: Sequence[Path | str] | None = None,
    *,
    fail: Fail = fail,
) -> tuple[float, Path]:
    entries: list[tuple[float, Path]] = []
    for root in _resolve_source_inputs(repo, source_inputs):
        if not root.exists():
            fail(f"missing source input {root}")
        if root.is_file():
            entries.append((root.stat().st_mtime, root))
        else:
            entries.extend(
                (path.stat().st_mtime, path)
                for path in root.rglob("*")
                if path.is_file()
            )
    if not entries:
        fail("no source input files found")
    return max(entries, key=lambda entry: entry[0])


def newest_dist(repo: Path, *, fail: Fail = fail) -> tuple[float, Path]:
    entries = [(path.stat().st_mtime, path) for path in dist_paths(repo, fail=fail)]
    return max(entries, key=lambda entry: entry[0])


def verify_index_references(index: Path, *, fail: Fail = fail) -> None:
    html = index.read_text(encoding="utf-8")
    refs = re.findall(r"(?:src|href)=[\"']([^\"']+)[\"']", html)
    local_refs = [
        ref
        for ref in refs
        if ref and not ref.startswith(("http://", "https://", "data:", "mailto:", "#"))
    ]
    if not local_refs:
        fail(f"no local asset references found in {index}; run `npm run build`")
    for ref in local_refs:
        relative = ref.split("#", 1)[0].split("?", 1)[0]
        target = (index.parent / relative).resolve()
        if not target.is_file():
            fail(f"missing referenced asset {ref!r} in {index}; run `npm run build`")


def assert_markers(
    text: str,
    markers: Sequence[str],
    *,
    what: str,
    fail: Fail = fail,
) -> None:
    missing = [marker for marker in markers if marker not in text]
    if missing:
        fail(f"{what} {missing}; run `npm run build` before staging")


def verify_dist_markers(
    dist: Path,
    css_markers: Sequence[str],
    js_markers: Sequence[str],
    *,
    label: str,
    fail: Fail = fail,
) -> None:
    assets = dist / "renderer" / "assets"
    css_files = sorted(assets.glob("*.css"))
    js_files = sorted(assets.glob("*.js"))
    if not css_files:
        fail(f"no built CSS files under {assets}; run `npm run build`")
    if not js_files:
        fail(f"no built renderer JS files under {assets}; run `npm run build`")
    css_text = "\n".join(
        path.read_text(encoding="utf-8", errors="replace") for path in css_files
    )
    assert_markers(
        css_text,
        css_markers,
        what=f"built CSS is missing {label} markers",
        fail=fail,
    )
    js_text = "\n".join(
        path.read_text(encoding="utf-8", errors="replace") for path in js_files
    )
    assert_markers(
        js_text,
        js_markers,
        what=f"built renderer JS is missing {label} DOM markers",
        fail=fail,
    )


def validate_build(
    repo: Path,
    *,
    source_inputs: Sequence[Path | str] | None = None,
    css_markers: Sequence[str],
    js_markers: Sequence[str],
    label: str,
    fail: Fail = fail,
) -> None:
    dist = repo / "dist"
    index = dist / "renderer" / "index.html"
    if not index.is_file():
        fail(f"missing built renderer {index}; run `npm run build` before staging")
    verify_index_references(index, fail=fail)
    source_mtime, source_path = newest_source(repo, source_inputs, fail=fail)
    dist_mtime, dist_path = newest_dist(repo, fail=fail)
    if source_mtime > dist_mtime:
        fail(
            f"stale build: source input {source_path.relative_to(repo)} is newer "
            f"({iso_utc(source_mtime)}) than built {dist_path.relative_to(repo)} "
            f"({iso_utc(dist_mtime)}); run `npm run build` before staging"
        )
    verify_dist_markers(
        dist, css_markers, js_markers, label=label, fail=fail
    )


def dist_hashes(root: Path, *, fail: Fail = fail) -> dict[str, str]:
    if not root.is_dir():
        fail(f"missing dist directory {root}")
    return {
        path.relative_to(root).as_posix(): sha256_file(path)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def verify_staged_dist(
    source_dist: Path, staged_dist: Path, *, fail: Fail = fail
) -> str:
    source_hashes = dist_hashes(source_dist, fail=fail)
    staged_hashes = dist_hashes(staged_dist, fail=fail)
    if source_hashes != staged_hashes:
        missing = sorted(set(source_hashes) - set(staged_hashes))
        extra = sorted(set(staged_hashes) - set(source_hashes))
        changed = sorted(
            entry
            for entry in source_hashes.keys() & staged_hashes.keys()
            if source_hashes[entry] != staged_hashes[entry]
        )
        fail(
            "staged dist does not match built dist hashes: "
            f"missing={missing} extra={extra} changed={changed}"
        )
    message = f"staged dist verified: {len(staged_hashes)} files match source hashes"
    print(message)
    return message


def git_provenance(repo: Path) -> dict[str, Any]:
    try:
        head = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout.strip()
        status = subprocess.run(
            ["git", "-C", str(repo), "status", "--porcelain"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout.splitlines()
    except (OSError, subprocess.SubprocessError) as error:
        return {"available": False, "error": str(error)}
    return {
        "available": True,
        "head": head,
        "dirty": bool(status),
        "changes": status,
    }


def build_provenance(
    repo: Path,
    *,
    source_inputs: Sequence[Path | str] | None = None,
    fail: Fail = fail,
) -> dict[str, Any]:
    dist = repo / "dist"
    dist_files = []
    for path in dist_paths(repo, fail=fail):
        file_stat = path.stat()
        dist_files.append(
            {
                "path": path.relative_to(dist).as_posix(),
                "sha256": sha256_file(path),
                "mtime": file_stat.st_mtime,
                "mtime_utc": iso_utc(file_stat.st_mtime),
            }
        )
    source_mtime, source_path = newest_source(repo, source_inputs, fail=fail)
    dist_mtime, dist_path = newest_dist(repo, fail=fail)
    return {
        "repo": str(repo),
        "dist_files": dist_files,
        "newest_source": {
            "path": source_path.relative_to(repo).as_posix(),
            "mtime": source_mtime,
            "mtime_utc": iso_utc(source_mtime),
        },
        "newest_dist": {
            "path": dist_path.relative_to(dist).as_posix(),
            "mtime": dist_mtime,
            "mtime_utc": iso_utc(dist_mtime),
        },
        "git": git_provenance(repo),
    }


def write_build_info(app_dir: Path, provenance: Mapping[str, Any]) -> Path:
    build_info_path = app_dir / "build-info.json"
    build_info_path.parent.mkdir(parents=True, exist_ok=True)
    build_info_path.write_text(
        json.dumps(provenance, indent=2) + "\n", encoding="utf-8"
    )
    return build_info_path


def write_executable(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(path.stat().st_mode | 0o111)


def resolve_node_modules(
    repo: Path,
    *,
    extra_candidates: Sequence[Path] = (),
    fail: Fail = fail,
) -> Path:
    candidates = [
        repo / "node_modules",
        *extra_candidates,
        Path("/work/pocockpit/node_modules"),
        Path("/work/node_modules"),
    ]
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    fail("no usable node_modules directory found")
    raise AssertionError("unreachable")


def stage_app(
    repo: Path,
    app_dir: Path,
    node_modules: Path,
    fixture_dir: Path,
    *,
    mock_llm_name: str = "mock_llm.py",
    fail: Fail = fail,
) -> None:
    if not (repo / "dist").is_dir():
        fail(f"missing built dist directory {repo / 'dist'}; run `npm run build` before staging")
    if app_dir.exists():
        shutil.rmtree(app_dir)
    app_dir.mkdir(parents=True)
    shutil.copytree(repo / "dist", app_dir / "dist")
    shutil.copyfile(repo / "package.json", app_dir / "package.json")
    (app_dir / "node_modules").symlink_to(node_modules)
    shutil.copyfile(fixture_dir / mock_llm_name, app_dir / mock_llm_name)


def stage_wrapper(
    app_dir: Path,
    agent_dir: Path,
    node_modules: Path,
    *,
    extra_args: Sequence[str] = ("--force-renderer-accessibility",),
    fail: Fail = fail,
) -> Path:
    electron = node_modules / "electron" / "dist" / "electron"
    if not electron.is_file():
        fail(f"missing electron binary {electron}; install dependencies before staging")
    wrapper = app_dir / "run-app.sh"
    extra = " ".join(extra_args)
    suffix = f" {extra}" if extra else ""
    script = f"""#!/bin/sh
export PI_CODING_AGENT_DIR="{agent_dir}"
export PI_OFFLINE=1
exec "{electron}" "{app_dir}" --ozone-platform=wayland{suffix} "$@"
"""
    write_executable(wrapper, script)
    return wrapper


def reset_runtime(*paths: Path) -> None:
    for path in paths:
        if path.exists():
            shutil.rmtree(path)


def resolve_user_data_dir(
    *, environ: Mapping[str, str] | None = None
) -> Path:
    env = os.environ if environ is None else environ
    config_home = env.get("XDG_CONFIG_HOME")
    if config_home:
        base = Path(config_home)
    else:
        base = Path(env.get("HOME") or "/home/sandbox") / ".config"
    return base / "pocockpit"


def resolve_project_directory(
    repo: Path, *, environ: Mapping[str, str] | None = None
) -> str:
    env = os.environ if environ is None else environ
    override = env.get(PROJECT_DIRECTORY_ENV, "").strip()
    if override:
        return override
    return str(repo.resolve())


def _detect_git_branch(repo: Path) -> str | None:
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    branch = result.stdout.strip()
    if not branch or branch == "HEAD":
        return None
    return branch


def resolve_project_branch(
    repo: Path,
    *,
    environ: Mapping[str, str] | None = None,
    detect_branch: Callable[[Path], str | None] = _detect_git_branch,
) -> str:
    env = os.environ if environ is None else environ
    override = env.get(PROJECT_BRANCH_ENV, "").strip()
    if override:
        return override
    detected = detect_branch(repo)
    if detected:
        return detected
    parts = repo.resolve().parts
    if ".worktrees" in parts:
        index = parts.index(".worktrees")
        if index + 1 < len(parts):
            return f"feat/{parts[index + 1]}"
    return DEFAULT_PROJECT_BRANCH


def parse_size(value: str) -> tuple[int, int]:
    match = SIZE_PATTERN.fullmatch(value.strip())
    if match is None:
        raise ValueError(f"invalid size {value!r}: expected WIDTHxHEIGHT, e.g. 1280x800")
    width, height = int(match.group(1)), int(match.group(2))
    if width <= 0 or height <= 0:
        raise ValueError(f"invalid size {value!r}: width and height must be positive")
    return width, height


def resolve_window_seed(*, environ: Mapping[str, str] | None = None) -> dict[str, int]:
    env = os.environ if environ is None else environ
    explicit = env.get(WINDOW_ENV, "").strip()
    if explicit:
        width, height = parse_size(explicit)
        return {"width": width, "height": height}
    desktop = env.get(DESKTOP_SIZE_ENV, "").strip()
    if desktop:
        width, height = parse_size(desktop)
        return {"width": width, "height": max(1, height - PANEL_ALLOWANCE)}
    return dict(DEFAULT_WINDOW_SEED)


def verify_state_markers(
    state: Mapping[str, Any],
    *,
    project_id: str,
    session_ids: Sequence[str],
    focused_session_id: str | None = None,
    fail: Fail = fail,
) -> None:
    window = state.get("window")
    if not isinstance(window, Mapping):
        fail("state.json is missing the window seed")
        return
    width = window.get("width")
    height = window.get("height")
    if not isinstance(width, int) or not isinstance(height, int) or width <= 0 or height <= 0:
        fail(f"state.json window seed is invalid: {window!r}")
    catalog = state.get("catalog")
    if not isinstance(catalog, Mapping):
        fail("state.json is missing the catalog")
        return
    projects = catalog.get("projects")
    if not isinstance(projects, list):
        fail("state.json catalog is missing projects")
        return
    project_ids = {
        entry.get("id")
        for entry in projects
        if isinstance(entry, Mapping)
    }
    if project_id not in project_ids:
        fail(f"state.json catalog is missing seeded project {project_id!r}")
    sessions = catalog.get("sessions")
    if not isinstance(sessions, list):
        fail("state.json catalog is missing sessions")
        return
    session_by_id = {
        entry.get("id"): entry
        for entry in sessions
        if isinstance(entry, Mapping)
    }
    for session_id in session_ids:
        if session_id not in session_by_id:
            fail(f"state.json catalog is missing seeded session {session_id!r}")
        entry = session_by_id[session_id]
        if entry.get("projectId") != project_id:
            fail(
                f"state.json session {session_id!r} is not assigned to project {project_id!r}"
            )
    if catalog.get("selectedProjectId") != project_id:
        fail(f"state.json selectedProjectId is not {project_id!r}")
    if focused_session_id is not None:
        if focused_session_id not in session_ids:
            fail(f"seeded focused session {focused_session_id!r} is not in session_ids")
        if catalog.get("focusedSessionId") != focused_session_id:
            fail(f"state.json focusedSessionId is not {focused_session_id!r}")


def png_color_stats(path: Path, *, fail: Fail = fail) -> dict[str, int]:
    """Decode an 8-bit RGB/RGBA PNG and return pixel/color counts."""
    data = path.read_bytes()
    if data[:8] != PNG_SIGNATURE:
        fail(f"{path} is not a PNG")
    pos = 8
    idat = bytearray()
    width = height = color_type = 0
    while pos < len(data):
        if pos + 8 > len(data):
            fail(f"{path} has a truncated PNG chunk")
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        tag = data[pos + 4 : pos + 8]
        body = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, depth, color_type, _, _, interlace = struct.unpack(
                ">IIBBBBB", body
            )
            if depth != 8 or color_type not in (2, 6) or interlace != 0:
                fail(
                    f"{path} has unsupported PNG format depth={depth} "
                    f"color={color_type} interlace={interlace}"
                )
        elif tag == b"IDAT":
            idat.extend(body)
        elif tag == b"IEND":
            break
    if width <= 0 or height <= 0:
        fail(f"{path} has no valid PNG header")
    try:
        raw = zlib.decompress(bytes(idat))
    except zlib.error as error:
        fail(f"{path} has invalid PNG image data: {error}")
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    previous = bytearray(stride)
    offset = 0
    nonblack = 0
    colors: set[tuple[int, int, int]] = set()
    for _ in range(height):
        if offset + 1 + stride > len(raw):
            fail(f"{path} PNG image data is truncated")
        filter_type = raw[offset]
        offset += 1
        line = bytearray(raw[offset : offset + stride])
        offset += stride
        if filter_type == 1:
            for index in range(bpp, stride):
                line[index] = (line[index] + line[index - bpp]) & 255
        elif filter_type == 2:
            for index in range(stride):
                line[index] = (line[index] + previous[index]) & 255
        elif filter_type == 3:
            for index in range(stride):
                left = line[index - bpp] if index >= bpp else 0
                line[index] = (line[index] + ((left + previous[index]) >> 1)) & 255
        elif filter_type == 4:
            for index in range(stride):
                left = line[index - bpp] if index >= bpp else 0
                up = previous[index]
                up_left = previous[index - bpp] if index >= bpp else 0
                estimate = left + up - up_left
                pa = abs(estimate - left)
                pb = abs(estimate - up)
                pc = abs(estimate - up_left)
                predictor = (
                    left
                    if (pa <= pb and pa <= pc)
                    else (up if pb <= pc else up_left)
                )
                line[index] = (line[index] + predictor) & 255
        elif filter_type != 0:
            fail(f"{path} has invalid PNG filter type {filter_type}")
        previous = line
        for index in range(0, stride, bpp):
            red, green, blue = line[index], line[index + 1], line[index + 2]
            if red or green or blue:
                nonblack += 1
            colors.add((red, green, blue))
    return {
        "width": width,
        "height": height,
        "total": width * height,
        "nonblack": nonblack,
        "colors": len(colors),
    }


def verify_png_sanity(
    path: Path,
    *,
    min_colors: int = 8,
    fail: Fail = fail,
) -> dict[str, int]:
    """Reject blank or flat proof frames (for example an all-black capture)."""
    stats = png_color_stats(path, fail=fail)
    if stats["nonblack"] == 0:
        fail(f"{path} is an all-black proof frame")
    if stats["colors"] < min_colors:
        fail(
            f"{path} has only {stats['colors']} distinct colors (expected at least {min_colors}); "
            "the proof frame looks flat or blank"
        )
    return stats


def stage_fixture(
    *,
    repo: Path,
    fixture_dir: Path,
    app_dir: Path,
    agent_dir: Path,
    state_dir: Path,
    user_data: Path,
    css_markers: Sequence[str],
    js_markers: Sequence[str],
    label: str,
    stage_agent: Callable[[], None],
    write_state: Callable[[], None] | None = None,
    source_inputs: Sequence[Path | str] | None = None,
    extra_wrapper_args: Sequence[str] = ("--force-renderer-accessibility",),
    node_modules_candidates: Sequence[Path] = (),
    reset_state: bool = False,
    fail: Fail = fail,
) -> dict[str, Any]:
    inputs = _resolve_source_inputs(repo, source_inputs)
    validate_build(
        repo,
        source_inputs=inputs,
        css_markers=css_markers,
        js_markers=js_markers,
        label=label,
        fail=fail,
    )
    node_modules = resolve_node_modules(
        repo, extra_candidates=node_modules_candidates, fail=fail
    )
    if reset_state:
        reset_runtime(user_data, app_dir, agent_dir, state_dir)
    stage_app(repo, app_dir, node_modules, fixture_dir, fail=fail)
    verify_staged_dist(repo / "dist", app_dir / "dist", fail=fail)
    stage_agent()
    stage_wrapper(
        app_dir,
        agent_dir,
        node_modules,
        extra_args=extra_wrapper_args,
        fail=fail,
    )
    state_dir.mkdir(parents=True, exist_ok=True)
    if write_state is not None and (
        reset_state or not (user_data / "state.json").exists()
    ):
        write_state()
    provenance = build_provenance(repo, source_inputs=inputs, fail=fail)
    provenance["staged_dist_matches_source"] = True
    build_info_path = write_build_info(app_dir, provenance)
    return {
        "node_modules": node_modules,
        "provenance": provenance,
        "build_info_path": build_info_path,
    }
