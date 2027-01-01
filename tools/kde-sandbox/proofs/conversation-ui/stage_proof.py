#!/usr/bin/env python3
"""Stage the Conversation UI live-proof app inside an outer KDE Sandbox.

Run from the worktree through `kde-harness run -- python3 .../stage_proof.py`.
Validates that the built dist is present, fresh, and contains the Conversation
Tab markers, copies the built dist to `/tmp/pocockpit-conv-mock`, points
node_modules at the host checkout's installed modules, writes a scratch pi
agent dir with the scripted mock model and the four seeded Sessions, pre-seeds
`state.json` with the `Conversation Proof` Project and the seeded Sessions'
Project membership, writes build provenance, and writes `run-app.sh`.

The real app, pi runtime, Session Worker, `talk` extension, Conversation
store/snapshot IPC, Questionnaire pipeline, and renderer all run unchanged.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
APP_DIR = Path("/tmp/pocockpit-conv-mock")
AGENT_DIR = Path("/tmp/pi-conv-agent")
STATE_DIR = Path("/tmp/pocockpit-conv-mock-state")
USER_DATA = (
    Path(os.environ.get("XDG_CONFIG_HOME") or (Path(os.environ.get("HOME") or "/home/sandbox") / ".config"))
    / "pocockpit"
)
PROJECT_ID = "p_conv_proof"
PROJECT_NAME = "Conversation Proof"
PROJECT_DIRECTORY = "/work/pocockpit"
PROJECT_BRANCH = "master"
WINDOW_SEED = {"width": 1280, "height": 746}
SEED_SESSIONS = (
    ("conv-demo-empty", "seed-conversation-empty.jsonl"),
    ("conv-questionnaire-session", "seed-conversation-questionnaire.jsonl"),
    ("conv-working-session", "seed-conversation-working.jsonl"),
    ("conv-legacy-session", "seed-conversation-legacy.jsonl"),
)
FOCUSED_SESSION_ID = "conv-demo-empty"
SOURCE_INPUTS = (
    REPO / "src" / "main",
    REPO / "src" / "preload",
    REPO / "src" / "renderer",
    REPO / "src" / "shared",
    REPO / "electron.vite.config.ts",
    REPO / "package.json",
)
CSS_MARKERS = (
    ".conversation-pane",
    ".conversation-composer",
    ".conversation-legacy",
    ".conversation-pending",
    ".conversation-working",
)
JS_MARKERS = (
    "No conversation yet",
    "Legacy transcript",
    "Answer in Questions",
    "Message the agent",
    "Enter queues",
    "Steering sent",
)


def fail(message: str) -> None:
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


def dist_paths() -> list[Path]:
    dist = REPO / "dist"
    if not dist.is_dir():
        fail(f"missing built dist directory {dist}; run `npm run build` before staging")
    paths = sorted(path for path in dist.rglob("*") if path.is_file())
    if not paths:
        fail(f"built dist directory {dist} is empty; run `npm run build` before staging")
    return paths


def newest_source() -> tuple[float, Path]:
    entries: list[tuple[float, Path]] = []
    for root in SOURCE_INPUTS:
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


def newest_dist() -> tuple[float, Path]:
    entries = [(path.stat().st_mtime, path) for path in dist_paths()]
    return max(entries, key=lambda entry: entry[0])


def verify_index_references(index: Path) -> None:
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


def verify_dist_markers(dist: Path) -> None:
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
    missing_css = [marker for marker in CSS_MARKERS if marker not in css_text]
    if missing_css:
        fail(
            f"built CSS is missing Conversation Tab markers {missing_css}; "
            "run `npm run build` before staging"
        )
    js_text = "\n".join(
        path.read_text(encoding="utf-8", errors="replace") for path in js_files
    )
    missing_js = [marker for marker in JS_MARKERS if marker not in js_text]
    if missing_js:
        fail(
            f"built renderer JS is missing Conversation Tab markers {missing_js}; "
            "run `npm run build` before staging"
        )


def validate_build() -> None:
    dist = REPO / "dist"
    index = dist / "renderer" / "index.html"
    if not index.is_file():
        fail(f"missing built renderer {index}; run `npm run build` before staging")
    verify_index_references(index)
    source_mtime, source_path = newest_source()
    dist_mtime, dist_path = newest_dist()
    if source_mtime > dist_mtime:
        fail(
            f"stale build: source input {source_path.relative_to(REPO)} is newer "
            f"({iso_utc(source_mtime)}) than built {dist_path.relative_to(REPO)} "
            f"({iso_utc(dist_mtime)}); run `npm run build` before staging"
        )
    verify_dist_markers(dist)


def dist_hashes(root: Path) -> dict[str, str]:
    if not root.is_dir():
        fail(f"missing dist directory {root}")
    return {
        path.relative_to(root).as_posix(): sha256_file(path)
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


def verify_staged_dist() -> None:
    source_hashes = dist_hashes(REPO / "dist")
    staged_hashes = dist_hashes(APP_DIR / "dist")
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
    print(f"staged dist verified: {len(staged_hashes)} files match source hashes")


def git_provenance() -> dict:
    try:
        head = subprocess.run(
            ["git", "-C", str(REPO), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout.strip()
        status = subprocess.run(
            ["git", "-C", str(REPO), "status", "--porcelain"],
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


def build_provenance() -> dict:
    dist = REPO / "dist"
    dist_files = []
    for path in dist_paths():
        file_stat = path.stat()
        dist_files.append(
            {
                "path": path.relative_to(dist).as_posix(),
                "sha256": sha256_file(path),
                "mtime": file_stat.st_mtime,
                "mtime_utc": iso_utc(file_stat.st_mtime),
            }
        )
    source_mtime, source_path = newest_source()
    dist_mtime, dist_path = newest_dist()
    return {
        "repo": str(REPO),
        "dist_files": dist_files,
        "newest_source": {
            "path": source_path.relative_to(REPO).as_posix(),
            "mtime": source_mtime,
            "mtime_utc": iso_utc(source_mtime),
        },
        "newest_dist": {
            "path": dist_path.relative_to(dist).as_posix(),
            "mtime": dist_mtime,
            "mtime_utc": iso_utc(dist_mtime),
        },
        "git": git_provenance(),
    }


def write_executable(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def resolve_node_modules() -> Path:
    candidates = [
        REPO / "node_modules",
        Path("/work/pocockpit/node_modules"),
        Path("/work/node_modules"),
    ]
    for candidate in candidates:
        if candidate.is_dir():
            return candidate
    raise SystemExit("no usable node_modules directory found")


def stage_app(node_modules: Path) -> None:
    if APP_DIR.exists():
        shutil.rmtree(APP_DIR)
    APP_DIR.mkdir(parents=True)
    shutil.copytree(REPO / "dist", APP_DIR / "dist")
    shutil.copyfile(REPO / "package.json", APP_DIR / "package.json")
    (APP_DIR / "node_modules").symlink_to(node_modules)
    shutil.copyfile(HERE / "mock_llm.py", APP_DIR / "mock_llm.py")


def session_path(session_id: str) -> Path:
    return AGENT_DIR / "sessions" / "proof" / f"seed-{session_id}.jsonl"


def source_session_file(session_id: str) -> Path:
    for known_id, filename in SEED_SESSIONS:
        if known_id == session_id:
            return HERE / filename
    raise KeyError(session_id)


def stage_agent() -> None:
    if AGENT_DIR.exists():
        shutil.rmtree(AGENT_DIR)
    (AGENT_DIR / "sessions" / "proof").mkdir(parents=True)
    shutil.copyfile(HERE / "mock-settings.json", AGENT_DIR / "settings.json")
    shutil.copyfile(HERE / "mock-models.json", AGENT_DIR / "models.json")
    for session_id, _filename in SEED_SESSIONS:
        shutil.copyfile(source_session_file(session_id), session_path(session_id))


def seeded_state() -> dict:
    return {
        "window": dict(WINDOW_SEED),
        "catalog": {
            "version": 4,
            "projects": [
                {
                    "id": PROJECT_ID,
                    "name": PROJECT_NAME,
                    "notes": "",
                    "archived": False,
                    "directory": PROJECT_DIRECTORY,
                    "branch": PROJECT_BRANCH,
                    "initialRepoPaths": [],
                }
            ],
            "sessions": [
                {
                    "id": session_id,
                    "path": str(session_path(session_id)),
                    "archived": False,
                    "projectId": PROJECT_ID,
                }
                for session_id, _filename in SEED_SESSIONS
            ],
            "selectedProjectId": PROJECT_ID,
            "lastWorkingDirectory": PROJECT_DIRECTORY,
            "focusedSessionId": FOCUSED_SESSION_ID,
        },
    }


def write_state() -> None:
    USER_DATA.mkdir(parents=True, exist_ok=True)
    state_path = USER_DATA / "state.json"
    state_path.write_text(json.dumps(seeded_state(), indent=2) + "\n", encoding="utf-8")
    print("state.json:", state_path)


def stage_wrapper(node_modules: Path) -> None:
    wrapper = APP_DIR / "run-app.sh"
    electron = node_modules / "electron" / "dist" / "electron"
    script = f"""#!/bin/sh
export PI_CODING_AGENT_DIR="{AGENT_DIR}"
export PI_OFFLINE=1
exec "{electron}" "{APP_DIR}" --ozone-platform=wayland --force-renderer-accessibility "$@"
"""
    write_executable(wrapper, script)


def reset_runtime() -> None:
    for path in (USER_DATA, APP_DIR, AGENT_DIR, STATE_DIR):
        if path.exists():
            shutil.rmtree(path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset-state", action="store_true")
    args = parser.parse_args()
    validate_build()
    node_modules = resolve_node_modules()
    if args.reset_state:
        reset_runtime()
    stage_app(node_modules)
    verify_staged_dist()
    stage_agent()
    stage_wrapper(node_modules)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if args.reset_state or not (USER_DATA / "state.json").exists():
        write_state()
    provenance = build_provenance()
    provenance["staged_dist_matches_source"] = True
    build_info_path = APP_DIR / "build-info.json"
    build_info_path.write_text(
        json.dumps(provenance, indent=2) + "\n", encoding="utf-8"
    )
    print("build-info:", build_info_path)
    print(json.dumps(provenance, indent=2))
    print("staged app:", APP_DIR)
    print("electron:", node_modules / "electron" / "dist" / "electron")
    print("agent dir:", AGENT_DIR)
    print("state dir:", STATE_DIR)
    print("user data:", USER_DATA)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
