#!/usr/bin/env python3
"""Stage the Questionnaire UI live-proof app inside an outer KDE Sandbox.

Run from the worktree through `kde-harness run -- python3 .../stage_proof.py`.
Validates that the built dist is present, fresh, and contains the Questionnaire
markers, copies the built dist to `/tmp/pocockpit-q-mock`, points node_modules
at the host checkout's installed modules, writes a scratch pi agent dir with the
scripted mock model and seeded Session, writes build provenance, and writes
`run-app.sh`.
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

APP_DIR = Path("/tmp/pocockpit-q-mock")
AGENT_DIR = Path("/tmp/pi-q-agent")
STATE_DIR = Path("/tmp/pocockpit-q-mock-state")
USER_DATA = proof_staging.resolve_user_data_dir()
SOURCE_INPUTS = proof_staging.default_source_inputs(REPO)
CSS_MARKERS = (
    ".questionnaire-detail",
    ".questionnaire-question",
    ".questionnaire-recommendation",
    ".questionnaire-status",
)
JS_MARKERS = (
    "Pending Questionnaire",
    "Leave blank to skip this question",
    "Use recommendation",
)
PROOF_LABEL = "Questionnaire"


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
        extra_wrapper_args=(),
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
