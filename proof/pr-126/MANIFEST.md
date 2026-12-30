# Project `project_notes` agent tool (slice 2) — live proof manifest

Branch: `feat/project-notes-agent` at commit `8fc0bc1` (slice 1 + slice 2).
Environment: NEW KDE Sandbox `project-notes-agent` (1280x800 Nested Desktop with Plasma wallpaper and bottom panel/tray), repo mount `/home/nicholas/workspace/pocockpit/.worktrees/feat-project-notes-agent` → `/work`, Outbox `~/.cache/kde-sandbox/project-notes-agent/out`. The real built app (`npm run build`; Electron main, preload, renderer, utility-process Session worker, pi runtime, inline Project extension) was launched inside the Nested Desktop with `--ozone-platform=wayland --force-renderer-accessibility`. Host desktop and other Sandboxes were not touched. The Sandbox was stopped after the run; all artifacts below are preserved in this Outbox and attached flat on proof branch `proof/pr-126`.

## What was exercised

The proof drives a real, live pi Session inside the running Pocockpit app with a scripted local OpenAI-compatible mock model (`mock-1`, no provider auth available in the Sandbox):

1. **Tool registration** — the real Session worker exposed `project_notes` to the model: every `chat/completions` request logged `"toolNames": [..., "project_state", "project_notes", ...]` (see `evidence-mock-llm-log.jsonl`; 8 request entries, `project_notes` present in all of them).
2. **Zero-argument tool call + live main round-trip** — the scripted model issued `project_notes` with `arguments: {}`. The real pi extension → Session worker (`project-notes-request`) → Electron main (`buildProjectNotesPayload` from the live `SessionManager` snapshot) → worker → tool result path ran unchanged; the tool result landed in the pi Session transcript with `details: {"ok": true}` and `isError: false`.
3. **Project note result** — Acme Session returned `Project: Acme\nNotes:\nShip Project Notes slice 2: read-only project_notes tool. Retro scope: UI + persistence + tool + retro opt-in.` (`01-acme-project-notes.png`, `evidence-tool-results.json`, `evidence-transcripts-seed-acme.jsonl`).
4. **Live updated note without restart** — while the Acme Session stayed running, the Notes tab was edited in the UI (`Updated live: note edited in UI.`, `Saved`, `evidence-state-after-ui-edit.json`), then a second prompt in the same Session called `project_notes` again and returned the updated note (`02-project-notes-live-updated.png`, `recording-01-project-notes-live-update.webm`). This proves the tool reads live main state rather than cached/prompt-time data.
5. **Project with empty note** — Beta Session (Project `Beta`, `notes: ""`) returned `Project "Beta" has no notes.` (`03-beta-no-notes.png`, `evidence-transcripts-seed-beta.jsonl`).
6. **Ungrouped Session** — Session with no Project returned `This Session is not in a Project (Ungrouped); there are no Project notes.` (`04-ungrouped.png`, `evidence-transcripts-seed-ungrouped.jsonl`).

## Seed and launch

Seeded through `kde-harness run`:

- `~/.config/pocockpit/state.json` — v3 catalog with Project **Acme** (non-empty note) and **Beta** (empty note), and three Sessions: `seed-acme` (Acme), `seed-beta` (Beta), `seed-ungrouped` (no Project); `selectedProjectId: p_acme`, `focusedSessionId: seed-acme`. Copy: `evidence-seed-state.json`.
- `/tmp/pi-notes-agent/agent` — `PI_CODING_AGENT_DIR` with the repo mock provider settings/models (`mock-settings.json`, `mock-models.json` → `http://127.0.0.1:8899/v1`, model `mock-1`) and three seeded pi Session transcripts under `sessions/seed/`.
- `/out/evidence-mock_llm_notes.py` — scripted mock model server (repo fixture `tools/kde-sandbox/proofs/sandbox-ui-mock/mock_llm.py` adapted to call `project_notes` for prompts containing `NOTES-DEMO`, then echo the exact tool result). Log: `evidence-mock-llm-log.jsonl`.

Commands (from the worktree root):

```bash
npm run build

./tools/kde-sandbox/kde-harness start --name project-notes-agent \
  --repo /home/nicholas/workspace/pocockpit/.worktrees/feat-project-notes-agent --size 1280x800

# seed state, agent dir and transcripts; start mock model server inside the Sandbox
./tools/kde-sandbox/kde-harness run --name project-notes-agent -- sh -c \
  'nohup python3 /out/evidence-mock_llm_notes.py --host 127.0.0.1 --port 8899 \
     --log /out/evidence-mock-llm-log.jsonl >/tmp/mock-llm.out 2>&1 &'

./tools/kde-sandbox/kde-harness launch --name project-notes-agent -- \
  env PI_CODING_AGENT_DIR=/tmp/pi-notes-agent/agent PI_OFFLINE=1 \
  /work/node_modules/electron/dist/electron /work \
  --ozone-platform=wayland --force-renderer-accessibility
```

Driving the Session: clicking the focused Session once starts its Session worker (pi TUI renders in the Terminal tab). Prompt `NOTES-DEMO: read my project notes` was typed into the real terminal with `kde-harness click/type/key`; `Return` sent it.

## Artifacts

### Screenshots (1280x800, real app chrome + Plasma panel)

- `01-acme-project-notes.png` — Acme Session terminal after the first prompt: user prompt, `project_notes` tool block showing `Project: Acme` / `Notes:` / note text, and the assistant reply.
- `02-project-notes-live-updated.png` — same Session after editing the note in the Notes tab: both the earlier result and the new `project_notes` result showing `... tool + retro opt-in. Updated live: note edited in UI.`
- `03-beta-no-notes.png` — Beta Session (`Beta` Project, empty note): tool block and reply `Project "Beta" has no notes.`
- `04-ungrouped.png` — Ungrouped Session: tool block and reply `This Session is not in a Project (Ungrouped); there are no Project notes.`

### Recordings

| Artifact | Duration | Shows |
|---|---|---|
| `recording-01-project-notes-live-update.webm` (+ `contact-sheets-recording-01-project-notes-live-update-contact.png`, `gifs-recording-01-project-notes-live-update.gif`) | 13.6 s | Real app on the Acme Session with the first `project_notes` live result; switch to Notes tab, append ` Updated live: note edited in UI.` (status `Saving…` → `Saved`); switch back to Terminal and send `NOTES-DEMO: read notes after UI edit`; second `project_notes` tool call returns the updated note. |
| `recording-02-no-notes-and-ungrouped.webm` (+ contact sheet, GIF) | 21.2 s | Select Beta Project + Session, prompt `NOTES-DEMO: read my project notes` → `Project "Beta" has no notes.`; select Ungrouped + Session, prompt → `This Session is not in a Project (Ungrouped); there are no Project notes.` (Notes tab absent for Ungrouped). |

### Evidence files (`evidence/`)

- `mock_llm_notes.py` — scripted mock model server used for the live Session (no provider auth; deterministic tool call).
- `mock-llm-log.jsonl` — every real model request: model `mock-1`, stream true, message roles, and `toolNames` including `project_notes`; plans show `{"kind":"tool","name":"project_notes","arguments":{}}` followed by the echo text.
- `tool-results.json` — exact `toolResult` entries extracted from the real pi Session transcripts for `project_notes` (4 results across Acme initial, Acme live-updated, Beta no-notes, Ungrouped; all `details: {"ok": true}`, `isError: false`).
- `transcripts/seed-acme.jsonl`, `transcripts/seed-beta.jsonl`, `transcripts/seed-ungrouped.jsonl` — full pi Session transcripts after the live prompts (assistant tool calls, tool results, and final replies).
- `seed-state.json`, `state-after-ui-edit.json`, `state-final.json` — catalog before, after the Notes-tab UI edit, and at end (`Acme` note contains `Updated live: note edited in UI.`, `Beta` empty).
- `mock-settings.json`, `mock-models.json` — agent provider configuration (copied from `tools/kde-sandbox/proofs/sandbox-ui-mock/`).

## Exact observed results

```text
mock log tool list on every request:
  ["read","bash","edit","write","subagent","contact_supervisor","bg_wait","subagents_enable",
   "present_artifact","project_state","project_notes","sandbox_status", ...]
  -> project_notes present: True (all 8 request entries)

Acme (initial):     Project: Acme
                    Notes:
                    Ship Project Notes slice 2: read-only project_notes tool. Retro scope: UI + persistence + tool + retro opt-in.

Acme (after edit):  Project: Acme
                    Notes:
                    Ship Project Notes slice 2: read-only project_notes tool. Retro scope: UI + persistence + tool + retro opt-in. Updated live: note edited in UI.

Beta (empty note):  Project "Beta" has no notes.

Ungrouped:          This Session is not in a Project (Ungrouped); there are no Project notes.
```

Transcript tool result line excerpt (`evidence-transcripts-seed-acme.jsonl`):

```json
{"type":"message","message":{"role":"toolResult","toolCallId":"call_mock_project_notes","toolName":"project_notes","content":[{"type":"text","text":"Project: Acme\nNotes:\nShip Project Notes slice 2: read-only project_notes tool. Retro scope: UI + persistence + tool + retro opt-in."}],"details":{"ok":true},"isError":false}}
```

State and transcripts were copied via:

```bash
./tools/kde-sandbox/kde-harness run --name project-notes-agent -- python3 -c '<extract toolResult + copy transcripts + state>' 
# -> evidence-tool-results.json, evidence-transcripts-seed-*.jsonl, evidence-state-final.json
./tools/kde-sandbox/kde-harness stop --name project-notes-agent
# -> Stopped Sandbox 'project-notes-agent' (container removed)
```

## Known limits / notes

- The model is the clearly labelled scripted local `mock-1` provider (no provider auth inside the Sandbox). The real app, Session worker, pi runtime, inline Project extension, main↔worker request/response, live `SessionManager` snapshot, and tool execution path are real; model decision-making is not claimed.
- Tool metadata/annotations (`readOnlyHint`, `idempotentHint`, zero-argument TypeBox schema), fail-closed error/timeout paths, and "notes not injected into Session prompts/`project_state`" are covered by unit tests (`tests/project-extension.test.ts`, `tests/session-worker.test.ts`, `tests/session-manager.test.ts`, `tests/project-context.test.ts`, `tests/pi-runtime.test.ts`); this live run proved registration, zero-arg invocation, live result values, live post-edit refresh, no-notes and Ungrouped messages, but did not separately inspect the system prompt payload or timeout/failure responses.
- Offline Sandbox warnings `fd not found` / `ripgrep not found` appear in the terminal startup banner; unrelated to Project Notes.
- No product bug was found in slice 2; no source files were modified and `feat/project-notes-agent` remains at `8fc0bc1`. `npm run build` passes on this commit.
