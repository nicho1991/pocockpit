#!/usr/bin/env python3
"""Fake `podman` shim for the Pocockpit Sandbox UI proof double.

Pocockpit observes Sandboxes by running `podman ps`/`podman inspect` and reading
runtime files under `$XDG_RUNTIME_DIR/kde-sandbox/<name>/`. This shim serves the
inventory from `$POCOCKPIT_MOCK_ROOT/containers/*.json` so the real app, the real
observer and the real Session tools run unchanged through their normal CLI seam.

The shim is only ever placed first on `PATH` inside the throwaway proof Sandbox.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

MOCK_ROOT = Path(os.environ.get("POCOCKPIT_MOCK_ROOT") or "/tmp/pocockpit-mock-state")
CONTAINERS = MOCK_ROOT / "containers"
LOG = MOCK_ROOT / "mock-log.jsonl"
PREFIX = "kde-sandbox-"


def log(entry: dict) -> None:
    try:
        MOCK_ROOT.mkdir(parents=True, exist_ok=True)
        entry = dict(entry)
        entry["at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        entry["tool"] = "podman"
        with LOG.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry) + "\n")
    except OSError:
        pass


def read_mode() -> dict:
    try:
        return json.loads((MOCK_ROOT / "mode.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def container_payload(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    name = data["name"]
    labels = {
        "org.kde-sandbox.managed-by": "kde-harness",
        "org.kde-sandbox.sandbox-name": name,
        "org.kde-sandbox.repo": data.get("repo") or "",
        "org.kde-sandbox.outbox": data.get("outbox") or "",
        "org.kde-sandbox.size": data.get("size") or "1280x800",
    }
    mounts = []
    if data.get("repo"):
        mounts.append({"Destination": "/work", "Source": data["repo"]})
    if data.get("outbox"):
        mounts.append({"Destination": "/out", "Source": data["outbox"]})
    return {
        "Id": data["id"],
        "Name": f"/{PREFIX}{name}",
        "State": {"Status": data.get("state", "running")},
        "Created": data.get("created", ""),
        "Config": {"Labels": labels},
        "Mounts": mounts,
    }


def main(argv: list[str]) -> int:
    failure = read_mode().get("podmanFailure")
    log({"argv": argv, "podmanFailure": failure})
    if failure:
        sys.stderr.write(f"{failure}\n")
        return 125
    if not argv:
        sys.stderr.write("fake podman: missing command\n")
        return 1
    command = argv[0]
    if command == "--version":
        print("podman version 5.0.0-mock")
        return 0
    if command == "ps":
        names = [f"{PREFIX}{path.stem}" for path in sorted(CONTAINERS.glob("*.json"))] if CONTAINERS.is_dir() else []
        if names:
            print("\n".join(names))
        return 0
    if command == "inspect":
        payload = []
        for raw in argv[1:]:
            slug = raw[len(PREFIX):] if raw.startswith(PREFIX) else raw
            path = CONTAINERS / f"{slug}.json"
            if not path.is_file():
                sys.stderr.write(f"Error: no such object: {raw}\n")
                return 125
            payload.append(container_payload(path))
        print(json.dumps(payload))
        return 0
    sys.stderr.write(f"fake podman: unsupported command {command}\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
