# Spec #131 live KDE Sandbox proof (ticket #136) — final HEAD f0a768d

Proof for PR #137 (`feat/dedicated-feature-branch` → `master`), **re-captured on
final integration HEAD `f0a768d`** (`Merge branch
'fix/spec-131-navigation-defects' into feat/dedicated-feature-branch`; includes
`d6e2f83 fix(navigation): restore Project tab after hidden panes and show rail
Project Overview`). This set supersedes the earlier capture on `efdc48b`, which
predated those two navigation fixes. Product code was not edited for this proof.

## Environment

- **Sandbox**: `workspace-4y3ues` (State: Live), image `localhost/kde-sandbox:43`
  (Fedora Kinoite 43), Nested Desktop = sway + nested KWin + Plasma shell
  (`plasmashell` bottom panel with launcher/task manager/tray/clock), 1280x800.
- **App**: Electron 45.8.2 running the built `dist/` from HEAD `f0a768d`
  (`npm run build` in the worktree), staged at `/tmp/pocockpit-131/app` with
  `--ozone-platform=wayland --force-renderer-accessibility`; `node_modules`
  resolves to `/work/pocockpit/node_modules`. The renderer bundle SHA-256 in the
  staged `dist/` matches the worktree build
  (`index-GxmDvDUA.js`, `c05751557c5ba107474a32c21bf45a8f96ab5638f86b80c4d92c4b41bcced596`).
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
  spawned `gh` per repo cwd, and rendered the PR cards; only the PR JSON payloads
  are fixture data.

## Static gates on HEAD f0a768d

Run in the worktree (`/home/nicholas/workspace/pocockpit/.worktrees/spec-131-t136-proof-run`)
at commit `f0a768d` with a clean `git status --porcelain`:

| Command | Result |
| --- | --- |
| `npm run check` | exit 0 — typecheck OK; eslint OK; prettier `All matched files use Prettier code style!`; `No unused exports in src/.`; glossary `Glossary vocabulary clean … across 87 src/ files`; Vitest `Test Files 71 passed (71)`, `Tests 1195 passed (1195)`; Sandbox Python `Ran 70 tests in 2.941s … OK` |
| `npm run build` | exit 0 — electron-vite built main (`65 modules`), preload (`15`), renderer (`44`) |

Dependency note: the worktree's git-excluded `node_modules` is a symlink to the
parent repo's installed dependencies (`ln -s ../../node_modules node_modules`
from the worktree; ignored via `.git/info/exclude`), so no `npm install` was
needed and the worktree stayed clean (`git status --porcelain` empty).

## Live clips (Nested Desktop, 1280x800, VP9 WebM 10 fps, plus 960px GIF copies)

Every clip shows the app's frameless titlebar, project rail, sidebar, main pane,
and the Plasma bottom panel/taskbar. Clips were driven by one host-side
`tools/kde-sandbox/kde-harness` command chain per clip (`record-start`, then
`click`/`type`/`key`/`sleep` calls, then `record-stop`) while the recording ran.

| Clip | WebM duration / frames / size | Covers |
| --- | --- | --- |
| `clip1-new-project` | 24.6 s / 246 @ 10 fps / 970,042 B (GIF 1,514,295 B) | rail `+` → New Project → validation → portal directory pick + repos hint → Reroll → Note → Create → Overview |
| `clip2-overview-tabs-ungrouped` | 14.6 s / 146 @ 10 fps / 668,155 B (GIF 1,084,189 B) | Overview with conflict (no header/tab bar), focused Project Session Project tab first/active, rail Project selection while a Project Session is focused → that Project's Overview with no header/tab bar (**fixed**), Ungrouped Session without Project tab |
| `clip3-draft-lock` | 10.9 s / 109 @ 10 fps / 259,549 B (GIF 703,700 B) | Draft Working Directory locked chip for Project vs chooser for Ungrouped, Project menu options |
| `clip4-legacy-set-directory` | 16.0 s / 160 @ 10 fps / 775,539 B (GIF 1,171,162 B) | Legacy Project `Set Project Directory…` → portal pick → normal Overview with generated branch/repos |
| `clip5-draft-cancel-project-tab` | 9.4 s / 94 @ 10 fps / 538,311 B (GIF 1,001,896 B) | Focused Project Session with Project tab active → `+ New Session` → Cancel → Discard → returns to focused Project Session with Project tab **still active** (**fixed**) |

All GIFs are 960x600, 10 fps, same frame counts as their WebM (246/146/109/160/94).

### 1. `clip1-new-project` — rail `+` → New Project → Overview

- Start state: catalog v4 with Atlas selected and no focused Session → main pane
  shows the Project Overview with **no session header and no tab bar**.
- Walk: rail `+` opens the full-page **New Project** page; clicking **Create
  Project** with empty Name/Directory shows `Enter a Project name.` and
  `Choose an existing directory.`; typing Name `Atlas Two`; **Choose
  Directory…** opens the real KDE portal file dialog ("Choose Working Directory",
  `xdg-desktop-portal-kde`); Ctrl+L location entry navigated to
  `/tmp/pocockpit-131/projects/newproj`; the page then shows the chosen path and
  `Repos found: ledger_app`; **↻ Reroll** changes the Branch pill; Note typed
  `Second project: ledger app.`; **Create Project** returns the new Project
  Overview with Project name heading, branch pill + `Copy`, Project Directory,
  `Project Note` (`Editable`/`Saved`) and `Repositories`
  (`1 repository · 1 open · 0 merged`) with a `Draft` card for `ledger_app`
  (`Scaffold ledger app #7`, `Pull Request #7`).
- Asserted after the clip (`state.json` + `sandbox_a11y`): new project
  `Atlas Two` (`id p_b94f7737-8ac5-448d-90ce-2809b136c284`),
  `directory=/tmp/pocockpit-131/projects/newproj`,
  `branch=feat/indigo-lisbon-marmot`, `initialRepoPaths=["ledger_app"]`,
  `notes="Second project: ledger app."`, `selectedProjectId=<new id>`, no
  `focusedSessionId`; gh log contains
  `ledger_app … pr list --head feat/indigo-lisbon-marmot` with cwd
  `/tmp/pocockpit-131/projects/newproj/ledger_app`; a11y shows heading
  `Atlas Two`, `Copy Project Branch feat/indigo-lisbon-marmot`, `Project
  Directory`, `Project Note`, `Editable`, `Saved`, `1 repository · 1 open · 0
  merged`, `ledger_app`, `Draft`, `Pull Request #7`.

### 2. `clip2-overview-tabs-ungrouped` — Overview, Project tab order, conflict, rail Project Overview fix, Ungrouped tabs

- Start state: Atlas selected in the rail with no focused Session → Project
  Overview fills the main pane with **no session header/tab bar**, showing branch
  pill `feat/teal-kyoto-otter`, `1 conflict` badge, Project Directory, editable
  Project Note, and Repositories `2 repositories · 1 open · 1 conflict · 1
  merged` with `Draft` desktop_timer #42, `Conflict` web_portal, and `Merged`
  desktop_timer #40 cards. Conflict card copy in a11y:
  `Branch feat/teal-kyoto-otter already exists in this repo.` and
  `The Project Branch was not created in web_portal and no Pull Request exists
  here. Rename or delete the existing branch, then retry.`
- Clicking sidebar row `Atlas Overview Session` focuses the Project Session:
  session header appears and the tab bar reads
  `Project | Terminal | Questions | Artifacts | Sandboxes` with **Project first
  and active**, rendering the same Overview.
- **Rail Project selection fixed behaviour**: while that Atlas Project Session
  remains focused, clicking rail `Legacy Ledger` renders Legacy Ledger's Overview
  in the main pane with **no session header/tab bar** (`Set Project
  Directory…`); clicking rail `Atlas` renders Atlas's Overview in the main pane
  with no header/tab bar (conflict card visible). A11y after each rail click
  contains no `page tab` nodes for the focused session.
- Then rail `Ungrouped` and clicking `Scratch Session` focuses the Ungrouped
  Session: tab bar is `Terminal | Questions | Artifacts | Sandboxes` with **no
  Project tab** and the Terminal input pane active.
- Active-tab assertion note: AT-SPI does not expose `aria-selected`; the active
  tab was asserted from visible pane content in `sandbox_a11y` (Project Overview
  content present vs Terminal input absent) and confirmed from full-res frames.

### 3. `clip3-draft-lock` — Draft Working Directory locked for Project vs chooser for Ungrouped

- Rail Atlas selected, no focused Session; **+ New Session** opens the Draft
  Session full page with Project = `Atlas` and a non-clickable locked Working
  Directory chip showing `/tmp/pocockpit-131/projects/atlas` + `Locked` (a11y
  shows a `section`, not a `button`/entry).
- Opening the Project picker shows only `Atlas` and `Ungrouped` options (the
  legacy Project without a Project Directory is excluded); selecting
  `Ungrouped` turns the Working Directory chip into a clickable button showing
  the last-used directory `/tmp/pocockpit-131/projects/scratch` and `Change…`.
- Clicking the chip opens the Working Directory chooser dialog with
  `Last used directory`, the scratch path (checked), `Choose directory…`, and
  `× Clear selection`.
- Asserted via `sandbox_a11y` (locked chip section, menu options, `Change…`
  button, chooser items).

### 4. `clip4-legacy-set-directory` — Legacy Project `Set Project Directory…`

- Start state: Atlas Overview shown; click rail `Legacy Ledger` (catalog-v4
  project with `directory: null`, `branch: null`) → Overview shows heading
  `Legacy Ledger`, a `Set Project Directory…` action, and Project Note, with no
  branch/directory header and no Repositories section (and no header/tab bar).
- Click `Set Project Directory…` → KDE portal directory dialog → Ctrl+L location
  entry to `/tmp/pocockpit-131/projects/legacy-target` → Open → the Overview
  refreshes into the normal state: generated branch pill
  `feat/teal-lagos-finch` + `Copy`, `Project Directory
  /tmp/pocockpit-131/projects/legacy-target`, Project Note, and `Repositories
  1 repository · 1 open · 0 merged` with `notes_app` `Draft` card #3
  (`Set up notes app`, `Pull Request #3`).
- Asserted after the clip: `state.json` `p_legacy` has
  `directory=/tmp/pocockpit-131/projects/legacy-target`,
  `branch=feat/teal-lagos-finch`, `initialRepoPaths=["notes_app"]`; gh log
  contains `notes_app … pr list --head feat/teal-lagos-finch` with cwd
  `/tmp/pocockpit-131/projects/legacy-target/notes_app`.

### 5. `clip5-draft-cancel-project-tab` — Draft Cancel/Discard returns with Project tab active (fixed)

- Start state: seeded `focusedSessionId=sess-atlas-overview`, selected Project
  `Atlas` → launch shows the focused Project Session with tab bar `Project |
  Terminal | Questions | Artifacts | Sandboxes` and the **Project tab active**
  (Project Overview visible).
- Click **+ New Session** → full-page Draft Session opens (tab bar hidden);
  click **Cancel** → `Discard Draft Session?` alert dialog
  (`Keep editing` / `Discard`); click **Discard**.
- Result: returns to the focused Project Session with the tab bar present, the
  **Project tab still active**, and the Project Overview rendered (heading
  `Atlas`, branch pill, `1 conflict`, Project Note, Repositories with
  Draft/Conflict/Merged cards). A11y confirms Project Overview content and zero
  `Terminal input` nodes; the full-res still shows the active Project tab
  underline. This is the defect observed on `efdc48b` (returned with Terminal
  active) and is fixed on `f0a768d`.

## Fixed defects verified on f0a768d

- **Active tab no longer resets to Terminal after leaving Draft/New Project/
  Overview**: `clip5-draft-cancel-project-tab` proves Cancel → Discard from a
  Draft returns to the focused Project Session with the Project tab active;
  `clip1` (New Project → Overview) and the rail-Overview states in `clip2` also
  leave active tab state intact. The `efdc48b` observation no longer reproduces.
- **Rail Project selection now shows that Project's Overview**: `clip2` proves
  that clicking a different Project in the rail while another Project's Session
  is focused renders that Project's Overview in the main pane with no session
  header or tab bar. The `efdc48b` observation no longer reproduces.

## What was exercised vs. fixture data

- **Real**: the built app from HEAD `f0a768d` (Electron main + preload + renderer,
  catalog v4 persistence, IPC bridge), real KDE Nested Desktop chrome and the
  `xdg-desktop-portal-kde` native directory dialog, real pointer/keyboard input
  via the Harness, real git repo discovery/branch checks in the fixture repos
  under `/tmp/pocockpit-131/projects`, and the app's real `gh` invocation path
  (command args and per-repo cwd logged).
- **Fixtures**: seeded `state.json` (Atlas with conflict, Legacy Ledger without
  directory), seeded pi Session files, and deterministic `gh` PR JSON for
  `desktop_timer` / `ledger_app` / `notes_app`.
- **Not exercised here**: an authenticated live GitHub query (no `gh`/network in
  the Sandbox); live LLM/terminal interaction (out of scope for this feature;
  `PI_OFFLINE=1` with mock settings).

## Known limits

- `gh` is a deterministic fake shim inside the Sandbox, so PR numbers, titles,
  timestamps and URLs are fixture data; repo discovery, conflict detection,
  ordering and PR badge rendering are driven by the real app code.
- Keyboard input is US layout/ASCII only (Harness limit); no Unicode used.
- `sandbox_a11y` truncates names/text at 120 chars and omits ARIA selected
  state, so full conflict body copy was verified from full-res frames plus
  source copy, and active-tab state from visible pane content plus frames.
- Electron exposes AT-SPI only with `--force-renderer-accessibility`, which was
  passed to the staged app.
- The `gh` binary/network absence also means "PR link opens GitHub" (US 34) is
  not visually proven beyond the rendered `Pull Request #<n>` link; it is a
  shell-open bridge action outside this Sandbox's network.

## Inspected artifacts

I opened the derived contact sheets (1 fps), full-resolution 1280x800 stills
(including the 5 attached stills), and GIF frames myself and confirmed
readability at normal zoom, presence of the KDE titlebar/rail/sidebar/main pane
and Plasma bottom panel, and that each clip reaches the stated result states,
including both fixed navigation behaviours. No product code was modified.

## Proof attachment

Attached on branch `proof/pr-137` under `proof/pr-137/` via
`/home/nicholas/workspace/tools/proof-attach/attach.sh 137 <files...>`.
Host originals are in the Outbox:
`/home/nicholas/.cache/kde-sandbox/workspace-4y3ues/out/`.
Assets: `manifest.md`, `clip1-new-project.{webm,gif}`,
`clip2-overview-tabs-ungrouped.{webm,gif}`, `clip3-draft-lock.{webm,gif}`,
`clip4-legacy-set-directory.{webm,gif}`, `clip5-draft-cancel-project-tab.{webm,gif}`, and
stills `still-project-overview-conflict-tabs.png`,
`still-rail-project-overview-no-tabs.png`,
`still-draft-locked-project-menu.png`,
`still-legacy-after-set-directory.png`, `still-draft-cancel-project-tab.png`.
