#!/usr/bin/env python3
"""Fake `kde-harness` CLI for the Pocockpit Sandbox UI proof double.

Pocockpit resolves its Harness at `<appPath>/tools/kde-sandbox/kde-harness` and
spawns it for `start`/`stop` and for Session Sandbox action tools. The staged
app copy used by the proof places this script at that path, so the real
coordinator, observer, and agent tools drive a mock container backend instead of
nested rootless Podman (the outer KDE Sandbox already owns Podman on the host).

State lives under `$POCOCKPIT_MOCK_ROOT` (containers and mode) plus the same
runtime directories and Outbox layout the real Harness uses.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path

MOCK_ROOT = Path(os.environ.get("POCOCKPIT_MOCK_ROOT") or "/tmp/pocockpit-mock-state")
CONTAINERS = MOCK_ROOT / "containers"
LOG = MOCK_ROOT / "mock-log.jsonl"
PREFIX = "kde-sandbox-"
DEFAULT_SIZE = "1280x800"


def runtime_base() -> Path:
    return Path(os.environ.get("XDG_RUNTIME_DIR") or "/tmp") / "kde-sandbox"


def home_dir() -> Path:
    return Path(os.environ.get("HOME") or "/tmp")


def log(entry: dict) -> None:
    try:
        MOCK_ROOT.mkdir(parents=True, exist_ok=True)
        entry = dict(entry)
        entry["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        entry["tool"] = "kde-harness"
        with LOG.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
    except OSError:
        pass


def read_mode() -> dict:
    try:
        return json.loads((MOCK_ROOT / "mode.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def parse_name(argv: list[str]) -> tuple[str | None, list[str]]:
    name = None
    rest: list[str] = []
    index = 0
    while index < len(argv):
        token = argv[index]
        if token == "--name" and index + 1 < len(argv):
            name = argv[index + 1]
            index += 2
            continue
        if token.startswith("--name="):
            name = token.split("=", 1)[1]
            index += 1
            continue
        rest.append(token)
        index += 1
    return name, rest


def option_value(rest: list[str], flag: str) -> str | None:
    for index, token in enumerate(rest):
        if token == flag and index + 1 < len(rest):
            return rest[index + 1]
        if token.startswith(f"{flag}="):
            return token.split("=", 1)[1]
    return None


def container_id(name: str) -> str:
    return hashlib.sha256(f"pocockpit-mock-{name}-{time.time_ns()}".encode()).hexdigest()


def write_runtime(name: str, repo: str, outbox: str, size: str, created: str) -> None:
    runtime = runtime_base() / name
    runtime.mkdir(parents=True, exist_ok=True)
    (runtime / "nested-ready.json").write_text(
        json.dumps({"ready": True, "sandbox": name, "size": size}) + "\n", encoding="utf-8"
    )
    (runtime / "state.json").write_text(
        json.dumps({"repo": repo, "outbox": outbox, "size": size, "created_at": created}) + "\n",
        encoding="utf-8",
    )


def read_container(name: str) -> dict | None:
    path = CONTAINERS / f"{name}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def next_screenshot_path(outbox: Path) -> Path:
    index = 1
    while (outbox / f"screenshot-{index}.png").exists():
        index += 1
    return outbox / f"screenshot-{index}.png"


def copy_screenshot(target: Path) -> int:
    template = MOCK_ROOT / "screenshot-template.png"
    if not template.is_file():
        sys.stderr.write(f"mock screenshot template is missing: {template}\n")
        return 1
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(template, target)
    return 0


def cmd_start(name: str, rest: list[str], mode: dict) -> int:
    repo = option_value(rest, "--repo") or ""
    outbox = option_value(rest, "--out") or str(home_dir() / ".cache" / "kde-sandbox" / name / "out")
    size = option_value(rest, "--size") or DEFAULT_SIZE
    delay = float(mode.get("startDelaySeconds", 1.0))
    building = bool(mode.get("startBuilding", False))
    if building:
        time.sleep(min(0.4, delay / 2))
        sys.stderr.write("Building image kde-sandbox:43 (mock)\n")
        sys.stderr.flush()
    remaining = max(0.0, delay - (0.4 if building else 0.0))
    if remaining > 0:
        time.sleep(remaining)
    Path(outbox).mkdir(parents=True, exist_ok=True)
    created = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    CONTAINERS.mkdir(parents=True, exist_ok=True)
    record = {
        "name": name,
        "id": container_id(name),
        "state": "running",
        "created": created,
        "repo": repo,
        "outbox": outbox,
        "size": size,
    }
    (CONTAINERS / f"{name}.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    write_runtime(name, repo, outbox, size, created)
    print(f"Sandbox: {name}")
    print(f"Container: {PREFIX}{name} (mock {record['id'][:12]})")
    print(f"Repo Mount: {repo or '(none)'}")
    print(f"Outbox: {outbox}")
    print("Status: started (mock)")
    return 0


def cmd_stop(name: str) -> int:
    removed = False
    path = CONTAINERS / f"{name}.json"
    if path.is_file():
        path.unlink()
        removed = True
    runtime = runtime_base() / name
    if runtime.exists():
        shutil.rmtree(runtime, ignore_errors=True)
        removed = True
    print(f"Stopped Sandbox {name}" if removed else f"Sandbox {name}: nothing to stop")
    return 0


def cmd_screenshot(name: str, rest: list[str]) -> int:
    container = read_container(name)
    if container is None or container.get("state") != "running":
        sys.stderr.write(f"Sandbox '{name}' is not running\n")
        return 1
    outbox = Path(container["outbox"])
    if rest:
        target = Path(rest[0])
    else:
        target = next_screenshot_path(outbox)
    code = copy_screenshot(target)
    if code != 0:
        return code
    print(str(target))
    return 0


def main(argv: list[str]) -> int:
    if not argv:
        sys.stderr.write("usage: kde-harness <start|stop|launch|screenshot|...> [--name <slug>]\n")
        return 1
    command = argv[0]
    name, rest = parse_name(argv[1:])
    if name is None:
        name = os.environ.get("KDE_SANDBOX_NAME")
    mode = read_mode()
    log({"argv": argv, "resolvedName": name, "mode": mode})
    if command in ("-h", "--help", "help"):
        print("kde-harness mock: start|stop|list|launch|screenshot|windows|run|type|key|click")
        return 0
    if command == "start":
        if not name:
            sys.stderr.write("start: --name is required\n")
            return 1
        return cmd_start(name, rest, mode)
    if command == "stop":
        if not name:
            sys.stderr.write("stop: --name is required\n")
            return 1
        return cmd_stop(name)
    if command == "screenshot":
        if not name:
            sys.stderr.write("screenshot: --name is required\n")
            return 1
        return cmd_screenshot(name, rest)
    if command == "list":
        names = [p.stem for p in sorted(CONTAINERS.glob("*.json"))] if CONTAINERS.is_dir() else []
        if not names:
            print("No Sandboxes.")
        for slug in names:
            print(f"{slug}\t(mock)")
        return 0
    if command == "launch":
        if rest and rest[0] == "--":
            rest = rest[1:]
        app = rest[0] if rest else "app"
        pid = 4242
        print(
            json.dumps(
                {
                    "sandbox": name,
                    "pid": pid,
                    "window": {
                        "title": f"{app} (mock)",
                        "app_id": app,
                        "rect": {"x": 40, "y": 40, "width": 480, "height": 320},
                        "pid": pid,
                    },
                    "log_path": str(
                        home_dir() / ".cache" / "kde-sandbox" / str(name) / "logs" / "launch-1.log"
                    ),
                }
            )
        )
        return 0
    if command == "windows":
        print(json.dumps([{"title": "", "app_id": "plasmashell", "rect": {"x": 0, "y": 0, "width": 1280, "height": 800}, "pid": 100}]))
        return 0
    if command in ("run", "type", "key", "click", "doubleclick", "drag", "scroll"):
        print(f"mock {command} ok")
        return 0
    sys.stderr.write(f"fake kde-harness: unsupported command {command}\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
