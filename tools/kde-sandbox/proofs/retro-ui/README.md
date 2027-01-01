# Retro UI live proof fixture

Stages the built Pocockpit app inside the outer KDE Sandbox for the Retro UI
live proof. The real app, pi runtime, Session Worker, `retro` tool extension,
Retro store, handoff writer, IPC, and renderer run unchanged; a deterministic
local mock model calls the real `retro` tool when a user turn contains
`RETRO-DEMO`.

## Run inside the outer KDE Sandbox

From the worktree root (mounted at `/work/pocockpit/.worktrees/slate-lagos-otter`
inside the Sandbox):

```bash
npm run build

./tools/kde-sandbox/kde-harness run --name <sandbox> -- \
  python3 /work/pocockpit/.worktrees/slate-lagos-otter/tools/kde-sandbox/proofs/retro-ui/stage_proof.py --reset-state

./tools/kde-sandbox/kde-harness run --name <sandbox> -- sh -c '
  nohup python3 /tmp/pocockpit-r-mock/mock_llm.py --port 8898 \
    --log /tmp/pocockpit-r-mock-state/llm-log.jsonl \
    >/tmp/pocockpit-r-mock-state/mock-llm.out 2>&1 &
'

./tools/kde-sandbox/kde-harness launch --name <sandbox> -- /tmp/pocockpit-r-mock/run-app.sh
```

`stage_proof.py` pre-seeds `$XDG_CONFIG_HOME/pocockpit/state.json` with a
`Retro Proof` Project (directory `/work/pocockpit`, branch
`feat/slate-lagos-otter`) and a seeded `Retro Proof Session` belonging to that
Project, so the seeded Session appears under the Project in the sidebar and the
Retro Handoff slug derives from the Project name (`retro-proof.md`).

The seeded Session is selected in the Sidebar on launch; open its `Terminal`
tab, send `RETRO-DEMO` there, and the mock model calls the real `retro` tool
with a context note and three ordered Retro Items (the middle item is marked
obsolete and dropped on redo). The
Pending Retro appears in the Feedback Tab under `Retros`. After `Submit & redo`
the mock model calls `retro` a second time as the follow-up: it parses the redo
result text, re-asks the surviving items carrying the human's prior accepted
fixes through `acceptedFix`, keeps skipped items blank, and re-presents every
Retro Addition as an ordinary Retro Item with finding and recommendation. After
`Submit` or `Dismiss` the mock emits a short completion text.

Re-run `stage_proof.py --reset-state` to clear `state.json` and the scratch pi
agent dir (including handoffs) between runs. The mock log at
`/tmp/pocockpit-r-mock-state/llm-log.jsonl` records every model request and its
planned tool call. The written handoff file lands in
`/tmp/pi-r-agent/handoffs/retro-proof.md` (the fixture sets
`PI_CODING_AGENT_DIR=/tmp/pi-r-agent`).

## What the fixture proves

- Feedback Tab with foldable `Questionnaires` and `Retros` sections, auto-expanding
  the pending section and showing the pending accent/count.
- Pending Retro review: items, `Use recommendation`, editable accepted-fix field
  with live `Accepted`/`Skipped` badges, Retro Additions (`+ Add item`), the
  additions hint and disabled `Submit`, `Submit & redo` → Redone record, and the
  follow-up Pending Retro carrying prior answers and the Addition re-presented
  as an ordinary Retro Item.
- `Submit` writing the Retro Handoff, returning to Terminal, the Submitted
  read-only record with Remarks and the compact `Retro Handoff` bar, the
  collapsed `Show handoff file` disclosure, and `Open fixing Draft Session`
  opening the main-pane Draft Session composer with the Project selected, the
  Working Directory locked to the Project directory, and the prompt pre-filled
  with `/implement, read <handoff path>`; `Cancel` returns to the Feedback Tab.
- `Dismiss` closing a Pending Retro as a read-only Dismissed summary in history.

## Limits

- The model is deterministic (mock provider `mock-1`) rather than a live LLM;
  the app, agent tool call, worker protocol, IPC, persistence, handoff writer,
  and renderer are all real.
- The follow-up Retro is scripted by the fixture's mock model, not by an agent
  reasoning over the redo result.
- The fixture is for the outer Sandbox's Nested Desktop; the Sandbox binary path
  resolves the host checkout's installed `node_modules` through `/work`.
- The seeded Session transcript is a three-line seed with one user message; no
  real prior Session work is replayed.
