# Project archiving — live GUI proof (KDE Sandbox workspace-lgwi3o)

Environment: KDE Sandbox `workspace-lgwi3o` (Nested Desktop 1280x800, Plasma panel),
Electron app built from branch `feat/project-archiving` (`dist/` staged at
`/tmp/pocockpit-archiving/app`), isolated XDG config at
`/tmp/pocockpit-archiving/config` so `state.json` is
`/tmp/pocockpit-archiving/config/pocockpit/state.json`. Fixture state: active
Projects Alpha (sessions `Alpha Planning` active, `Alpha Earlier` directly
archived), Beta (`Beta Build`), Gamma (no sessions), plus Ungrouped `Scratch
Notes`; `Alpha` selected with `Alpha Planning` focused. Fixture pi agent dir
uses the repo mock model (`mock-1`); the slow mock streams a first chunk and
sleeps 180s so a Session stays generating during the archive confirmation.
All clicks/typing were real Nested Desktop input via
`pocockpit/tools/kde-sandbox/kde-harness` (click/type/record-start/record-stop).

## Clips

1. `proof-01-archive-current-confirm.webm` (16.25s) — start a generating Session in
   Alpha (`SLOW generating session for archive proof`), open Alpha's project menu
   (`Rename` / `Archive Project` / `Delete Project`), click `Archive Project`,
   show the native confirm dialog `Archive "Alpha"?` with detail `1 Session in
   this Project is still generating. Archiving will stop it; its pi transcripts
   stay on disk.` and `Cancel` / `Archive`, click `Archive`. Result: lands on
   Alpha's Archived Project Page (`← Archived Projects`, `Archived` pill,
   `Unarchive Project`, read-only rows, `Archived earlier` on the directly
   archived Session), rail drops Alpha and selects Beta, sidebar falls back to
   Beta, rail Archived Projects button active, sidebar `Archived (0)`.
2. `proof-02-overview-page-unarchive.webm` (14.5s) — open Archived Projects
   overview (empty state `There are none yet.` + `Projects you archive will
   appear here, read-only, with their Sessions kept on disk.`), return to Alpha,
   archive Alpha (no confirm: nothing generating), land on its page, click back
   `← Archived Projects` (populated overview, `Archived Projects 1`, Alpha row
   `Archived recently · 2 Sessions`), open Alpha's page, click `Unarchive Project`.
   Result: Terminal tab with nothing focused, Alpha restored to its original rail
   position and selected, sidebar shows active `Alpha Planning` plus `Archived (1)`
   which expands to `Alpha Earlier`.
3. `proof-03-archive-nonviewed-menu-unarchive.webm` (11.12s) — focus Beta's
   `Beta Build` Session, right-click Gamma in the rail, click `Archive Project`.
   Result: rail drops Gamma, current view stays on Beta (`Beta Build` Terminal
   untouched). Open Archived Projects overview (Gamma row), right-click the row:
   menu offers only `Unarchive Project` / `Delete Project`. Click `Unarchive
   Project`. Result: overview closes to Terminal, Gamma restored in original rail
   position (A, B, G) and selected, nothing focused.
4. `proof-04-draft-retarget.webm` (7.5s) — with Alpha selected open New Session,
   type prompt `Draft survives archive` (working directory `/tmp`), right-click
   Alpha in the rail, click `Archive Project`. Result: Draft stays open with the
   same prompt and Working Directory, target retargets from Alpha to `Ungrouped`;
   rail falls back to Beta; Alpha appears in Archived Projects.
5. `proof-05-delete-archived-flags.webm` (14.75s) — archive Alpha from its project
   menu, open Archived Projects overview, right-click Alpha row, click `Delete
   Project`; confirm modal shows `Delete Project Alpha? 2 Sessions will become
   Ungrouped.` with `Cancel` / `Delete Project`; confirm. Result: overview empty,
   rail has Beta/Gamma only; select Ungrouped: sidebar lists active `Alpha
   Planning` and `Scratch Notes` plus `Archived (1)` which expands to `Alpha
   Earlier`. Per-Session archived flag preserved (`Alpha Earlier` archived,
   `Alpha Planning` active).

## State assertions from the same runs

- After archiving Alpha (current): `state.json` catalog has `p_alpha.archived =
  true`, `p_beta.archived = false`, `selectedProjectId = "p_beta"`; remembered
  Sessions keep their own flags (`s_alpha1.archived = false`,
  `s_alpha2.archived = true`) — archive masking does not cascade-write Session
  flags.
- After deleting archived Alpha: projects are `Beta`, `Gamma`; `s_alpha1` has
  `projectId` removed and `archived = false`; `s_alpha2` has `projectId` removed
  and `archived = true`.
- `npm run check` (in worktree): typecheck, lint, prettier, unused-exports,
  glossary, 54 test files / 890 tests passed, `test:sandbox` 70 tests passed.

## Attached state excerpts

- `proof-state-after-archive-current.json` — catalog after clip 1's archive-current
  run: `p_alpha.archived = true`, `selectedProjectId = "p_beta"`, and per-Session
  flags untouched (`s_alpha1.archived = false`, `s_alpha2.archived = true`).
- `proof-state-after-delete-archived.json` — catalog after deleting archived
  Alpha: projects `Beta`/`Gamma` only; `s_alpha1` and `s_alpha2` now have no
  `projectId`, with `s_alpha1.archived = false` and `s_alpha2.archived = true`.

Each clip is also provided as a smaller GIF (`proof-*.gif`) derived with host
ffmpeg; the `.webm` files are the original Nested Desktop recordings.
