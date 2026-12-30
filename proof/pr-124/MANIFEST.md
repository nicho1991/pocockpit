# Project Note (slice 1) — live proof manifest

Branch: `feat/project-notes-ui` at commit `f09d71a` (Pocockpit).
Environment: NEW KDE Sandbox `project-notes-ui` (1280x800 Nested Desktop with Plasma wallpaper and bottom panel/tray), repo mount `/home/nicholas/workspace/pocockpit/.worktrees/feat-project-notes-ui` → `/work`, Outbox `~/.cache/kde-sandbox/project-notes-ui/out`. The real built app (`npm run build`; Electron main, preload, renderer, utility-process Session worker, pi runtime) was launched inside the Nested Desktop with `--ozone-platform=wayland --force-renderer-accessibility`. Host desktop was not touched. The Sandbox was stopped after the run; all artifacts below are preserved in the Outbox and attached flat on proof branch `proof/pr-124`.

## Seed and launch

Initial per-Sandbox files (created via `kde-harness run`):

- `~/.config/pocockpit/state.json` — v2 catalog with two Projects **Acme** and **Beta** (no `notes` field) and one pi Session `seed-session-122` in Acme, focused and selected. Copy: `v2-seed-state.json`.
- `/tmp/pi-notes/agent` — `PI_CODING_AGENT_DIR` with the repository's mock provider settings/models (`tools/kde-sandbox/proofs/sandbox-ui-mock/mock-settings.json`, `mock-models.json`) and a seeded pi Session transcript (`sessions/seed/seed-session-122.jsonl`, cwd `/tmp/notes-proof-work`). No prompt was sent in this proof; the mock model is only configured so the Session worker can start offline.

Launch command (from the worktree root):

```bash
./tools/kde-sandbox/kde-harness launch --name project-notes-ui -- \
  env PI_CODING_AGENT_DIR=/tmp/pi-notes/agent PI_OFFLINE=1 \
  /work/node_modules/electron/dist/electron /work \
  --ozone-platform=wayland --force-renderer-accessibility
```

## User journeys from #122 (slice 1)

| # | Journey | Result | Evidence |
|---|---|---|---|
| 1 | v2 state migrates on launch to `version: 3` with `notes: ""`; empty page shows `No note yet` + placeholder | Pass | Launch rewrote `state.json`: `"version": 3`, `Acme`/`Beta` both `"notes": ""` (`v2-seed-state.json` → `migrated-v3-state.json`). `screenshots/01-migrated-v3-notes-empty.png` shows exact heading `Notes`, Acme pill, subtitle, `No note yet`, `Write a note for Acme…`, footer. |
| 2 | Notes tab after Sandboxes; exact copy; type → `Saving…` → `Saved`; state persists; long note scrolls inside editor | Pass | `recording-01-edit-autosave-switch.webm` (typing shows `Saving…` frames then `Saved`; a11y/state asserts below), `screenshots/02-acme-note-saved.png`, `recording-04-long-note-scroll.webm` + `screenshots/04-long-note-scrolled.png` (3525-char note in `state-gamma-long-note.json`; editor scrolls with heading/subtitle/status/footer fixed). Tab order a11y: `Terminal`, `Artifacts 0`, `Sandboxes 0`, `Notes`. |
| 3 | Project switch while Notes active loads the other Project's pill/subtitle/placeholder/note; switching back preserves edits | Pass | `recording-01-edit-autosave-switch.webm` (Acme note → Beta empty page → type Beta note → back to Acme restores Acme note) and `screenshots/02-acme-note-saved.png`. A11y assertions recorded in the session transcript: Acme subtitle/note; Beta subtitle `Free-form notes for Beta…`, `No note yet`, entry empty; back to Acme entry `Acme Project Note: ship the Notes tab and autosave.`, status `Saved`. |
| 4 | Ungrouped while Notes active hides Notes tab and falls back to Terminal; reselect Project shows Notes tab again with Terminal still active until Notes clicked | Pass | `recording-02-ungrouped-draft.webm` and `screenshots/03-ungrouped-notes-tab-hidden.png`. A11y step assertions: Ungrouped → page tabs only `Terminal`, `Artifacts 0`, `Sandboxes 0` (no `Notes`), `Terminal input` present; reselect Acme → `Notes` tab present but no `Notes` heading and `Terminal input` present (Terminal active). |
| 5 | Draft Session hides main tabs including Notes; cancel returns to Terminal | Pass | `recording-02-ungrouped-draft.webm` (final frames). A11y step assertions: Draft open → `Draft Session` landmark, zero main page tabs; click `Cancel` → page tabs `Terminal`, `Artifacts 0`, `Sandboxes 0`, `Notes` and `Terminal input` present, no `Notes` heading (Terminal active). |
| 6 | Create Project → empty note available; write note; delete Project removes its record/note from `state.json` | Pass | `recording-03-create-project-note.webm`: `+ New Project` → inline name `Gamma` → empty Notes page (`Free-form notes for Gamma. …`, `No note yet`, `Write a note for Gamma…`) → typed `Gamma note: created from the UI.` → `Saved`. `state-after-create-gamma.json` has the note. `recording-05-delete-project-removes-note.webm`: Project actions → `Delete Project` → dialog `Delete Project Gamma?` → confirm → `state-after-delete-gamma.json` has only Acme and Beta (Gamma record/note gone); Ungrouped selected, Notes tab hidden, Terminal active. |
| 7 | Restart persistence; flush on blur / Project switch / quit within debounce | Pass | Quit/relaunch (`launch-2` → `launch-3`/`launch-4` and later relaunches): `state-before-restart.json` saved all three notes; after relaunch Notes page for Gamma showed `Saved` + `Gamma note: created from the UI.`; later relaunch showed Beta note with the `Q` typed just before close. Flush timing (direct Input Helper sockets so events land inside the 350 ms debounce): blur saved `0.229 s` after type done; window Close/quit saved `0.226 s` after type done and the app exited; project-switch attempt saved `0.248 s` after type done. Details in `flush-timing-results.json`; final state `state-final.json` (`version: 3`, Acme and Beta notes present). |
| 8 | Evidence artifacts | Pass | 5 short silent VP9 WebM recordings (6.4–11.7 s, 10 fps, 1280x800, Plasma panel visible), 4 key PNG screenshots, contact sheets (1 fps, 4x4) and GIFs (880 px, 6–8 fps), state JSON evidence, this manifest. |

## What each artifact shows

### Recordings (original WebM + derived contact sheet and GIF)

| Artifact | Duration | Shows |
|---|---|---|
| `recording-01-edit-autosave-switch.webm` (+ `recording-01-edit-autosave-switch-contact.png`, `recording-01-edit-autosave-switch.gif`) | 11.7 s | Notes tab open on empty Acme page; click editor, type `Acme Project Note: ship the Notes tab and autosave.` (status pill shows `Saving…` during typing then `Saved`); switch to Beta rail → Notes stays active showing Beta pill/subtitle/`No note yet`/placeholder; type `Beta note: check the retro skill.` → `Saved`; switch back to Acme → Acme note restored with `Saved`. |
| `recording-02-ungrouped-draft.webm` (+ contact sheet, GIF) | 8.7 s | From Acme Notes page: click Ungrouped → Notes tab disappears, Terminal becomes active; reselect Acme → Notes tab returns but Terminal stays active (Notes page not shown); click `+ New Session` → Draft Session view with all main tabs hidden; click `Cancel` → returns to Terminal with tabs (including Notes) back. |
| `recording-03-create-project-note.webm` (+ contact sheet, GIF) | 10.1 s | Click rail `+` → provisional `New Project` with inline name editor; ctrl+a + `Gamma` + Return → new Project Gamma selected; click Notes tab → `Free-form notes for Gamma. …`, `No note yet`, `Write a note for Gamma…`; click editor and type `Gamma note: created from the UI.` → `Saving…` → `Saved`; `state.json` shows the Gamma record/note. |
| `recording-04-long-note-scroll.webm` (+ contact sheet, GIF) | 7.5 s | Gamma Notes page with a 3525-character note; mouse wheel scrolls inside the editor both down and up while the heading, pill, subtitle, `Saved` pill, editor border, and footer stay in place; editor scrollbar moves. |
| `recording-05-delete-project-removes-note.webm` (+ contact sheet, GIF) |6.4 s | On Gamma Notes page (long note visible): open Project actions menu → `Delete Project` → confirmation dialog `Delete Project Gamma?` with `Cancel`/`Delete Project` → confirm → Gamma removed from rail, Ungrouped selected, Notes tab hidden, Terminal active; `state.json` keeps only Acme and Beta with their notes. |

### Screenshots (1280x800, app chrome + Plasma panel)

- `01-migrated-v3-notes-empty.png` — after v2→v3 launch migration: Acme selected, tabs `Terminal · Artifacts 0 · Sandboxes 0 · Notes`, Notes page with heading `Notes`, pill `Acme`, exact subtitle, `No note yet`, placeholder `Write a note for Acme…`, footer `Project Note · visible on this Project only`.
- `02-acme-note-saved.png` — Acme Notes page with saved note `Acme Project Note: ship the Notes tab and autosave.` and status `Saved`.
- `03-ungrouped-notes-tab-hidden.png` — Ungrouped selected while Notes had been active: tabs show only `Terminal · Artifacts 0 · Sandboxes 0` (Notes gone) and `Terminal` has the active underline. The focused Session header still shows `Acme` while Ungrouped is selected — the selected-Project vs focused-Session mismatch is explicitly deferred by #122, not a slice-1 defect.
- `04-long-note-scrolled.png` — Gamma Notes page scrolled partway through the 3525-character note; scrollbar and fixed header/footer visible.

### State evidence (``)

- `v2-seed-state.json` — seeded v2 catalog, Projects `Acme`/`Beta` without `notes`.
- `migrated-v3-state.json` — state after launch: `version: 3`, both Projects `"notes": ""`.
- `state-after-create-gamma.json` — after UI creation and save: `Gamma` with `"notes": "Gamma note: created from the UI."`.
- `state-before-restart.json` — all three notes persisted before quitting the app.
- `state-gamma-long-note.json` — Gamma note replaced with the 3525-char scroll fixture after quitting, then relaunched for recording-04.
- `state-after-delete-gamma.json` — after deleting Gamma through the UI dialog: only Acme and Beta remain.
- `state-after-immediate-quit.json` — Beta note includes `Q` typed immediately before window close.
- `state-after-close-within-debounce.json` — same `Q`/`R` evidence after the socket close test.
- `state-final.json` — final catalog (`version: 3`, Acme `…ZSV` / Beta `…QBRW` notes) before Sandbox stop.
- `flush-timing-results.json` — raw JSON outputs of the blur, window-close and project-switch flush timing tests.

## Exact commands and key observed results

```bash
# Build in worktree
npm run build
# -> dist/main, dist/preload, dist/renderer built (vite 7.3.8)

# Start Sandbox
./tools/kde-sandbox/kde-harness start --name project-notes-ui \
  --repo /home/nicholas/workspace/pocockpit/.worktrees/feat-project-notes-ui --size 1280x800

# Seed v2 state + pi agent dir, launch app (see launch command above)

# Migration assertion (after launch)
cat /home/sandbox/.config/pocockpit/state.json
# -> "version": 3, projects Acme/Beta both with "notes": ""

# Notes page copy assertion (a11y after clicking Notes tab)
./tools/kde-sandbox/kde-harness a11y --name project-notes-ui --window pocockpit --max-chars 30000
# page tab: Terminal | Artifacts 0 | Sandboxes 0 | Notes
# heading "Notes"; pill static "Acme";
# paragraph "Free-form notes for Acme. Saved automatically; not tied to any Session. The retro skill can look at these notes."
# status bar "No note yet"; entry "Project Note for Acme" (empty);
# paragraph "Project Note · visible on this Project only"

# Type in Acme editor, immediate a11y
# status bar "Saving…"; entry "Acme Project Note: ship the Notes tab and autosave."
# after 0.8 s: status bar "Saved"; state.json has notes "Acme Project Note: ship the Notes tab and autosave."

# Switch Beta: entry "Project Note for Beta" empty, status "No note yet", subtitle "Free-form notes for Beta. …"
# Type Beta note -> Saved; switch Acme -> entry "Acme Project Note: ship the Notes tab and autosave.", status "Saved"

# Ungrouped while Notes active (a11y)
# page tabs only Terminal, Artifacts 0, Sandboxes 0; heading "Ungrouped"; entry "Terminal input"
# Reselect Acme: page tabs include Notes; entry "Terminal input" present; no "Notes" heading (Terminal active)
# Open Draft: landmark "Draft Session"; no main page tabs
# Cancel Draft: page tabs Terminal/Artifacts/Sandboxes/Notes; entry "Terminal input"; no "Notes" heading

# Create Gamma
# entry "Project name" value "New Project" -> ctrl+a, type "Gamma", Return -> heading "Gamma"
# click Notes: subtitle for Gamma, status "No note yet", entry empty
# type "Gamma note: created from the UI." -> status "Saved"; state.json notes "Gamma note: created from the UI."

# Delete Gamma
# menu items New Project… / Rename / Delete Project
# heading "Delete Project Gamma?" with Cancel/Delete Project
# after confirm: toggle buttons Acme, Beta, Ungrouped only; page tabs Terminal/Artifacts/Sandboxes; state.json projects [Acme, Beta]

# Flush timing (direct Input Helper socket script inside Sandbox; see flush-timing-results.json)
python3 /tmp/flush_test.py   # blur flush: saved 0.229 s after type done (< 0.35 s debounce)
python3 /tmp/quit_test.py    # close/quit flush: saved 0.226 s after type done; app exited
python3 /tmp/switch_test2.py # switch attempt: saved 0.225 s after type done; selection changed on next Harness click
```

## Known limits / notes

- The polled Session uses the repository's offline mock provider settings (`mock-1`); no agent prompt was sent, so no provider behavior is claimed. Terminal content was not asserted beyond the active Terminal tab and its `Terminal input` entry; this proof is about Project Notes UI/persistence.
- The selected-Project vs focused-Session header mismatch (e.g. Ungrouped selected while focused Session header still shows Acme) is explicitly deferred by #122 and was intentionally not treated as a bug (`screenshots/03-ungrouped-notes-tab-hidden.png`).
- Host Harness CLI commands each take ~0.4–0.8 s, which exceeds the 350 ms autosave debounce, so Harness-driven blur/switch/close tests saved around the debounce deadline. To prove flush inside the debounce window, the blur/close/switch tests drove the Sandbox Input Helper sockets directly (`/run/kde-sandbox/*-input.sock`) with real virtual keyboard/pointer events (see `flush-timing-results.json`). The immediate rail-button click after blur via socket did not activate the button (press/release landed across the blur-triggered re-render); a normal Harness click at the same coordinates switched Projects and displayed the other note (recordings 01/02 and final a11y assertion).
- Long-note content for the scroll proof was injected into Gamma's `notes` in `state.json` while the app was closed (`state-gamma-long-note.json`) because typing 3525 characters through the real input helper at ~20 chars/s would exceed the recording ceiling; the editor scrolling itself is real live UI in `recording-04-long-note-scroll.webm`.
- No product bug was found in slice 1; no source files were modified and the branch stayed at `f09d71a`.

## Static gates (worktree)

- `npm run build` → main, preload, renderer bundles built (vite 7.3.8).
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:unused-exports`, `npm run check:glossary` → all pass.
- `npm test` (`vitest run`): 55 files / 891 tests pass when run with `--maxWorkers=2`; the default parallel `npm run check` run hits a pre-existing 5 s timeout in `tests/tooling.test.ts` (`keeps the glossary vocabulary check clean for the current source tree` spawns the glossary script under full-suite CPU load), while that test passes standalone (8/8, 1.2 s). `npm run test:sandbox` → 70 tests OK. No commit was added to `feat/project-notes-ui` (branch tip remains `f09d71a`).
