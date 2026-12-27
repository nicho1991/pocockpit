#!/usr/bin/env python3
"""Stage the mock-backend proof workspace inside an outer KDE Sandbox.

Run inside the outer Sandbox through `kde-harness run`:

  kde-harness run --name <outer> -- python3 \
    /work/tools/kde-sandbox/proofs/sandbox-ui-mock/stage_mock.py

It builds a throwaway copy of the built Pocockpit app at `/tmp/pocockpit-mock`
whose `<appPath>/tools/kde-sandbox/kde-harness` is the fake Harness, installs
the fake `podman` first on `PATH`, writes the scripted mock-model agent dir,
and emits `run-app.sh` so `kde-harness launch` starts Electron with the mock
environment (exec keeps the wrapper pid as the Electron window pid).
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP_DIR = Path("/tmp/pocockpit-mock")
MOCK_BIN = Path("/tmp/mock-bin")
MOCK_ROOT = Path("/tmp/pocockpit-mock-state")
AGENT_DIR = Path("/tmp/pi-mock/agent")
WORK = Path("/work")


def copy_executable(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(target.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def write_executable(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(0o755)


def stage_app() -> None:
    if APP_DIR.exists():
        shutil.rmtree(APP_DIR)
    APP_DIR.mkdir(parents=True)
    shutil.copytree(WORK / "dist", APP_DIR / "dist")
    shutil.copyfile(WORK / "package.json", APP_DIR / "package.json")
    node_modules = APP_DIR / "node_modules"
    if not node_modules.exists():
        node_modules.symlink_to(WORK / "node_modules")
    copy_executable(
        HERE / "fake-kde-harness.py", APP_DIR / "tools" / "kde-sandbox" / "kde-harness"
    )
    shutil.copyfile(HERE / "mock_llm.py", APP_DIR / "mock_llm.py")


def stage_podman() -> None:
    copy_executable(HERE / "fake-podman.py", MOCK_BIN / "podman")


def stage_agent() -> None:
    if AGENT_DIR.exists():
        shutil.rmtree(AGENT_DIR)
    (AGENT_DIR / "sessions" / "seed").mkdir(parents=True)
    shutil.copyfile(HERE / "mock-settings.json", AGENT_DIR / "settings.json")
    shutil.copyfile(HERE / "mock-models.json", AGENT_DIR / "models.json")
    shutil.copyfile(HERE / "seed-session.jsonl", AGENT_DIR / "sessions" / "seed" / "seed-session-88.jsonl")


def stage_mock_root() -> None:
    (MOCK_ROOT / "containers").mkdir(parents=True, exist_ok=True)
    mode_path = MOCK_ROOT / "mode.json"
    if not mode_path.exists():
        mode_path.write_text(
            json.dumps({"podmanFailure": None, "startDelaySeconds": 1.0, "startBuilding": False}, indent=2)
            + "\n",
            encoding="utf-8",
        )
    template = MOCK_ROOT / "screenshot-template.png"
    for candidate in (Path("/out/mock-screenshot-template.png"), Path("/out/screenshot-template.png")):
        if candidate.is_file():
            shutil.copyfile(candidate, template)
            break


def stage_wrapper() -> None:
    wrapper = APP_DIR / "run-app.sh"
    script = f"""#!/bin/sh
# Re-exec under a private mount namespace to hide the DRM render node for the
# missing-DRM presentation proof. Electron needs the render node while it creates
# its Wayland window, so the tmpfs over /dev/dri is mounted after a short delay in
# the same namespace; the next observer poll then sees the render node missing.
if [ "${{MOCK_HIDE_DRM:-}}" = "1" ] && [ "${{MOCK_HIDE_DRM_ACTIVE:-}}" != "1" ]; then
  export MOCK_HIDE_DRM_ACTIVE=1
  exec unshare -rm sh -c '
    ( sleep "${{MOCK_HIDE_DRM_DELAY:-5}}"; mount -t tmpfs tmpfs /dev/dri ) &
    exec "$0" "$@"
  ' "$0" "$@"
fi
export PATH="{MOCK_BIN}:$PATH"
export POCOCKPIT_MOCK_ROOT="{MOCK_ROOT}"
export PI_CODING_AGENT_DIR="{AGENT_DIR}"
export PI_OFFLINE=1
# Root inside the private user namespace (DRM-hide mode) needs --no-sandbox for Chromium.
EXTRA=""
if [ "${{MOCK_HIDE_DRM_ACTIVE:-}}" = "1" ]; then EXTRA="--no-sandbox"; fi
exec "{WORK}/node_modules/electron/dist/electron" "{APP_DIR}" --ozone-platform=wayland $EXTRA "$@"
"""
    write_executable(wrapper, script)


def main() -> int:
    stage_app()
    stage_podman()
    stage_agent()
    stage_mock_root()
    stage_wrapper()
    print("staged app:", APP_DIR)
    print("mock podman:", MOCK_BIN / "podman")
    print("mock root:", MOCK_ROOT)
    print("agent dir:", AGENT_DIR)
    if not (MOCK_ROOT / "screenshot-template.png").is_file():
        print("NOTE: no screenshot template found; copy a PNG to /out/mock-screenshot-template.png and rerun", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
