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
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
KDE_SANDBOX_DIR = HERE.parents[1]
if str(KDE_SANDBOX_DIR) not in sys.path:
    sys.path.insert(0, str(KDE_SANDBOX_DIR))

from kde_sandbox import proof_staging

APP_DIR = Path("/tmp/pocockpit-conv-mock")
AGENT_DIR = Path("/tmp/pi-conv-agent")
STATE_DIR = Path("/tmp/pocockpit-conv-mock-state")
USER_DATA = proof_staging.resolve_user_data_dir()
PROJECT_ID = "p_conv_proof"
PROJECT_NAME = "Conversation Proof"
PROJECT_DIRECTORY = proof_staging.resolve_project_directory(REPO)
PROJECT_BRANCH = proof_staging.resolve_project_branch(REPO)
WINDOW_SEED = proof_staging.resolve_window_seed()
SEED_SESSIONS = (
    ("conv-demo-empty", "seed-conversation-empty.jsonl"),
    ("conv-questionnaire-session", "seed-conversation-questionnaire.jsonl"),
    ("conv-working-session", "seed-conversation-working.jsonl"),
    ("conv-legacy-session", "seed-conversation-legacy.jsonl"),
)
FOCUSED_SESSION_ID = "conv-demo-empty"
SESSION_IDS = tuple(session_id for session_id, _filename in SEED_SESSIONS)
SOURCE_INPUTS = proof_staging.default_source_inputs(REPO)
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
    "Answer in Feedback",
    "Message the agent",
    "Enter queues",
    "Steering sent",
)
PROOF_LABEL = "Conversation Tab"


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
    state = seeded_state()
    proof_staging.verify_state_markers(
        state,
        project_id=PROJECT_ID,
        session_ids=SESSION_IDS,
        focused_session_id=FOCUSED_SESSION_ID,
    )
    USER_DATA.mkdir(parents=True, exist_ok=True)
    state_path = USER_DATA / "state.json"
    state_path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    print("state.json:", state_path)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset-state", action="store_true")
    args = parser.parse_args()
    staged = proof_staging.stage_fixture(
        repo=REPO,
        fixture_dir=HERE,
        app_dir=APP_DIR,
        agent_dir=AGENT_DIR,
        state_dir=STATE_DIR,
        user_data=USER_DATA,
        source_inputs=SOURCE_INPUTS,
        css_markers=CSS_MARKERS,
        js_markers=JS_MARKERS,
        label=PROOF_LABEL,
        stage_agent=stage_agent,
        write_state=write_state,
        reset_state=args.reset_state,
    )
    node_modules = staged["node_modules"]
    provenance = staged["provenance"]
    build_info_path = staged["build_info_path"]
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
