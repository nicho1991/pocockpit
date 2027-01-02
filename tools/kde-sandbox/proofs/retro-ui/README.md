# Retro UI live proof fixture

Stages the built Pocockpit app inside the outer KDE Sandbox for the Retro UI
live proof. The real app, pi runtime, Session Worker, `retro` tool extension,
Retro store, handoff writer, IPC, and renderer run unchanged; a deterministic
local mock model calls the real `retro` tool when a user turn contains
`RETRO-DEMO`.

## Run inside the outer KDE Sandbox

Run `npm run build` immediately before staging; `stage_proof.py` fails on a
stale or incomplete build. The worktree is mounted at its path under `/work`
(for example `/work/pocockpit/.worktrees/<slug>`); set `WT` to that path:

```bash
WT=/work/pocockpit/.worktrees/<slug>
npm run build

./tools/kde-sandbox/kde-harness run --name <sandbox> -- \
  python3 "$WT/tools/kde-sandbox/proofs/retro-ui/stage_proof.py" --reset-state

./tools/kde-sandbox/kde-harness run --name <sandbox> -- sh -c '
  nohup python3 /tmp/pocockpit-r-mock/mock_llm.py --port 8898 \
    --log /tmp/pocockpit-r-mock-state/llm-log.jsonl \
    >/tmp/pocockpit-r-mock-state/mock-llm.out 2>&1 &
'

./tools/kde-sandbox/kde-harness launch --name <sandbox> -- /tmp/pocockpit-r-mock/run-app.sh
```

Staging also checks build fidelity and fails loudly telling you to run
`npm run build` when:

- `dist/renderer/index.html` or any asset it references is missing;
- any source input under `src/main`, `src/preload`, `src/renderer`,
  `src/shared`, `electron.vite.config.ts` or `package.json` is newer than the
  newest built `dist` file;
- the built CSS lacks the Feedback Tab prototype markers (`.fold-section`,
  `.handoff-panel`, `.additions-section`, `.questions-rail`) or the built
  renderer JS lacks the new DOM markers (`fold-section`, `handoff-panel`);
- the files under `/tmp/pocockpit-r-mock/dist` do not match the built `dist`
  hashes after staging.

`stage_proof.py` prints and writes `/tmp/pocockpit-r-mock/build-info.json` with
the source repo path, every built `dist` file's relative path, sha256 and mtime,
the newest source input mtime, and git `HEAD` plus dirty status when git is
available in the container (otherwise `"git": {"available": false, ...}`), so a
capture manifest records exactly what was staged.

`stage_proof.py` pre-seeds `$XDG_CONFIG_HOME/pocockpit/state.json` with a
`1280x746` window (the default 1280x800 Nested Desktop work area above the KDE
panel), a `Retro Proof` Project, and a seeded `Retro Proof Session` belonging to
that Project, so the seeded Session appears under the Project in the sidebar and
the Retro Handoff slug derives from the Project name (`retro-proof.md`). The
Project directory defaults to the running worktree path (the path the script
lives under, such as `/work/pocockpit/.worktrees/<slug>`); override it with
`POCOCKPIT_PROOF_PROJECT_DIRECTORY`. The Project branch is detected from git in
the worktree, falling back to `feat/<worktree-slug>`; override it with
`POCOCKPIT_PROOF_PROJECT_BRANCH`. The seeded Session transcript and last Working
Directory also point at the feature worktree.

Override the seeded window with `POCOCKPIT_PROOF_WINDOW=WIDTHxHEIGHT` (for
example `1400x900`) or derive it from a different Nested Desktop geometry with
`POCOCKPIT_PROOF_DESKTOP_SIZE=WIDTHxHEIGHT` (window height is the desktop height
minus the 54 px panel allowance).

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

Re-run `stage_proof.py --reset-state` between runs. It clears `state.json`
(under `$XDG_CONFIG_HOME/pocockpit`), the scratch pi agent dir
`/tmp/pi-r-agent` (including handoffs), the mock state/log dir
`/tmp/pocockpit-r-mock-state`, and the staged app dir `/tmp/pocockpit-r-mock`
before restaging, so each capture starts clean. The mock log at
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
