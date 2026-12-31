#!/bin/bash
# Seed the Footprint proof fixtures inside the outer KDE Sandbox.
# Runs as uid 1000; writes only to Sandbox HOME, Sandbox /tmp, and Sandbox /run/user/1000.
set -euo pipefail
export HOME=/home/sandbox
STATE_DIR="$HOME/.config/pocockpit"

rm -rf "$STATE_DIR" "$HOME/.pi" "/tmp/proof-repo" "$HOME/.cache/kde-sandbox" "$HOME/workspace/proof"
rm -rf /tmp/pocockpit-agent-proof-* /tmp/jiti /tmp/pi-subagents-uid-1000 /tmp/pi-bash-*.log /run/user/1000/pocockpit-sandbox-snapshots

mkdir -p "$STATE_DIR" \
  "$HOME/.pi/agent/sessions/seed" \
  "$HOME/.cache/kde-sandbox/footprint-proof/out" \
  "$HOME/.cache/kde-sandbox/stale-proof-box/out" \
  "$HOME/workspace/proof" \
  /tmp/jiti \
  /tmp/pi-subagents-uid-1000 \
  /run/user/1000/pocockpit-sandbox-snapshots

# App data group extras: app-owned config dir with a non-state file.
head -c 3072 /dev/zero > "$STATE_DIR/cache.bin"

# Pi agent dir: settings/models + one seeded Session transcript (discovered by pi).
cat > "$HOME/.pi/agent/sessions/seed/seed-session-footprint.jsonl" <<'EOF'
{"type":"session","version":3,"id":"seed-session-footprint","timestamp":"2026-12-31T17:00:00.000Z","cwd":"/tmp/proof-repo"}
{"type":"session_info","id":"seed-f1","parentId":null,"timestamp":"2026-12-31T17:00:00.000Z","name":"Footprint Proof Session"}
{"type":"message","id":"seed-f2","parentId":"seed-f1","timestamp":"2026-12-31T17:00:00.000Z","message":{"role":"user","content":[{"type":"text","text":"Seeded session for the live Settings + Footprint proof."}],"timestamp":1767110400000}}
EOF
cp /work/tools/kde-sandbox/proofs/questionnaire-ui/mock-settings.json "$HOME/.pi/agent/settings.json"
cp /work/tools/kde-sandbox/proofs/questionnaire-ui/mock-models.json "$HOME/.pi/agent/models.json"

cat > "$STATE_DIR/state.json" <<'EOF'
{
  "window": { "width": 1220, "height": 700 },
  "catalog": {
    "version": 4,
    "projects": [
      {
        "id": "proof-project",
        "name": "Footprint Proof",
        "archived": false,
        "notes": "",
        "directory": "/tmp/proof-repo",
        "branch": "feature/proof",
        "initialRepoPaths": []
      }
    ],
    "sessions": [
      {
        "id": "seed-session-footprint",
        "path": "/home/sandbox/.pi/agent/sessions/seed/seed-session-footprint.jsonl",
        "archived": false,
        "projectId": "proof-project"
      }
    ],
    "selectedProjectId": "proof-project",
    "focusedSessionId": "seed-session-footprint",
    "lastWorkingDirectory": "/tmp/proof-repo"
  },
  "attachments": {
    "sessions": {
      "seed-session-footprint": {
        "artifacts": [],
        "sandboxName": "footprint-proof"
      }
    }
  }
}
EOF

# Repos group fixture: one git repo with a Project Branch, an unmerged branch,
# a merged branch checked out in a linked worktree, and an orphan .worktrees dir.
git init -q -b master "/tmp/proof-repo"
cd "/tmp/proof-repo"
git config user.email proof@pocockpit.test
git config user.name "Proof Fixture"
printf 'Proof fixture repo\n' > README.md
git add README.md
git commit -qm "Initial commit"
git branch feature/proof
git checkout -qb wip-proof
printf 'unmerged work\n' > wip.txt
git add wip.txt
git commit -qm "WIP unmerged branch"
git checkout -q master
git checkout -qb merged-proof
printf 'merged work\n' > merged.txt
git add merged.txt
git commit -qm "Merged branch work"
git checkout -q master
git merge -q --no-ff merged-proof -m "Merge merged-proof into master"
git worktree add -q .worktrees/merged-wt merged-proof
mkdir -p .worktrees/orphan-wt
head -c 51200 /dev/zero > .worktrees/orphan-wt/orphan-artifact.bin

# Sandboxes group fixture: the live Sandbox-name outbox dir (attached -> info/Kept),
# an orphan outbox dir (safe/Orphan), and stopped-sandbox runtime snapshots (report-only).
head -c 2048 /dev/zero > "$HOME/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt"
head -c 8192 /dev/zero > "$HOME/.cache/kde-sandbox/stale-proof-box/out/old-log.txt"
head -c 4096 /dev/zero > /run/user/1000/pocockpit-sandbox-snapshots/state.json
head -c 1024 /dev/zero > /run/user/1000/pocockpit-sandbox-snapshots/nested-ready.json

# Temp & agent scratch fixture: three stale agent temp dirs (safe/Stale) and
# report-only caches/logs/loose proof.
for spec in "alpha 30000" "beta 16000" "gamma 5000"; do
  set -- $spec
  d="/tmp/pocockpit-agent-proof-stale-$1"
  mkdir -p "$d"
  head -c "$2" /dev/zero > "$d/state.bin"
done
head -c 12288 /dev/zero > /tmp/jiti/cache.bin
head -c 6144 /dev/zero > /tmp/pi-subagents-uid-1000/run-state.bin
# Many tiny files keep the report-only subagent run dir realistic but make the
# scan slow enough (~0.7 s) for the Refresh in-flight state to be observable.
/usr/sbin/python3 - <<'PY'
from pathlib import Path
root = Path('/tmp/pi-subagents-uid-1000/many')
for d in range(20):
    sub = root / f'd{d:02d}'
    sub.mkdir(parents=True, exist_ok=True)
    for i in range(10000):
        (sub / f'f{i}').write_bytes(b'')
print('subagent fixture files:', sum(1 for _ in root.rglob('*')))
PY
head -c 2560 /dev/zero > /tmp/pi-bash-00ff12ab.log
head -c 1536 /dev/zero > "$HOME/workspace/proof/proof-note.md"

echo "seeded ok"
find /tmp/proof-repo/.worktrees -maxdepth 1 -mindepth 1 -printf '%f\n' | sort
ls -la "$HOME/.cache/kde-sandbox" /tmp | grep -E 'stale|footprint|jiti|pi-subagents|pi-bash|agent-proof' || true
