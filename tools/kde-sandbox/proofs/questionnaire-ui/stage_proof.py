#!/usr/bin/env python3
"""Stage the Questionnaire UI live-proof app inside an outer KDE Sandbox.

Run from the worktree through `kde-harness run -- python3 .../stage_proof.py`.
Copies the built dist to `/tmp/pocockpit-q-mock`, points node_modules at the
host checkout's installed modules, writes a scratch pi agent dir with the
scripted mock model and seeded Session, and writes `run-app.sh`.
"""

from __future__ import annotations

import argparse
import os
import shutil
import stat
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
APP_DIR = Path("/tmp/pocockpit-q-mock")
AGENT_DIR = Path("/tmp/pi-q-agent")
STATE_DIR = Path("/tmp/pocockpit-q-mock-state")
USER_DATA = Path(os.environ.get("XDG_CONFIG_HOME") or (Path(os.environ.get("HOME") or "/home/sandbox") / ".config")) / "pocockpit"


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


def stage_agent() -> None:
    if AGENT_DIR.exists():
        shutil.rmtree(AGENT_DIR)
    (AGENT_DIR / "sessions" / "seed").mkdir(parents=True)
    shutil.copyfile(HERE / "mock-settings.json", AGENT_DIR / "settings.json")
    shutil.copyfile(HERE / "mock-models.json", AGENT_DIR / "models.json")
    shutil.copyfile(
        HERE / "seed-session.jsonl",
        AGENT_DIR / "sessions" / "seed" / "seed-session-questionnaire.jsonl",
    )


def stage_wrapper(node_modules: Path) -> None:
    wrapper = APP_DIR / "run-app.sh"
    electron = node_modules / "electron" / "dist" / "electron"
    script = f"""#!/bin/sh
export PI_CODING_AGENT_DIR="{AGENT_DIR}"
export PI_OFFLINE=1
exec "{electron}" "{APP_DIR}" --ozone-platform=wayland "$@"
"""
    write_executable(wrapper, script)


def reset_state() -> None:
    if USER_DATA.exists():
        shutil.rmtree(USER_DATA)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset-state", action="store_true")
    args = parser.parse_args()
    node_modules = resolve_node_modules()
    stage_app(node_modules)
    stage_agent()
    stage_wrapper(node_modules)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if args.reset_state:
        reset_state()
    print("staged app:", APP_DIR)
    print("electron:", node_modules / "electron" / "dist" / "electron")
    print("agent dir:", AGENT_DIR)
    print("state dir:", STATE_DIR)
    print("user data:", USER_DATA)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
