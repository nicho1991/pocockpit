# Conversation UI live proof fixture

Stages the built Pocockpit app inside the outer KDE Sandbox for the Conversation
Tab live proof (spec #178 / PR #179). The real app, pi runtime, Session Worker,
`talk` tool extension, Conversation store/snapshot IPC, Questionnaire pipeline,
and renderer run unchanged; a deterministic local mock model calls the real
`talk` tool when a user turn contains a `CONV-*` marker.

## Seeded Sessions

The fixture stages one Project (`Conversation Proof`) and four Sessions under
`/tmp/pi-conv-agent/sessions/proof/`. The Project directory defaults to the
running worktree path (override with `POCOCKPIT_PROOF_PROJECT_DIRECTORY`), and
its branch is detected from git (override with
`POCOCKPIT_PROOF_PROJECT_BRANCH`), falling back to `feat/<worktree-slug>`:

| Session                      | JSONL                                   | Used for                                                                |
| ---------------------------- | --------------------------------------- | ----------------------------------------------------------------------- |
| `conv-demo-empty`            | `seed-conversation-empty.jsonl`         | Clip 1: landing, empty state, send, ordered Agent messages, silent turn |
| `conv-questionnaire-session` | `seed-conversation-questionnaire.jsonl` | Clip 2: pending Questionnaire card, Feedback tab, resolved status line  |
| `conv-legacy-session`        | `seed-conversation-legacy.jsonl`        | Clip 3: legacy read-only transcript block                               |
| `conv-working-session`       | `seed-conversation-working.jsonl`       | Clip 4: Working…, Enter queue, Alt+Enter steer                          |

## Run inside the outer KDE Sandbox

The Sandbox `/work` mount is the workspace root, not the worktree root, so use
the full worktree path. From the host worktree root:

```bash
WT=/work/pocockpit/.worktrees/<slug>
H=./tools/kde-sandbox/kde-harness
S=<sandbox-name>

npm run build

$H run --name $S -- python3 $WT/tools/kde-sandbox/proofs/conversation-ui/stage_proof.py --reset-state

$H run --name $S -- sh -c '
  nohup python3 /tmp/pocockpit-conv-mock/mock_llm.py --port 8897 \
    --log /tmp/pocockpit-conv-mock-state/llm-log.jsonl \
    >/tmp/pocockpit-conv-mock-state/mock-llm.out 2>&1 &
'

$H launch --name $S -- /tmp/pocockpit-conv-mock/run-app.sh
```

Then click a seeded Session row once to start its Session Worker (launch does
not auto-start pi), and type one of the markers in the Conversation composer on
the Conversation tab:

- `CONV-DEMO` — two ordered `talk` Agent messages, then a plain final assistant
  text (which must not appear in the Conversation).
- `CONV-SILENT` — plain assistant text only; the worker posts the neutral
  silent-turn line.
- `CONV-HOLD` — one `talk` message, a ~6 s hold (`--hold-seconds`), then a
  closing `talk` message, so the composer enters `Enter queues · Alt+Enter
steers` mode while `Working…` is shown.
- `CONV-QUESTIONNAIRE` — one `talk` call in mode `questionnaire`; answer it in
  the Feedback tab and the mock posts a closing `talk` message.

The mock log at `/tmp/pocockpit-conv-mock-state/llm-log.jsonl` records every
model request: message roles, offered `toolNames`, and the planned tool call.
The staged app writes `state.json` under
`$XDG_CONFIG_HOME/pocockpit/state.json`; `stage_proof.py --reset-state` clears
it (and the staged app, agent dir, and mock state) between runs. The seeded
window defaults to `1280x746` (the 1280x800 Nested Desktop minus the KDE panel);
override it with `POCOCKPIT_PROOF_WINDOW=WIDTHxHEIGHT` or
`POCOCKPIT_PROOF_DESKTOP_SIZE=WIDTHxHEIGHT`.

## Limits

- The model is deterministic (mock provider `mock-1` on loopback `:8897`) rather
  than a live LLM; the app, agent tool call, worker protocol, IPC, persistence,
  Conversation/Questionnaire pipelines, and renderer are all real.
- The fixture is for the outer Sandbox's Nested Desktop; the wrapper passes
  `--force-renderer-accessibility` and resolves the host checkout's installed
  `node_modules` through `/work/pocockpit/node_modules`.
- A `Pending` Questionnaire cannot be seeded in `state.json` (it is converted to
  `Stale` on load), so Clip 2 raises it live; do not restart the app while one is
  pending.
