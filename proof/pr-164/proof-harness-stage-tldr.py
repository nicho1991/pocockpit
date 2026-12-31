#!/usr/bin/env python3
"""Stage the Pocockpit Project TLDR live proof inside the KDE Sandbox."""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

WORKTREE = Path("/work/pocockpit/.worktrees/indigo-oslo-finch")
NODE_MODULES = Path("/work/pocockpit/node_modules")
APP_DIR = Path("/tmp/pocockpit-tldr")
AGENT_DIR = Path("/tmp/pi-tldr/agent")
STATE_DIR = Path("/tmp/pocockpit-tldr-state")
PROJECT_DIR = Path("/tmp/tldr-project")
USER_DATA = Path(os.environ.get("XDG_CONFIG_HOME", "/home/sandbox/.config")) / "pocockpit"
OUT = Path("/out/stage")

PRIOR = (
    "Ledger migration moves settlement entries onto the old posting table. Validation of the "
    "staging backfill runs slowly and the cutover plan is still being drafted."
)


def write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def session_file(path: Path, session_id: str, name: str, prompt: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    entries = [
        {
            "type": "session",
            "version": 3,
            "id": session_id,
            "timestamp": "2026-12-27T18:00:00.000Z",
            "cwd": str(PROJECT_DIR),
        },
        {
            "type": "session_info",
            "id": "e1",
            "parentId": None,
            "timestamp": "2026-12-27T18:00:00.000Z",
            "name": name,
        },
        {
            "type": "message",
            "id": "e2",
            "parentId": "e1",
            "timestamp": "2026-12-27T18:00:00.000Z",
            "message": {
                "role": "user",
                "content": [{"type": "text", "text": prompt}],
                "timestamp": 1766858400000,
            },
        },
    ]
    path.write_text("\n".join(json.dumps(e) for e in entries) + "\n", encoding="utf-8")


def main() -> int:
    if APP_DIR.exists():
        shutil.rmtree(APP_DIR)
    APP_DIR.mkdir(parents=True)
    shutil.copytree(WORKTREE / "dist", APP_DIR / "dist")
    shutil.copyfile(WORKTREE / "package.json", APP_DIR / "package.json")
    (APP_DIR / "node_modules").symlink_to(NODE_MODULES)

    PROJECT_DIR.mkdir(parents=True, exist_ok=True)
    (PROJECT_DIR / "README.md").write_text("Sandbox proof Project directory.\n", encoding="utf-8")

    if AGENT_DIR.exists():
        shutil.rmtree(AGENT_DIR)
    (AGENT_DIR / "sessions" / "tldr").mkdir(parents=True)
    write_json(
        AGENT_DIR / "settings.json",
        {"defaultProvider": "mock", "defaultModel": "mock-1", "defaultThinkingLevel": "off"},
    )
    write_json(
        AGENT_DIR / "models.json",
        {
            "$schema": "https://pi.dev/schemas/models.schema.json",
            "providers": {
                "mock": {
                    "baseUrl": "http://127.0.0.1:8898/v1",
                    "api": "openai-completions",
                    "apiKey": "pocockpit-mock",
                    "models": [
                        {
                            "id": "mock-1",
                            "name": "Pocockpit Mock 1",
                            "input": ["text"],
                            "reasoning": False,
                        }
                    ],
                }
            },
        },
    )
    payout_session = AGENT_DIR / "sessions" / "tldr" / "tldr-payout.jsonl"
    ledger_session = AGENT_DIR / "sessions" / "tldr" / "tldr-ledger.jsonl"
    session_file(payout_session, "tldr-payout-session", "Payout planning Session", "Kick off the Payout reconciliation Project.")
    session_file(ledger_session, "tldr-ledger-session", "Ledger planning Session", "Kick off the Ledger migration Project.")

    catalog = {
        "version": 4,
        "projects": [
            {
                "id": "p_payout",
                "name": "Payout reconciliation",
                "notes": "Pocockpit Project used for the live Project TLDR proof.",
                "archived": False,
                "directory": str(PROJECT_DIR),
                "branch": "feat/tldr-proof",
                "initialRepoPaths": [],
            },
            {
                "id": "p_ledger",
                "name": "Ledger migration",
                "notes": "Pocockpit Project with a stored TLDR used for the live proof.",
                "archived": False,
                "directory": str(PROJECT_DIR),
                "branch": "feat/tldr-proof",
                "initialRepoPaths": [],
                "tldr": {"paragraph": PRIOR, "lastAttempt": "succeeded"},
            },
        ],
        "sessions": [
            {
                "id": "tldr-payout-session",
                "path": str(payout_session),
                "archived": False,
                "projectId": "p_payout",
            },
            {
                "id": "tldr-ledger-session",
                "path": str(ledger_session),
                "archived": False,
                "projectId": "p_ledger",
            },
        ],
        "selectedProjectId": "p_payout",
    }
    write_json(USER_DATA / "state.json", {"catalog": catalog})

    STATE_DIR.mkdir(parents=True, exist_ok=True)
    write_json(STATE_DIR / "control.json", {"writer": "ok", "writerDelaySeconds": 0})

    wrapper = APP_DIR / "run-app.sh"
    wrapper.write_text(
        f"""#!/bin/sh
export PI_CODING_AGENT_DIR="{AGENT_DIR}"
export PI_OFFLINE=1
export PATH="/work/pocockpit/node_modules/.bin:$PATH"
exec "{NODE_MODULES}/electron/dist/electron" "{APP_DIR}" --ozone-platform=wayland "$@"
""",
        encoding="utf-8",
    )
    wrapper.chmod(0o755)
    print("staged", APP_DIR, AGENT_DIR, USER_DATA, STATE_DIR, PROJECT_DIR)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
