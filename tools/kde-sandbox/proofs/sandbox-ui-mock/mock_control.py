#!/usr/bin/env python3
"""Control and inspect the mock backend state from inside the outer Sandbox.

Examples (run through `kde-harness run --name <outer> -- python3 ...`):

  mock_control.py mode --start-delay 8 --start-building 1
  mock_control.py mode --podman-failure "Podman is not installed."
  mock_control.py mode --clear-podman-failure
  mock_control.py seed demo --state running
  mock_control.py set-state demo exited
  mock_control.py snapshot
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import time
from pathlib import Path

MOCK_ROOT = Path(os.environ.get("POCOCKPIT_MOCK_ROOT") or "/tmp/pocockpit-mock-state")
CONTAINERS = MOCK_ROOT / "containers"
MODE = MOCK_ROOT / "mode.json"


def read_mode() -> dict:
    try:
        return json.loads(MODE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def write_mode(mode: dict) -> None:
    MOCK_ROOT.mkdir(parents=True, exist_ok=True)
    MODE.write_text(json.dumps(mode, indent=2) + "\n", encoding="utf-8")


def runtime_base() -> Path:
    return Path(os.environ.get("XDG_RUNTIME_DIR") or "/tmp") / "kde-sandbox"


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


def cmd_mode(args: argparse.Namespace) -> int:
    mode = read_mode()
    if args.start_delay is not None:
        mode["startDelaySeconds"] = args.start_delay
    if args.start_building is not None:
        mode["startBuilding"] = args.start_building == "1"
    if args.podman_failure is not None:
        mode["podmanFailure"] = args.podman_failure
    if args.clear_podman_failure:
        mode["podmanFailure"] = None
    write_mode(mode)
    print(json.dumps(mode))
    return 0


def cmd_seed(args: argparse.Namespace) -> int:
    home = Path(os.environ.get("HOME") or "/tmp")
    outbox = str(home / ".cache" / "kde-sandbox" / args.name / "out")
    repo = args.repo
    size = "1280x800"
    created = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    CONTAINERS.mkdir(parents=True, exist_ok=True)
    record = {
        "name": args.name,
        "id": hashlib.sha256(f"pocockpit-mock-{args.name}-{time.time_ns()}".encode()).hexdigest(),
        "state": args.state,
        "created": created,
        "repo": repo,
        "outbox": outbox,
        "size": size,
    }
    (CONTAINERS / f"{args.name}.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    Path(outbox).mkdir(parents=True, exist_ok=True)
    write_runtime(args.name, repo, outbox, size, created)
    print(json.dumps(record))
    return 0


def cmd_set_state(args: argparse.Namespace) -> int:
    path = CONTAINERS / f"{args.name}.json"
    if not path.is_file():
        print(f"no mock container {args.name}", flush=True)
        return 1
    record = json.loads(path.read_text(encoding="utf-8"))
    record["state"] = args.state
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(record))
    return 0


def cmd_snapshot(_: argparse.Namespace) -> int:
    containers = []
    if CONTAINERS.is_dir():
        for path in sorted(CONTAINERS.glob("*.json")):
            containers.append(json.loads(path.read_text(encoding="utf-8")))
    runtime_root = runtime_base()
    runtimes = {}
    if runtime_root.is_dir():
        for entry in sorted(runtime_root.iterdir()):
            if entry.is_dir():
                files = {}
                for child in sorted(entry.iterdir()):
                    if child.is_file() and child.suffix == ".json":
                        files[child.name] = json.loads(child.read_text(encoding="utf-8"))
                runtimes[entry.name] = files
    print(json.dumps({"mode": read_mode(), "containers": containers, "runtimes": runtimes}, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    mode = sub.add_parser("mode")
    mode.add_argument("--start-delay", type=float)
    mode.add_argument("--start-building", choices=["0", "1"])
    mode.add_argument("--podman-failure")
    mode.add_argument("--clear-podman-failure", action="store_true")
    mode.set_defaults(func=cmd_mode)
    seed = sub.add_parser("seed")
    seed.add_argument("name")
    seed.add_argument("--repo", default="/work")
    seed.add_argument("--state", default="running")
    seed.set_defaults(func=cmd_seed)
    state = sub.add_parser("set-state")
    state.add_argument("name")
    state.add_argument("state", choices=["running", "exited"])
    state.set_defaults(func=cmd_set_state)
    snapshot = sub.add_parser("snapshot")
    snapshot.set_defaults(func=cmd_snapshot)
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
