# Spec #131 live KDE Sandbox proof (ticket #136)

Proof for PR #137 (`feat/dedicated-feature-branch` → `master`), captured on final
integration HEAD **efdc48b** (`Merge branch 'feat/spec-131-review-fixes' into
feat/dedicated-feature-branch`) in the live Session Sandbox. Product code was not
edited for this proof.

## Environment

- **Sandbox**: `workspace-4y3ues` (State: Live), image `localhost/kde-sandbox:43`
  (Fedora Kinoite 43), Nested Desktop = sway + nested KWin + Plasma shell
  (`plasmashell` bottom panel with launcher/task manager/tray/clock), 1280x800.
- **App**: Electron 45.8.2 running the built `dist/` from HEAD `efdc48b`
  (`npm run build` in the worktree), staged at `/tmp/pocockpit-131/app` with
  `--ozone-platform=wayland --force-renderer-accessibility`; `node_modules`
  resolves to `/work/pocockpit/node_modules`.
- **App state**: `$XDG_CONFIG_HOME/pocockpit/state.json` (catalog v4) inside the
  Sandbox; seeded before each clip and asserted after.
- **Sessions**: seeded pi session JSONL files in a scratch agent dir
  (`/tmp/pocockpit-131/agent`, `PI_CODING_AGENT_DIR`) so one Project Session
  ("Atlas Overview Session") and one Ungrouped Session ("Scratch Session") are
  discoverable by the real app.
- **Directories / repos** (real git repos made with `git init`/`git branch` under
  `/tmp/pocockpit-131/projects`):
  - `atlas/desktop_timer` (baseline repo; branch `feat/teal-kyoto-otter`),
    `atlas/web_portal` (later-discovered repo; also has
    `feat/teal-kyoto-otter` → conflict).
  - `newproj/ledger_app` (for the New Project flow).
  - `legacy-target/notes_app` (for legacy Set Project Directory).
- **`gh`**: no `gh` binary and no GitHub network in the Sandbox (known limit).
  A deterministic fake `gh` shim on the app's `PATH`
  (`/home/sandbox/.local/bin/gh`) answers the app's real
  `gh pr list --head <branch> --state all --json …` calls per repo and logs every
  invocation to `/tmp/pocockpit-131/logs/gh-log.jsonl`. The app itself still
  discovered repos, checked real local git branches, computed the conflict,
  spawned `git for-each-ref`/`gh` per repo cwd, and rendered the PR cards; only
  the PR JSON payloads are fixture data.

## Static gates on HEAD efdc48b

Run in the worktree (`/home/nicholas/workspace/pocockpit/.worktrees/spec-131-t136-proof-run`):

| Command | Result |
| --- | --- |
| `npm run check` | exit 0 — typecheck, lint, prettier, unused-exports, glossary OK; `Test Files 71 passed (71)`, `Tests 1191 passed (1191)`; Sandbox Python `Ran 70 tests … OK` |
| `npm run build` | exit 0 — electron-vite built main (`65 modules`), preload (`15`), renderer (`44`) |

## Live clips (Nested Desktop, 1280x800, VP9 WebM 10 fps, plus 960px GIF copies)

Every clip shows the app's frameless titlebar, project rail, sidebar, main pane,
and the Plasma bottom panel/taskbar. Clips were driven by host-side
`tools/kde-sandbox/kde-harness` commands (`record-start`, `click`, `type`, `key`,
`record-stop`) while the recording ran.

### 1. `clip1-new-project` — rail `+` → New Project → Overview

- Duration 18.2 s, 10 fps, 182 frames, 1280x800 VP9, 898,745 bytes.
- Start state: catalog v4 with Atlas selected and no focused Session → main pane
  shows the Project Overview with **no session header and no tab bar**
  (this also demonstrates settled state "Project selected in rail with no
  focused Session").
- Walk: rail `+` opens the full-page **New Project** page; clicking **Create
  Project** with empty Name/ Directory shows `Enter a Project name.` and
  `Choose an existing directory.`; typing Name `Atlas Two`; **Choose
  Directory…** opens the real KDE portal file dialog ("Choose Working Directory",
  `xdg-desktop-portal-kde`); location field navigated to
  `/tmp/pocockpit-131/projects/newproj`; the page shows the chosen path and
  `Repos found: ledger_app`; **↻ Reroll** changes the Branch pill
  (`feat/olive-osaka-marmot` → `feat/plum-perth-marmot`); Note typed
  `Second project: ledger app.`; **Create Project** returns the new Project
  Overview with Project name heading, branch pill + `Copy`, Project Directory,
  `Project Note` (`Editable`/`Saved`) and `Repositories` showing
  `1 repository · 1 open · 0 merged` and a `Draft` card for `ledger_app`
  (`Scaffold ledger app #7`, `feat/plum-perth-marmot → main`, `Pull Request #7`).
- Asserted after the clip (accessible text + `state.json`): new project
  `Atlas Two`, `directory=/tmp/pocockpit-131/projects/newproj`,
  `branch=feat/plum-perth-marmot`, `initialRepoPaths=["ledger_app"]`,
  `notes="Second project: ledger app."`, `selectedProjectId=<new id>`,
  `focusedSessionId` absent; gh log contains
  `ledger_app … pr list --head feat/plum-perth-marmot` with cwd
  `/tmp/pocockpit-131/projects/newproj/ledger_app`.

### 2. `clip2-overview-tabs-ungrouped` — Overview, Project tab order, conflict, Ungrouped tabs

- Duration 8.0 s, 10 fps, 80 frames, 1280x800 VP9, 470,444 bytes.
- Start state: Atlas selected in the rail with no focused Session → Project
  Overview fills the main pane with **no session header/tab bar**, showing branch
  pill `feat/teal-kyoto-otter`, `1 conflict` badge, Project Directory, editable
  Project Note, and Repositories `2 repositories · 1 open · 1 conflict · 1 merged`
  with `Draft` desktop_timer #42, `Conflict` web_portal, and `Merged`
  desktop_timer #40 cards.
- Clicking the sidebar row `Atlas Overview Session` focuses the Project Session:
  session header appears and the tab bar reads
  `Project | Terminal | Questions | Artifacts | Sandboxes` with **Project first
  and active**, rendering the same Overview (conflict card copy:
  `Branch feat/teal-kyoto-otter already exists in this repo.` /
  `The Project Branch was not created in web_portal and no Pull Request exists
  here. Rename or delete the existing branch, then retry.`).
- Then rail `Ungrouped` and the `Scratch Session` row focus the Ungrouped
  Session: tabs are `Terminal | Questions | Artifacts | Sandboxes` with **no
  Project tab** (verified in accessible text: no `page tab "Project"`).
- Asserted via `sandbox_a11y`: tab labels/order for both Session kinds, `1
  conflict`, conflict copy, `2 repositories · 1 open · 1 conflict · 1 merged`,
  `Draft`/`Merged` badges, and the Ungrouped tab set.
- Full-resolution still: `still-project-overview-conflict-tabs.png` (frame at
  3.2 s).

### 3. `clip3-draft-lock` — Draft Working Directory locked for Project vs chooser for Ungrouped

- Duration 11.6 s, 10 fps, 116 frames, 1280x800 VP9, 274,391 bytes.
- Rail Atlas selected, no focused Session; click **+ New Session** opens the
  Draft Session full page with Project = `Atlas` and a non-clickable locked
  Working Directory chip showing `/tmp/pocockpit-131/projects/atlas` + `Locked`
  (no Change/Browse affordance; element is a non-interactive section, not a
  button).
- Open the Project picker (`Atlas` / `Ungrouped` options only; the legacy Project
  without a Project Directory is excluded), select `Ungrouped`: the Working
  Directory becomes a clickable `Change…` button showing the last-used directory
  `/tmp/pocockpit-131/projects/scratch`; clicking it opens the Working Directory
  chooser (`Last used directory` entry, `Choose directory…`, `× Clear
  selection`). The clip ends with the Project menu reopened over the Ungrouped
  draft.
- Asserted via `sandbox_a11y`: locked chip has `aria-disabled`/`Locked` and no
  button role; after switching to Ungrouped the chip is a `button` with
  `Change…`; Project menu options were `Atlas` and `Ungrouped` only.
- Full-resolution still: `still-draft-locked-project-menu.png` (frame at 4.0 s).

### 4. `clip4-legacy-set-directory` — Legacy Project `Set Project Directory…`

- Duration 12.5 s, 10 fps, 125 frames, 1280x800 VP9, 693,914 bytes.
- Start state: Atlas Overview shown; click rail `Legacy Ledger` (catalog-v4
  project with `directory: null`, `branch: null`) → Overview shows heading
  `Legacy Ledger`, a `Set Project Directory…` action, and Project Note, with no
  branch/directory header and no Repositories section.
- Click `Set Project Directory…` → KDE portal directory dialog → navigate to
  `/tmp/pocockpit-131/projects/legacy-target` → the Overview refreshes into the
  normal state: generated branch pill `feat/indigo-tunis-gecko` + `Copy`,
  `Project Directory /tmp/pocockpit-131/projects/legacy-target`, Project Note,
  and `Repositories 1 repository · 1 open · 0 merged` with `notes_app` `Draft`
  card #3.
- Asserted after the clip in `state.json`: `p_legacy` now has
  `directory=/tmp/pocockpit-131/projects/legacy-target`,
  `branch=feat/indigo-tunis-gecko`, `initialRepoPaths=["notes_app"]`; gh log
  shows `notes_app … pr list --head feat/indigo-tunis-gecko` with the repo cwd.
- Full-resolution still: `still-legacy-after-set-directory.png` (frame at 11.8 s).

## What was exercised vs. fixture data

- **Real**: the built app from HEAD `efdc48b` (Electron main + preload + renderer,
  catalog v4 persistence, IPC bridge), real KDE Nested Desktop chrome and the
  `xdg-desktop-portal-kde` native directory dialog, real pointer/keyboard input
  via the Harness, real git repo discovery/branch checks in the fixture repos
  under `/tmp/pocockpit-131/projects`, and the app's real `gh` invocation path
  (command args and per-repo cwd logged).
- **Fixtures**: seeded `state.json` (Atlas with conflict, Legacy Ledger without
  directory), seeded pi Session files, and deterministic `gh` PR JSON for
  `desktop_timer` / `ledger_app` / `notes_app`.
- **Not exercised here**: an authenticated live GitHub query (no `gh`/network in
  the Sandbox); `Pull Requests unavailable. Check that gh is installed and
  signed in.` was observed once before the shim was on the app `PATH` and renders
  the documented unavailable state; live LLM/terminal interaction (out of scope
  for this feature; `PI_OFFLINE=1` with mock settings).

## Known limits

- `gh` is a deterministic fake shim inside the Sandbox, so PR numbers, titles,
  timestamps and URLs are fixture data; repo discovery, conflict detection,
  ordering and PR badge rendering are driven by the real app code.
- Keyboard input is US layout/ASCII only (Harness limit); no Unicode used.
- `sandbox_a11y` truncates names/text at 120 chars, so the full conflict body copy
  was verified from the recorded frame/still plus source copy, not from one a11y
  string.
- Electron exposes AT-SPI only with `--force-renderer-accessibility`, which was
  passed to the staged app.
- The `gh` binary/network absence also means "PR link opens GitHub" (US 34) is
  not visually proven beyond the rendered `Pull Request #<n>` link; it is a
  shell-open bridge action outside this Sandbox's network.

## Observed product behaviour (not fixed here; product code unchanged)

- **Active tab resets to Terminal after leaving Draft/New Project/Overview**:
  with a Project Session focused and the Project tab active, opening `+ New
  Session` and then cancelling/discarding the Draft returns to the focused
  Project Session with the tab bar `Project | Terminal | Questions | Artifacts |
  Sandboxes` but the **Terminal** tab active instead of Project. Repro in the
  Sandbox: seed `focusedSessionId` to a Project Session, launch (Project tab
  active), click `+ New Session`, click `Cancel` → `Discard`; accessible tree
  then shows the Terminal input pane with `Project` tab inactive. Code pointer:
  `src/renderer/renderer.ts` `syncMainPane` sets `activeMainTab = 'terminal'` in
  the `new-project`, `draft`, and `project-overview` branches. Settled spec
  wording says a focused Project Session defaults to the Project tab; worth
  triaging with the parent.
- **Rail Project selection does not clear a focused Session**: with another
  Project's Session focused, clicking a different Project in the rail switches
  the sidebar group but the main pane keeps showing the previously focused
  Session until a Session or the new group's row is clicked (and the "selected
  Project, no focused Session" Overview state is reached on launch, after Create
  Project, or when returning from a Draft/new-project flow). This is existing
  selection behaviour rather than a proof blocker; noted for review.

## Inspected artifacts

I opened the derived contact sheets, full-resolution frames (1280x800) and GIF
frames myself and confirmed readability at normal zoom, presence of the KDE
titlebar/rail/sidebar/main pane and Plasma bottom panel, and that each clip
reaches the stated result states. No product code was modified.
