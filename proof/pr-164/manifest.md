# Project TLDR — live desktop proof (PR #164, tickets #160 and #161)

Captured on final integration HEAD `11108ec` (`feat/indigo-oslo-finch`) in the
KDE Sandbox Nested Desktop (`workspace-0nebc5`, 1280x800, Plasma panel and
tray visible), with the real running Pocockpit app for the Project Overview
TL;DR states and the real coordinator → `utilityProcess` background writer →
pi Session path.

## Result at a glance

| Required state | Copy / placement shown | Clip / still |
| --- | --- | --- |
| Missing, no stored TLDR | `TL;DR` heading + `No TL;DR yet.` in quiet inset band | clip 1 (0–8 s), `still-missing-tldr.png` |
| First update while writer runs (no prior text) | `TL;DR` heading + `Updating TLDR…` dot indicator directly below heading; no band, body, or placeholder | clip 1 (~15 s), `still-first-update.png` |
| Ready after first update | Paragraph in band, no status note | clip 1 (~24 s), `still-ready-payout.png` |
| Update while writer runs, prior text present | Prior paragraph + `Updating TLDR…` inside band below it | clip 2 (~16 s), `still-updating-prior.png` |
| Failed with prior paragraph | Prior paragraph retained + `Couldn't update TLDR` below it, inside band | clip 2 (~26 s), `still-failed-prior.png` |
| Ticket #161 retry through a completed turn | `Couldn't update TLDR` → a non-material completed turn retries → `Updating TLDR…` → ready with the new paragraph | clip 3 (whole clip), `still-recovered-ledger.png` |

## Clips

All clips are silent VP9 WebM, 1280x800, 8 fps from `sandbox_record_start`;
GIFs are derived on the host at 960x600, 10 fps for inline PR viewing. Each
clip shows the full Pocockpit chrome, the Project rail, Session list, Project
Overview, and the Plasma panel.

1. **`tldr-1-missing-firstupdate-ready.gif`** (27.5 s, 220 frames; WebM 721 KB / GIF 919 KB)
   - Project "Payout reconciliation" with no stored TLDR shows `TL;DR` /
     `No TL;DR yet.` in the inset band.
   - Opens its Session in the Terminal tab, types and submits
     `TLDR-UPDATE start the Payout reconciliation work`; the real pi Session
     calls the `refresh_project_tldr` tool (visible in the transcript) and
     `turn-complete` reports a material change.
   - Returns to Project overview while the writer runs: `TL;DR` heading with
     the blue dot `Updating TLDR…` directly below it, no band/body/placeholder.
   - After the writer responds, the paragraph
     "Payout reconciliation matches Stripe payouts against the internal ledger
     and flags unmatched rows. The matching report is ready for review and the
     first live payout run is next." appears in the band with no status note.
   - Proves ticket #160: first update and ready states through the real turn →
     coordinator → writer path.

2. **`tldr-2-updating-prior-failed.gif`** (29.5 s, 236 frames; WebM 1011 KB / GIF 1147 KB)
   - Project "Ledger migration" starts with a stored prior paragraph (ready).
   - A real material-change turn (`TLDR-UPDATE begin the Ledger migration cutover`
     → real `refresh_project_tldr` tool call) drives the writer; Project
     overview shows the prior paragraph with `Updating TLDR…` inside the band
     below it.
   - The writer returns an invalid `TL;DR: …` paragraph (rejected by
     `validateProjectTldrParagraph`), so the attempt settles as failed: the
     prior paragraph stays and `Couldn't update TLDR` appears below it inside
     the band. `state.json` records `lastAttempt: "failed"` with the paragraph
     preserved.
   - Proves ticket #160: update with prior text and failure with prior text.

3. **`tldr-3-recovery-completed-turn.gif`** (30 s, 240 frames; WebM 754 KB / GIF 920 KB)
   - Starts from the failed-with-prior state (`Couldn't update TLDR`).
   - Opens the Ledger Session and submits a plain prompt
     `status check on the Ledger migration` with no refresh marker, so the mock
     model returns a normal reply and no `refresh_project_tldr` tool call:
     the completed turn reports `materialChange: false` (mock log entry
     `{"kind":"main-text", ... "text":"Acknowledged; this turn reported no material change."}`).
   - The completed-turn report still triggers the retry because the stored
     record is failed: overview goes `Couldn't update TLDR` →
     `Updating TLDR…` (prior paragraph + indicator) → ready with the new
     paragraph "Ledger migration moves settlement entries onto the new posting
     engine. Backfill validation runs on staged data and the cutover checklist
     is next.", `lastAttempt: "succeeded"`.
   - Proves ticket #161: a failed TLDR recovers through a subsequent completed
     turn (real `agent_settled` → worker `turn-complete` → main
     `projectTldr.handleTurnComplete` → retry).

## Stills (exact copy and placement, full resolution)

- `still-missing-tldr.png` — `No TL;DR yet.` in band
- `still-first-update.png` — `Updating TLDR…` directly below `TL;DR` heading, no band
- `still-ready-payout.png` — paragraph, no status note
- `still-updating-prior.png` — prior paragraph + `Updating TLDR…` inside band
- `still-failed-prior.png` — prior paragraph + `Couldn't update TLDR` inside band
- `still-recovered-ledger.png` — recovered paragraph, no status note

## Evidence files

- `evidence-a11y-summary.txt` — AT-SPI DOM nodes captured during each state
  (names, text, bounds). Shows e.g. first-update landmark is 712x46 with the
  `status bar` node `Updating TLDR…` at y=241 directly under the heading at
  y=211, no paragraph node; failed/updating-prior landmark is 712x119 with the
  paragraph node retained and a status node below it.
- `evidence-ps-writer.txt` — process evidence captured inside the Sandbox.
  Electron main pid 2312 forks a `node.mojom.NodeService` utilityProcess while
  the writer runs: baseline 2 NodeService children, 3 during the writer delay
  (pid 3431 in clip 2; pid 4831 in clip 3), back to 2 once the writer exits.
  This is `utilityProcess.fork(dist/main/project-tldr-writer.js)` from
  `project-tldr-writer-host.ts`.
- `evidence-llm-log-clip3.jsonl` — raw mock-model request log for clip 3:
  the main Session turn (`kind: main-text`, no refresh tool), then the writer
  request (`kind: writer`, `toolNames: []`, prompt starts
  `Write one plain present-tense paragraph for the Project TLDR…`).
- `evidence-projects-state-after-recovery.json` — final `state.json` projects
  with `tldr.paragraph` and `tldr.lastAttempt`.
- `proof-harness-stage-tldr.py`, `proof-harness-tldr-mock-llm.py` — the proof
  staging and deterministic mock model provider scripts used inside the
  Sandbox (proof tooling only; no product source changed).

## Real path exercised

- App: built `dist/` copied to `/tmp/pocockpit-tldr` with `node_modules`
  symlinked to the repo (`tools/kde-sandbox/proofs/sandbox-ui-mock` fixture
  pattern), launched via `/tmp/pocockpit-tldr/run-app.sh`:
  `exec /work/pocockpit/node_modules/electron/dist/electron /tmp/pocockpit-tldr --ozone-platform=wayland --force-renderer-accessibility`
- Main Session worker: real pi Session (`session-worker` utilityProcess and
  extensions) in the real app; `PI_CODING_AGENT_DIR=/tmp/pi-tldr/agent` routes
  provider `mock` (`mock-1`, `http://127.0.0.1:8898/v1`) to the local
  deterministic OpenAI-compatible mock server. The `refresh_project_tldr`
  tool call is a real pi tool call from the mock model.
- Project TLDR writer: real `createProjectTldrCoordinator` in
  `src/main/session-manager.ts` + `defaultProjectTldrWriterRunner`
  (`utilityProcess.fork` of `dist/main/project-tldr-writer.js`) +
  `runProjectTldrWriterPrompt` (real pi `createAgentSession` with
  `noTools: 'all'` and the writer system prompt) calling the same configured
  pi provider through `models.json`. No coordinator internals are mocked.
- Renderer: real Project Overview DOM (`src/renderer/project-overview.ts`).

## Exact commands and outcomes

- `git -C <worktree> fetch origin`
- `git -C <worktree> rev-parse origin/master` → `7e3bbb48349b483f6cf085c88152f2322c0f458b`
- `git -C <worktree> merge-base --is-ancestor 7e3bbb4 HEAD` → exit 0
  (origin/master already merged into `feat/indigo-oslo-finch`; no merge needed)
- `git -C <worktree> rev-parse HEAD` → `11108ec46738ef47ba59627be9a4facce946ee35`
- `npm run build` in the worktree → exit 0 (main, preload, renderer built to `dist/`)
- In Sandbox:
  - `python3 /out/stage/stage_tldr.py` → staged app, agent dir, seeded
    `state.json` (Payout reconciliation without TLDR; Ledger migration with a
    stored TLDR), `/tmp/tldr-project` directory
  - `nohup setsid python3 /out/stage/tldr_mock_llm.py --port 8898 &` → mock
    provider up (`curl /v1/models` returned `mock-1`)
  - `sandbox_launch /tmp/pocockpit-tldr/run-app.sh --force-renderer-accessibility`
    → window pid 2312, title `Pocockpit`, 1100x750 at (90,2)
- Scenario controls (`/tmp/pocockpit-tldr-state/control.json`):
  - clip 1: `{"writer": "ok", "writerDelaySeconds": 6}` (log: main-tool 17:13:30Z,
    main-text 17:13:30Z, writer 17:13:37Z)
  - clip 2: `{"writer": "fail", "writerDelaySeconds": 7}` (log: main-tool
    17:15:48Z, main-text 17:15:48Z, writer 17:15:56Z, returned `TL;DR: mock
    writer failure returned for the failed-attempt proof.`)
  - clip 3: `{"writer": "ok", "writerDelaySeconds": 4}` (log: main-text
    17:20:06Z, writer 17:20:11Z)
- Recording: `sandbox_record_start` (duration 28/30/30, fps 8) →
  chained `kde-harness click/type/key/a11y/run` script → `sandbox_record_stop`
  → actual 27.5 s / 220 frames, 29.5 s / 236 frames, 30 s / 240 frames.
- GIF derivation:
  `ffmpeg -y -i <clip>.webm -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" <clip>.gif`
- State assertions: `a11y` JSON and `state.json` checked before reading frames;
  frames from each clip inspected at the missing, terminal, updating, failed,
  and ready moments.

## Limitations

- **Model backend is a deterministic local mock provider** configured through
  the app's real pi config seam (`PI_CODING_AGENT_DIR` with `settings.json` +
  `models.json`); real LLM auth was unavailable in the offline Sandbox. The
  coordinator, writer `utilityProcess`, pi writer Session, paragraph validator,
  persistence, renderer, and completed-turn retry are all real. The mock
  model's trigger is a prompt marker (`TLDR-UPDATE` → real
  `refresh_project_tldr` tool call) and its failure mode returns a `TL;DR: …`
  paragraph that the product validator rejects.
- The proof Project directory `/tmp/tldr-project` is a plain directory with no
  git repositories, so the writer prompt's Repository/PR section is the
  zero-repos case.
- The app is the built `dist/` staged in `/tmp` (existing Sandbox fixture
  pattern), not the installed desktop entry.
- Clips are silent (Harness recorder has no audio) and 1280x800; text is
  readable at full size and in the 960px GIFs.
- Ticket #161's missing→recovered branch was also observed during setup (a
  plain turn with no stored TLDR triggered the writer and persisted a
  paragraph), but only the failed→recovered branch was recorded; clip 3 is the
  attached evidence for the retry path.
