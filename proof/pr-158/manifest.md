# Settings + Footprint — live GUI proof (PR #158, ticket #157)

Captured on final integration HEAD `119ca10` (`fix(footprint): track agent temp dir from worker creation through exit`) in worktree `/home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger` (branch `feat/olive-lisbon-badger`) inside the isolated KDE Sandbox `footprint-proof2` (`pocockpit/tools/kde-sandbox/kde-harness`, Nested Desktop 1280x800, Fedora 43 KDE Plasma). Host desktop was not used.

This recapture replaces the `f4f2614` proof. At `f4f2614` the running app's own live `/tmp/pocockpit-agent-*` directory was classified `Stale` (safe) during startup, so Temp & agent scratch showed 9 items / 4 safe. `119ca10` reports the worker's agent temp dir on creation (`agent-temp`) and keeps it tracked until the worker exits; the reproof shows the app-created live dir as info `Live` (Temp 8 items / 3 safe) and surviving cleanup.

## Result

All live states below were exercised through the real app renderer/main process and asserted as text against `kde-harness a11y` (AT-SPI). Four short sequential clips cover the complete journey: Settings full page + tabs + Footprint first scan + Copy + single safe-item remove (clip 1); explicit Refresh + `Rescanned just now — no changes` + tab-switch retention (clip 2); Temp & agent scratch group `Clean safe items` cancel/confirm + live agent temp dir staying `Live`/intact + Repos item confirm + Escape ordering (clip 3); Close button + rail Project/Session exit (clip 4). Raw recordings and GIFs are attached next to this manifest.

## Clips

| Clip | File | Duration | FPS | Frames | Resolution | Size |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `c1-settings-footprint.webm` / `.gif` | 30.0 s | 10 | 300 | 1280x800 (VP9) | 1,074,253 B (GIF 1,247,313 B) |
| 2 | `c2-refresh-tabs.webm` / `.gif` | 16.9 s | 10 | 169 | 1280x800 (VP9) | 926,007 B (GIF 1,377,146 B) |
| 3 | `c3-group-cleanup-escape.webm` / `.gif` | 26.8 s | 10 | 268 | 1280x800 (VP9) | 1,417,074 B (GIF 1,715,559 B) |
| 4 | `c4-close-rail-exit.webm` / `.gif` | 15.6 s | 10 | 156 | 1280x800 (VP9) | 1,408,577 B (GIF 1,705,373 B) |

Frame counts/durations from `kde-harness record-stop`; cross-checked with `ffprobe` (`r_frame_rate=10/1`, `avg_frame_rate=10/1`, width 1280, height 800, codec vp9, container duration matching `frames/fps`; ffprobe reports `nb_frames=N/A` for WebM). GIFs derived on the host: `fps=10,scale=960:-1:flags=lanczos,palettegen max_colors=128` + `paletteuse dither=bayer`. Clip 1 uses the full 30 s recorder ceiling; the final `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB` state is visible in the 29.5 s frame and was confirmed by the post-stop a11y snapshot (`c1-11-final`).

### What each clip shows

- **Clip 1 (0–30 s)** — starts on the seeded Session view (`Footprint Proof Session`, main tab bar `Project | Terminal | Questions 0 | Artifacts 0 | Sandboxes 0`). Rail gear opens Settings as a full main-pane page (`Settings`, subtitle `App preferences and what Pocockpit leaves on your computer`, `Close`, tabs `General | Appearance | Skills | Footprint`; session tab bar hidden, no modal/backdrop). `General` placeholder `Nothing here yet. This is a placeholder for future settings content.`; `Appearance` shows the same placeholder (heading `Appearance`); `Skills` shows `A Skills section would live here later.` (frame at ~6 s). First open of `Footprint` starts the automatic scan: `Scanning…` with `0 items reported` (`c1-03c-scanning` a11y; visible in clip frames), then results (`Scanned just now`, `20 items reported`, 4.6 MB; groups `App data 4.5 MB 3 items report only`, `Sandboxes 15 KB 3 items 1 safe`, `Temp & agent scratch 78 KB 8 items 3 safe`, `Repos 51 KB 6 items 2 safe`; `Sandboxes` selected by default). Repos group rows; `Copy` on report-only `wip-proof` command → button reads `Copied` (`c1-06-copied`; clipboard checked). Sandboxes group: `Remove` on orphan outbox → inline `Remove this item?` / `Confirm remove` / `Cancel`; `Cancel` closes leaving the row (`c1-09-item-cancelled`); `Remove` → `Confirm remove` → inline `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB`; counts/total update to `19 items reported`, Sandboxes `7 KB 2 items report only`, `Clean safe items`/`Remove` disappear in that group, and the attached sandbox (`~/.cache/kde-sandbox/footprint-proof`, `Kept`, no `Remove`) plus report-only runtime snapshot (`Report only`, `Copy`, no `Remove`) remain.
- **Clip 2 (0–17 s)** — starts on Session view → gear opens Settings → `Footprint` shows retained results (`Rescanned just now — no changes`, 19 items). Clicking `Refresh` shows disabled `Refreshing…` with spinner and dimmed results (`c2-03b-refreshing` a11y has `Refreshing…`; frame ~7.6 s shows the disabled button and dimming; `refresh-probe.json` AT-SPI snapshots show the `aria-busy` wrapper `busy: true` and the `Refreshing…` button `enabled: false`), then returns to `Rescanned just now — no changes`. Switching to `General` shows the placeholder; switching back to `Footprint` restores the retained results and `Rescanned just now — no changes` without rescanning (no scanning placeholder).
- **Clip 3 (0–27 s)** — starts on Settings Footprint (Sandboxes selected after the Refresh probe). `Temp & agent scratch`: `Clean safe items` with count pill `3`; the live app-created dir `/tmp/pocockpit-agent-faoFCG` is an info row `Live — referenced by a Running Session` with pill `Live` and **no** `Remove`; three seeded stale dirs `/tmp/pocockpit-agent-proof-stale-{alpha,beta,gamma}` are `Stale — not referenced by any Running Session` pill `Stale` with `Remove`; report-only rows (`Subagent runs`, `Transient module cache`, `Pi bash logs`, loose proof) show `Report only` and `Copy`, never `Remove`. `Clean safe items` → inline `Remove 3 safe items (51 KB)?` / `Confirm remove` / `Cancel`; `Cancel` leaves all rows; repeat + `Confirm remove` → inline `Removed 3 safe items — freed 51 KB`, removes all three stale rows only, updates totals to `16 items reported` (App data 4.7 MB 3 items; Sandboxes 7 KB 2 items; Temp & agent scratch 27 KB 5 items report only; Repos 51 KB 6 items 2 safe), leaves the live `/tmp/pocockpit-agent-faoFCG` row and all report-only rows intact, and `Clean safe items` disappears. Switching to `Repos`: `Remove` on the orphan worktree → inline `Remove this item?` (a11y `c3-07b-repos-confirm-open`); first `Escape` cancels only the confirm (`c3-08-after-escape1`: Settings stays, Repos rows intact, no confirm); second `Escape` closes Settings back to the seeded Session view (`c3-09-after-escape2`: `Main pane view` present, `Settings tabs` absent) with focus returned to the rail Settings gear (`{'role': 'toggle button', 'name': 'Settings', 'focused': True, 'pressed': False}`).
- **Clip 4 (0–16 s)** — clean Session view → gear opens Settings → Settings `Close` returns to Session view (`c4-01b-after-close`: `Main pane view`, `Footprint Proof Session`); gear opens Settings → clicking rail Project `Footprint Proof` leaves Settings to the Project overview (`TL;DR`, `Project Note`, `Repositories`); gear opens Settings → clicking the Session row `Footprint Proof Session` leaves Settings to the Session view (`c4-03-final`).

## Sandbox and launch commands (actual)

```bash
# from /home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger
./tools/kde-sandbox/kde-harness start --name footprint-proof2 \
  --repo /home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger \
  --out /tmp/footprint-proof2-out
# -> Started Sandbox 'footprint-proof2'; Container kde-sandbox-footprint-proof2 (6291db50e15a)
#    Repo Mount: .../olive-lisbon-badger -> /work ; Outbox: /tmp/footprint-proof2-out -> /out ; 1280x800

./tools/kde-sandbox/kde-harness run --name footprint-proof2 -- bash /out/seed.sh
./tools/kde-sandbox/kde-harness run --name footprint-proof2 -- bash /out/stage_app.sh
./tools/kde-sandbox/kde-harness launch --name footprint-proof2 -- /tmp/run-pocockpit-proof.sh
```

`/work` was the final-HEAD worktree (`119ca10`). `npm run build` inside the Sandbox cannot resolve `/work/node_modules` because the worktree's `node_modules` is a relative symlink (`../../node_modules`) outside the mount; the existing `dist/` was built from the `119ca10` source tree at 19:28:02 +0100, seven seconds before the commit object was created at 19:28:09 +0100. Every source file is older than `dist/main/index.js`, and the staged hashes matched `/work/dist` exactly:

```
34c8b854335bcfe6559282d5f27d2227f3e1c58a3eee0238e9b00bac779d2487  /work/dist/main/index.js
7413b8f216259e6e66271cc4335450d7317bd9808b8c7a893b83dd00eeac4d6b  /work/dist/preload/index.js
7d3d3429d365f960304ba4d8057a548d2c06fcfce7504cbf2327df4eb2904929  /work/dist/renderer/index.html
```

`stage_app.sh` copies `/work/dist` + `package.json` to `/tmp/pocockpit-proof-app` and symlinks `node_modules` to `/out/node_modules` (a copy of the host checkout's `node_modules` placed in the Outbox, since the host primary checkout is read-only and not mounted). Launch wrapper: `/out/node_modules/electron/dist/electron /tmp/pocockpit-proof-app --ozone-platform=wayland --force-renderer-accessibility` (workdir `/work`), with `PI_OFFLINE=1`. No host app, host display, or host input was used. `/work` (worktree) was not modified.

Before clip 1, the seeded focused Session row was clicked once (not recorded) to start its pi worker and create the app's own live agent temp directory `/tmp/pocockpit-agent-faoFCG`. A `node.mojom.NodeService` worker process remained running for the whole proof (`ps` count 1 at clip 3), so the dir was a genuine live runtime dir, not a seeded fixture.

## Seeded fixtures (inside the Sandbox, removed by `seed-fixture.sh`)

`seed-fixture.sh` (attached) resets and creates only Sandbox HOME, Sandbox `/tmp`, and `/run/user/1000` fixtures:

- App state `~/.config/pocockpit/state.json`: one project `Footprint Proof` with Project Directory `/tmp/proof-repo` and Project Branch `feature/proof`; one seeded Session `Footprint Proof Session` (`~/.pi/agent/sessions/seed/seed-session-footprint.jsonl`) focused; `attachments.sessions["seed-session-footprint"].sandboxName = "footprint-proof2"` (attaches the live-Sandbox-named cache dir so it is `Kept`, never safe); window 1220x700.
- App data extra file `~/.config/pocockpit/cache.bin` (3 KB).
- Repos `/tmp/proof-repo`: `master` (default), `feature/proof` (Project Branch → `Kept`), unmerged `wip-proof` (report-only with command `git -C '/tmp/proof-repo' branch -D 'wip-proof'`), merged `merged-proof` checked out in linked worktree `.worktrees/merged-wt` (`Stale` safe), and an unlisted orphan dir `.worktrees/orphan-wt` 51,200 B (`Orphan` safe).
- Sandboxes: `~/.cache/kde-sandbox/footprint-proof2/out/proof-live-note.txt` 2 KB (live Sandbox-name outbox dir, attached → `Kept` info, never offered for removal); `~/.cache/kde-sandbox/stale-proof-box/out/old-log.txt` 8 KB (orphan → `Orphan` safe); `/run/user/1000/pocockpit-sandbox-snapshots/{state.json,nested-ready.json}` 5 KB (report-only `Runtime state for stopped Sandboxes`).
- Temp & agent scratch: `/tmp/pocockpit-agent-proof-stale-{alpha,beta,gamma}` 30,000/16,000/5,000 B (`Stale` safe); report-only `/tmp/jiti` 12,288 B, `/tmp/pi-subagents-uid-1000` 6,144 B (plus 200,020 tiny empty files under `many/` so the scan takes ~0.7–1.5 s and the `Scanning…`/`Refreshing…` transients are observable), `/tmp/pi-bash-00ff12ab.log` 2,560 B, `~/workspace/proof/proof-note.md` 1,536 B.
- Pi settings/models copied from `tools/kde-sandbox/proofs/questionnaire-ui/{mock-settings.json,mock-models.json}` into `~/.pi/agent/`.

The app's own pi runtime created `/tmp/pocockpit-agent-faoFCG`; at `119ca10` it is reported as info `Live — referenced by a Running Session` (pill `Live`), is not counted as safe, has no `Remove`, and survived the Temp group cleanup. The seeded stale dirs remained `Stale` safe and were removed.

## a11y text assertions (quoted observed text)

Full pass/fail list: `a11y-assertions.txt` (51 lines, every row PASS, 0 failures). Key observed text:

- Session view before Settings: headings `Pocockpit`, `Footprint Proof`, `Footprint Proof Session`; tab list `Main pane view` with tabs `Project`, `Terminal`, `Questions 0`, `Artifacts 0`, `Sandboxes 0`.
- Settings General: heading `Settings`; paragraph `App preferences and what Pocockpit leaves on your computer`; button `Close`; tabs `General`, `Appearance`, `Skills`, `Footprint`; heading `General`; paragraph `Nothing here yet. This is a placeholder for future settings content.`; `Main pane view` absent.
- Appearance: heading `Appearance`; same placeholder text. Skills: heading `Skills`; paragraph `A Skills section would live here later.`
- Footprint scanning (`c1-03c-scanning`): section/static `Scanning…`; `0 items reported`; groups `0 items kept`. Scanned (`c1-04-footprint-scanned`): `20 items reported`; group buttons `App data 4.5 MB 3 items report only`, `Sandboxes 15 KB 3 items 1 safe`, `Temp & agent scratch 78 KB 8 items 3 safe`, `Repos 51 KB 6 items 2 safe`; heading `Sandboxes`; `Scanned just now`; button `Refresh`; `Clean safe items`.
- Sandboxes rows (`c1-07-sandboxes`): `~/.cache/kde-sandbox/footprint-proof` + `Sandbox Attachment — kept` + `2 KB` + `Kept` (no `Remove`); `~/.cache/kde-sandbox/stale-proof-box` + `Orphan outbox/logs — no live Sandbox, no Sandbox Attachment` + `8 KB` + `Orphan` + `Remove`; `/run/user/1000/pocockpit-sandbox-snapshots` + `Runtime state for stopped Sandboxes` + `5 KB` + `Report only` + command `rm -rf '/run/user/1000/pocockpit-sandbox-snapshots'` + `Copy` (no `Remove`). Clipboard after clip 1 verified via `wl-paste -n`: `git -C '/tmp/proof-repo' branch -D 'wip-proof'`; Copy button text `Copied`.
- Single safe item (`c1-08..c1-11`): `Remove this item?` + `Confirm remove` + `Cancel`; after Cancel the row remains; after Confirm: `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB`, `19 items reported`, Sandboxes `7 KB 2 items report only`, no `Remove`/`Clean safe items` in Sandboxes, `stale-proof-box` row absent, `Kept` + `Report only` rows intact.
- Refresh in-flight (`c2-03b-refreshing` + `refresh-probe.json`): section/static `Refreshing…`, button `Refreshing…`; AT-SPI probe snapshots at 10 fps show a `section` with `busy: true` and the `Refreshing…` button with `enabled: false` (6 busy snapshots, 6 disabled-button snapshots across 22 poll snapshots). After Refresh: `Rescanned just now — no changes`; General placeholder then Footprint results retained (`19 items reported`) with no scanning placeholder.
- Temp group before cleanup (`c3-01-temp`): `Temp & agent scratch`, `Clean safe items`, `/tmp/pocockpit-agent-faoFCG` + `Live — referenced by a Running Session` + `4 KB` + `Live` (item has no buttons); `/tmp/pocockpit-agent-proof-stale-alpha` + `Stale — not referenced by any Running Session` + `30 KB` + `Stale` + `Remove`; same for beta/gamma; `/tmp/pi-subagents-uid-1000` + `Subagent runs` + `7 KB` + `Report only` + `Copy` (no `Remove`).
- Group cleanup (`c3-03..c3-06`): `Remove 3 safe items (51 KB)?` + `Confirm remove` + `Cancel`; after Cancel all three `Stale` rows and `Clean safe items` remain (`Remove 3 safe items`/`Confirm remove` absent); after Confirm: `Removed 3 safe items — freed 51 KB`, `16 items reported`, Temp `27 KB 5 items report only` (no `safe` tag), live `/tmp/pocockpit-agent-faoFCG` row + pill `Live` + report-only rows intact, no `Clean safe items` button and no `Remove` button anywhere in Temp.
- Repos item + Escape ordering (`c3-07b`, `c3-08`, `c3-08b`, `c3-09`, `focus-after-escape2`): `Remove this item?` + `Confirm remove` + `Cancel`; after Escape 1 `Remove this item?`/`Confirm remove` absent while `Settings`, `Repos`, `Clean safe items`, Repos rows remain and `Main pane view` absent; after Escape 2 `Main pane view` + `Footprint Proof Session` present and `Settings tabs`/`Remove this item?` absent. Focus probe: `{'role': 'toggle button', 'name': 'Settings', 'focused': True, 'pressed': False, 'enabled': True}`.
- Close / rail exits (`c4-00`, `c4-01`, `c4-01b`, `c4-02`, `c4-03`): Close → `Main pane view` present, `Settings tabs` absent; rail Project `Footprint Proof` → headings `TL;DR`, `Project Note`, `Repositories`, `Settings tabs` absent; Session row → `Footprint Proof Session` + `Main pane view`, `Settings tabs` absent.

## Filesystem outcome checks (inside Sandbox after confirmations)

Clip 1 after single-item Confirm remove:

```
GONE /home/sandbox/.cache/kde-sandbox/stale-proof-box
EXISTS /home/sandbox/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt
EXISTS /run/user/1000/pocockpit-sandbox-snapshots/state.json
EXISTS /tmp/pocockpit-agent-faoFCG
```

Clip 3 after Temp group `Clean safe items` Confirm and after both Escapes (nothing deleted by Escape):

```
GONE   /tmp/pocockpit-agent-proof-stale-alpha
GONE   /tmp/pocockpit-agent-proof-stale-beta
GONE   /tmp/pocockpit-agent-proof-stale-gamma
EXISTS /tmp/pocockpit-agent-faoFCG          # app-created live agent temp dir survived cleanup
EXISTS /tmp/jiti
EXISTS /tmp/pi-subagents-uid-1000
EXISTS /tmp/pi-bash-00ff12ab.log
EXISTS /home/sandbox/workspace/proof/proof-note.md
EXISTS /home/sandbox/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt
EXISTS /run/user/1000/pocockpit-sandbox-snapshots/state.json
EXISTS /tmp/proof-repo/.worktrees/orphan-wt   # Repos item confirm escaped; not deleted
EXISTS /tmp/proof-repo/.worktrees/merged-wt   # Repos group not cleaned
git -C /tmp/proof-repo branch: feature/proof, master, merged-proof, wip-proof   # branches intact
git -C /tmp/proof-repo worktree list: only /tmp/proof-repo (master) and .worktrees/merged-wt (merged-proof)
LIVE_DIR_CONTENT /tmp/pocockpit-agent-faoFCG: models.json -> ~/.pi/agent/models.json, pi-subagents/, sessions -> ~/.pi/agent/sessions, settings.json (4289 B)
```

After the extra post-clip Repos confirm-cancel check, `/tmp/proof-repo/.worktrees/{orphan-wt,merged-wt}` and `/tmp/pocockpit-agent-faoFCG` still existed. The Clipboard check after clip 1 showed `git -C '/tmp/proof-repo' branch -D 'wip-proof'`; the report-only `wip-proof` branch still exists.

## Known limits and notes

- **Podman/Live Sandbox status in the Nested Sandbox**: `podman` cannot run nested (`newuidmap: write to uid_map failed: Operation not permitted`), so the app's `podman`-derived `Live` Sandbox row and stopped-container report-only row cannot be observed live. The live-Sandbox-named outbox dir is instead attached via state (`Sandbox Attachment — kept`, status `Kept`, info) and was never marked safe, never offered for removal, and never deleted. Unit tests (`tests/footprint-main.test.ts`, `footprint-cleanup.test.ts`) cover the `liveSandboxNames`/podman branches.
- **Transient states**: `Scanning…`/`Refreshing…` last well under a second to ~1.5 s because the report-only subagent fixture has 200,020 files. Both are in the clips (clip 1 scanning; clip 2 in-flight refresh frame at ~7.6 s showing dimmed results and disabled `Refreshing…`), `c1-03c-scanning` and `c2-03b-refreshing` a11y snapshots contain `Scanning…`/`Refreshing…`, and `refresh-probe.json` (polled AT-SPI, attached) records `busy: true` and `enabled: false` for the `Refreshing…` button. The `refresh-probe.json` pass was run as explicit Refresh clicks on the same running app/HEAD/fixtures after clip 2 (same screen state as clip 2), not simultaneously with the clip-2 recording; clip 2's own a11y snapshot `c2-03b-refreshing` also captured `Refreshing…`.
- **AT-SPI transient gaps**: after fast DOM re-renders the accessibility tree sometimes returned partial/empty nodes for ~0.2–1 s (e.g. during the scan/refresh transition); the proof driver retried clicks and read post-state trees, and the `refresh-probe` polling / video frames cover the transient. All assertion rows are from complete post-state trees except the documented partial transition snapshots (`c1-03c-scanning` has the scanning status with `0 items reported`; `c2-03b-refreshing` has the in-flight status).
- **Group cleanup partial-failure path** (one item fails while others are removed) was not reproduced live; it is covered by unit tests. In this live cleanup all three requested safe Temp items were removed.
- **Clip 1 duration**: clip 1 uses the full 30 s recorder ceiling because of robust a11y-driven clicks; the final `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB` state is visible in the 29.5 s frame and fully asserted in `c1-11-final.json` captured immediately after the recording stop.
- **Dist provenance**: the Sandbox could not rebuild due to the worktree's `node_modules` symlink pointing outside the mount; the pre-existing `dist/` built from the `119ca10` source tree was verified newer than every source file and its hashes are recorded above. No files in the worktree or primary checkout were changed.
- **Recorder limits**: silent VP9 WebM, 1–30 s ceiling, 2–15 fps; no audio, no automatic GIF. Clips use 10 fps; clip 1 reaches the 30 s ceiling. GitHub renders GIFs inline; raw WebM files are attached for exact frame review; `ffprobe` metadata is in the Clip table above.

## How to inspect / verify

1. Open the four GIFs inline (or the WebM files) and compare against the state lists above. Real app chrome (titlebar, rail, session list, Settings full page, Plasma bottom panel/dock/tray) is visible at normal zoom.
2. Read `a11y-assertions.txt` for the machine-checked text assertions (51 PASS, 0 FAIL) and `refresh-probe.json` for the in-flight Refresh AT-SPI state.
3. Reproduce fixtures with `seed-fixture.sh` in a fresh Sandbox started with `--repo .../olive-lisbon-badger`, stage with `stage_app.sh` (requires host `node_modules` copied to the Outbox because of the symlink), click the seeded Session row to start its worker, and launch the wrapper as above.
4. Limitations to keep in mind are listed in Known limits (podman unavailable in the Nested Sandbox; transient a11y tree gaps; partial-failure path unit-tested only; clip 1 reaches the 30 s ceiling; refresh probe run in a separate explicit pass).

## Stop command

```bash
./tools/kde-sandbox/kde-harness stop --name footprint-proof2
```
