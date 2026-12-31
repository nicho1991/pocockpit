# Settings + Footprint — live GUI proof (PR #158, ticket #157)

Captured on final integration HEAD `f4f2614` (worktree `/home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger`, branch `feat/olive-lisbon-badger`) inside the isolated KDE Sandbox `footprint-proof` (`pocockpit/tools/kde-sandbox/kde-harness`, Nested Desktop 1280x800, Fedora 43 KDE Plasma). Host desktop was not used.

## Result

All live states below were exercised through the real app renderer/main process and asserted as text against `kde-harness a11y` (AT-SPI). Four short sequential clips cover the complete journey: Settings full page + Footprint first scan + Copy + single safe-item remove (clip 1); explicit Refresh + `Rescanned just now — no changes` + tab-switch retention (clip 2); Repos group `Clean safe items` cancel/confirm + `Removed 2 safe items — freed 51 KB` + Escape ordering (clip 3); Close button + rail Project/Session exit (clip 4). Raw recordings and GIFs are attached next to this manifest.

## Clips

| Clip | File | Duration | FPS | Frames | Resolution | Size |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `c1-settings-footprint.webm` / `.gif` | 25.6 s | 10 | 256 | 1280x800 (VP9) | 856,719 B (GIF 948,692 B) |
| 2 | `c2-refresh-tabs.webm` / `.gif` | 7.1 s | 10 | 71 | 1280x800 (VP9) | 799,943 B (GIF 1,350,593 B) |
| 3 | `c3-group-cleanup-escape.webm` / `.gif` | 26.0 s | 10 | 260 | 1280x800 (VP9) | 1,242,292 B (GIF 1,637,575 B) |
| 4 | `c4-close-rail-exit.webm` / `.gif` | 14.9 s | 10 | 149 | 1280x800 (VP9) | 1,009,821 B (GIF 1,410,131 B) |

Frame counts/durations from `kde-harness record-stop`; cross-checked with `ffprobe` (`r_frame_rate=10/1`, `avg_frame_rate=10/1`, width 1280, height 800, codec vp9, container duration matching `frames/fps`; ffprobe reports `nb_frames=N/A` for WebM). GIFs derived on the host: `fps=10,scale=960:-1:flags=lanczos,palettegen max_colors=128` + `paletteuse dither=bayer`.

### What each clip shows

- **Clip 1 (0–26 s)** — starts on the seeded Session view (`Footprint Proof Session`, main tab bar `Project | Terminal | Questions 0 | Artifacts 0 | Sandboxes 0`). Rail gear opens Settings as a full main-pane page (`Settings`, subtitle `App preferences and what Pocockpit leaves on your computer`, `Close`, tabs `General | Appearance | Skills | Footprint`; session tab bar hidden). `General` placeholder, `Appearance` placeholder, `Skills` placeholder (`A Skills section would live here later.`). First open of `Footprint` starts the automatic scan: the `Scanning your computer for Pocockpit footprint…` placeholder with `Scanning…` disabled refresh label is visible (~8–9 s, confirmed in frames), then results (`Scanned just now`, 21 items reported, four groups with counts/sizes/safe tags, `Sandboxes` selected by default). Repos group rows; `Copy` on report-only `wip-proof` command → button reads `Copied` (~12–14 s, confirmed in crop frames). Sandboxes group: `Remove` on orphan outbox → inline `Remove this item?` / `Confirm remove` / `Cancel`; `Cancel` closes leaving the row; `Remove` → `Confirm remove` → inline `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB`; totals/counts/safe tags update, `Clean safe items` disappears once Sandboxes has no safe items, and the attached sandbox (`~/.cache/kde-sandbox/footprint-proof`, `Kept`) plus report-only runtime snapshot remain.
- **Clip 2 (0–7 s)** — starts on Footprint results (`Scanned just now`, Temp group visible). Clicking `Refresh` shows disabled `Refreshing…` with spinner plus dimmed results (`aria-busy` wrapper; see probe below), then `Rescanned just now — no changes`. Switching to `General` shows the placeholder; switching back to `Footprint` restores the retained results and `Rescanned just now — no changes` without rescanning (no scanning placeholder).
- **Clip 3 (0–26 s)** — Repos group: `Clean safe items` with count pill opens inline `Remove 2 safe items (51 KB)?` / `Confirm remove` / `Cancel`; `Cancel` closes with both rows intact; repeat and `Confirm remove` shows inline `Removed 2 safe items — freed 51 KB`, removes both safe rows, updates counts (19 items reported) and leaves report-only `wip-proof` row+command and `Kept` Project/Default/Merged branches intact; `Clean safe items` disappears. Switching to `Temp & agent scratch`: `Remove` opens the inline item confirm; first `Escape` cancels only the confirm (Settings stays, Temp rows and files remain); second `Escape` closes Settings back to the seeded Session view with focus returned to the rail Settings gear.
- **Clip 4 (0–15 s)** — clean Session view → gear opens Settings → Settings `Close` returns to Session view; gear opens Settings → clicking rail Project `Footprint Proof` leaves Settings to the Project overview (`TL;DR`, `Project Note`, `Repositories`); gear opens Settings → clicking the Session row `Footprint Proof Session` leaves Settings to the Session view.

## Sandbox and launch commands (actual)

```bash
# from /home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger
./tools/kde-sandbox/kde-harness start --name footprint-proof \
  --repo /home/nicholas/workspace/pocockpit/.worktrees/olive-lisbon-badger \
  --out /tmp/footprint-proof-out
# -> Started Sandbox 'footprint-proof'; container kde-sandbox-footprint-proof (5a000b34b35c)
#    Repo Mount: .../olive-lisbon-badger -> /work ; Outbox: /tmp/footprint-proof-out -> /out ; 1280x800

./tools/kde-sandbox/kde-harness run --name footprint-proof -- bash /out/seed.sh
./tools/kde-sandbox/kde-harness run --name footprint-proof -- bash /out/stage_app.sh
./tools/kde-sandbox/kde-harness launch --name footprint-proof -- /tmp/run-pocockpit-proof.sh
```

`/work` was the final-HEAD worktree (`f4f2614`). `npm run build` inside the Sandbox cannot resolve `/work/node_modules` because the worktree's `node_modules` is a relative symlink (`../../node_modules`) to the primary checkout, which is outside the Sandbox mount; the existing `dist/` in the worktree was built after `f4f2614` (18:44 > commit 18:43) and no source file is newer than `dist`. Its hashes matched the staged copy and the app ran from that `dist`:

```
7d5be012c9aba59419835ae70f48bf84fc894aa2ac85c6562457dd8422b60a69  /work/dist/main/index.js
7413b8f216259e6e66271cc4335450d7317bd9808b8c7a893b83dd00eeac4d6b  /work/dist/preload/index.js
7d3d3429d365f960304ba4d8057a548d2c06fcfce7504cbf2327df4eb2904929  /work/dist/renderer/index.html
```

`stage_app.sh` copies `/work/dist` + `package.json` to `/tmp/pocockpit-proof-app` and symlinks `node_modules` to `/out/node_modules` (a copy of the host checkout's `node_modules` placed in the Sandbox Outbox, since the host primary checkout is read-only and not mounted). Launch wrapper: `/out/node_modules/electron/dist/electron /tmp/pocockpit-proof-app --ozone-platform=wayland --force-renderer-accessibility` (workdir `/work`), with `PI_OFFLINE=1`. No host app, host display, or host input was used. `/work` (worktree) was not modified.

## Seeded fixtures (inside the Sandbox, removed by `seed-fixture.sh`)

`seed-fixture.sh` (attached) resets and creates only Sandbox HOME, Sandbox `/tmp`, and `/run/user/1000` fixtures:

- App state `~/.config/pocockpit/state.json`: one project `Footprint Proof` with Project Directory `/tmp/proof-repo` and Project Branch `feature/proof`; one seeded Session `Footprint Proof Session` (`~/.pi/agent/sessions/seed/seed-session-footprint.jsonl`) focused; `attachments.sessions["seed-session-footprint"].sandboxName = "footprint-proof"` (attaches the live-Sandbox-named cache dir so it is `Kept`, never safe); window 1220x700.
- App data extra file `~/.config/pocockpit/cache.bin` (3 KB).
- Repos `/tmp/proof-repo`: `master` (default), `feature/proof` (Project Branch → `Kept`), unmerged `wip-proof` (report-only with command `git -C '/tmp/proof-repo' branch -D 'wip-proof'`), merged `merged-proof` checked out in linked worktree `.worktrees/merged-wt` (`Stale` safe), and an unlisted orphan dir `.worktrees/orphan-wt` 51,200 B (`Orphan` safe).
- Sandboxes: `~/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt` 2 KB (live Sandbox-name outbox dir, attached → `Kept` info, never offered for removal); `~/.cache/kde-sandbox/stale-proof-box/out/old-log.txt` 8 KB (orphan → `Orphan` safe); `/run/user/1000/pocockpit-sandbox-snapshots/{state.json,nested-ready.json}` 5 KB (report-only `Runtime state for stopped Sandboxes`).
- Temp & agent scratch: `/tmp/pocockpit-agent-proof-stale-{alpha,beta,gamma}` 30,000/16,000/5,000 B (`Stale` safe); report-only `/tmp/jiti` 12,288 B, `/tmp/pi-subagents-uid-1000` 6,144 B (plus 200,020 tiny empty files under `many/` so the scan takes ~0.7 s and the `Scanning…`/`Refreshing…` transients are observable), `/tmp/node-compile-cache` (created by the Electron/Node runtime, ~280 KB), `/tmp/pi-bash-00ff12ab.log` 2,560 B, `~/workspace/proof/proof-note.md` 1,536 B.
- Pi settings/models copied from `tools/kde-sandbox/proofs/questionnaire-ui/{mock-settings.json,mock-models.json}` into `~/.pi/agent/`.

The app's own pi runtime also created `/tmp/pocockpit-agent-1z4Qao`; the scanner classified it `Stale` as well, so Temp showed 9 items / 4 safe (3 seeded + this app-created dir). See Known limits.

## a11y text assertions (quoted observed text)

Full pass/fail list: `a11y-assertions.txt` (every row PASS; 29 state snapshots, 0 missing/unexpected). Key observed text:

- Session view before Settings: headings `Pocockpit`, `Footprint Proof`, `Footprint Proof Session`; tab list `Main pane view` with tabs `Project`, `Terminal`, `Questions 0`, `Artifacts 0`, `Sandboxes 0`.
- Settings General: heading `Settings`; paragraph `App preferences and what Pocockpit leaves on your computer`; button `Close`; tabs `General`, `Appearance`, `Skills`, `Footprint`; heading `General`; paragraph `Nothing here yet. This is a placeholder for future settings content.`; `Main pane view` absent.
- Appearance: heading `Appearance`; same placeholder text.
- Skills: heading `Skills`; paragraph `A Skills section would live here later.`
- Footprint scanning (observed in clip 1 frames and rehearsal a11y `r-02-scanning`): status `Scanning…`; button `Scanning…`; placeholder `Scanning your computer for Pocockpit footprint…`; hint `App data, Sandboxes, Temp & agent scratch, and Repos in Project Directories.`
- Footprint scanned (`c1-04-footprint-scanned`): `21 items reported`; group buttons `App data 4.5 MB 3 items report only`, `Sandboxes 15 KB 3 items 1 safe`, `Temp & agent scratch 358 KB 9 items 4 safe`, `Repos 51 KB 6 items 2 safe`; heading `Sandboxes`; `Scanned just now`; button `Refresh`; button `Clean safe items`; rows `~/.cache/kde-sandbox/footprint-proof` + `Sandbox Attachment — kept` + `2 KB` + `Kept`; `~/.cache/kde-sandbox/stale-proof-box` + `Orphan outbox/logs — no live Sandbox, no Sandbox Attachment` + `8 KB` + `Orphan` + `Remove`; `/run/user/1000/pocockpit-sandbox-snapshots` + `Runtime state for stopped Sandboxes` + `5 KB` + `Report only` + command `rm -rf '/run/user/1000/pocockpit-sandbox-snapshots'` + `Copy`.
- Repos rows (`c1-05-repos` / `c3-01-repos`): `/tmp/proof-repo/.worktrees/orphan-wt` `Orphan dir — not listed by git worktree list` `Orphan`; `/tmp/proof-repo/.worktrees/merged-wt` `Stale linked worktree — merged-proof merged into master` `Stale`; `/tmp/proof-repo — feature/proof` `Project Branch — default and Project Branches are never offered for cleanup` `Kept`; `/tmp/proof-repo — master` `Default branch — never offered for cleanup` `Kept`; `/tmp/proof-repo — merged-proof` `Merged branch — checked out in a worktree` `Kept`; `/tmp/proof-repo — wip-proof` `Unmerged local branch` `Report only` with command `git -C '/tmp/proof-repo' branch -D 'wip-proof'` + `Copy`.
- Copy feedback (`r-04-copied`): button name/text `Copied`. Clipboard after clip 1 verified with `wl-paste -n`: `git -C '/tmp/proof-repo' branch -D 'wip-proof'`.
- Single safe item (`c1-08..c1-11`): `Remove this item?` + `Confirm remove` + `Cancel`; after Cancel the `Orphan outbox/logs — no live Sandbox, no Sandbox Attachment` row remains; after Confirm: `Removed ~/.cache/kde-sandbox/stale-proof-box — freed 8 KB`, `20 items reported`, group tags `1 safe` gone from Sandboxes, `Kept` live/attached row and `Report only` runtime snapshot remain, `Remove`/`Clean safe items` controls gone from Sandboxes.
- Refresh in-flight (`refresh-fast3` a11y + `refresh-probe.json` AT-SPI state probe while the scan was running): status text `Refreshing…`; button `Refreshing…` with `enabled: False`; a section node with `busy: True` (the `aria-busy` wrapper) and dimmed results visible in clip 2 frames. After scan: `Rescanned just now — no changes` (`c2f-final`), Temp rows retained; General placeholder shown then Footprint results retained after tab switch (`c2f-final`, frames).
- Group cleanup (`c3-02..c3-05`): `Remove 2 safe items (51 KB)?` + `Confirm remove` + `Cancel`; after Cancel both `Orphan`/`Stale` rows still present; after Confirm: `Removed 2 safe items — freed 51 KB`, `19 items reported`, Repos rows `Kept`/`Report only` intact, `Clean safe items` and both safe rows absent.
- Escape ordering (`c3-06`, `c3-07-after-escape1`, `c3-08-final`, `focused_node.py`): confirm open shows `Remove this item?`; after Escape 1, `Remove this item?`/`Confirm remove` absent while headings still `Pocockpit`, `Footprint Proof`, `Settings`, `Temp & agent scratch`, `Clean safe items` and the Temp rows are present; after Escape 2, headings are `Pocockpit`, `Footprint Proof`, `Footprint Proof Session`, `Main pane view` present, `Settings tabs`/`Remove this item?` absent. Focus probe: `{'role': 'toggle button', 'name': 'Settings', 'focused': True, 'pressed': False, 'enabled': True}` (aria-pressed false).
- Close / rail exit (rehearsal a11y `r-19..r-21` and clip 4): Settings `Close` → `Main pane view` present and `Settings tabs` absent; rail Project `Footprint Proof` → headings `TL;DR`, `Project Note`, `Repositories` and `Settings tabs` absent; Session row → `Footprint Proof Session` + `Main pane view` and `Settings tabs` absent.

## Filesystem outcome checks (inside Sandbox after confirmations)

Clip 1 after single-item Confirm remove:

```
GONE /home/sandbox/.cache/kde-sandbox/stale-proof-box
EXISTS /home/sandbox/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt
EXISTS /run/user/1000/pocockpit-sandbox-snapshots/state.json
```

Clip 3 after Repos group `Clean safe items` Confirm and after both Escapes (nothing deleted by Escape):

```
GONE   /tmp/proof-repo/.worktrees/orphan-wt
GONE   /tmp/proof-repo/.worktrees/merged-wt
EXISTS /tmp/pocockpit-agent-proof-stale-alpha
EXISTS /tmp/pocockpit-agent-proof-stale-beta
EXISTS /tmp/pocockpit-agent-proof-stale-gamma
EXISTS /tmp/jiti
EXISTS /tmp/pi-subagents-uid-1000
EXISTS /tmp/node-compile-cache
EXISTS /tmp/pi-bash-00ff12ab.log
EXISTS /home/sandbox/workspace/proof/proof-note.md
EXISTS /home/sandbox/.cache/kde-sandbox/stale-proof-box        # seeded in clip 2/3 run; not removed
EXISTS /home/sandbox/.cache/kde-sandbox/footprint-proof/out/proof-live-note.txt
git -C /tmp/proof-repo branch: feature/proof, master, merged-proof, wip-proof   # branches intact
git -C /tmp/proof-repo worktree list: only /tmp/proof-repo (branch refs/heads/master)
```

Also verified after clip 3: Temp single-item Cancel (Escape) left the Temp safe dirs untouched (above), and Repos report-only `wip-proof` branch still exists. Rehearsal filesystem checks gave the same outcomes (stale outbox gone; live dir/report items intact; three stale temp dirs gone on group cleanup with report items intact; orphan/merged worktrees gone while branches remained).

## Known limits and notes

- **Podman/Live Sandbox status in the Nested Sandbox**: `podman` is installed in the Sandbox image but cannot run nested (`newuidmap: write to uid_map failed: Operation not permitted`), so the app's `podman`-derived `Live` Sandbox row and the stopped-container report-only row cannot be observed live. The live-Sandbox-named outbox dir is instead attached via state (`Sandbox Attachment — kept`, status `Kept`, info) and was never marked safe, never offered for removal, and never deleted. Unit tests (`tests/footprint-main.test.ts`, `footprint-cleanup.test.ts`) cover the `liveSandboxNames`/podman branches. The actual outer Sandbox Outbox is mounted at `/out`, not under the app's `~/.cache/kde-sandbox`, so the seeded `~/.cache/kde-sandbox/footprint-proof` stands in for that directory; it is not the host live outbox path.
- **Transient states**: `Scanning…`/`Refreshing…` last ~0.7 s because of the large report-only subagent fixture directory; without it the scan is <100 ms. Both are in the clips (clip 1 scanning placeholder; clip 2 in-flight refresh), and `Refreshing…` also has an AT-SPI state probe (`refresh-probe.json`, attached) showing `busy: True` and `enabled: False`. The final clip 1 run's saved a11y snapshots do not include the scanning moment (captured in clip 1 frames and rehearsal `r-02-scanning` a11y at the same HEAD/fixtures).
- **AT-SPI transient gaps / click retries**: after a fast DOM re-render the a11y tree occasionally lagged or returned a partial tree for ~0.5–1 s; the proof driver re-read a11y and retried the click, and the clip 3 log shows one initial `NO MATCH` then a successful Repos click (clip 3 video includes that ~1 s dwell). All assertions listed above are from complete post-state trees (except the intentionally omitted partial `c3-00-before-repos.json`, which had 57 nodes before the retry).
- **Group cleanup partial-failure path** (one item fails while others are removed) was not reproduced live; it is covered by unit tests. In all live group cleanups every requested safe item was removed.
- **App-created agent temp dir**: the pi runtime created `/tmp/pocockpit-agent-1z4Qao`; the scanner listed it as `Stale` safe (Temp 9 items / 4 safe). This is product behaviour observed, not a seeded fixture; it is worth a product look if the focused-session worker's temp dir should be treated as live. It was not removed in the recorded clips.
- **Dist provenance**: the Sandbox could not rebuild due to the worktree's `node_modules` symlink pointing outside the mount; the pre-existing `dist/` was verified newer than all sources at `f4f2614` and its hashes are recorded above. No files in the worktree or primary checkout were changed.
- **Recorder limits**: silent VP9 WebM, 1–30 s ceiling, 2–15 fps; no audio, no automatic GIF. Clips use 10 fps and stay under the ceiling. GitHub renders GIFs inline; raw WebM files are attached for exact frame review; `ffprobe` metadata is in the Clip table above.

## How to inspect / verify

1. Open the four GIFs inline (or the WebM files) and compare against the state lists above. Real app chrome (titlebar, rail, session list, Settings full page, Plasma bottom panel/dock/tray) is visible at normal zoom.
2. Read `a11y-assertions.txt` for the machine-checked text assertions (all PASS) and `refresh-probe.json` for the in-flight Refresh state.
3. Reproduce fixtures with `seed-fixture.sh` in a fresh Sandbox started with `--repo .../olive-lisbon-badger`, stage with `stage_app.sh` (requires host `node_modules` copied to the Outbox because of the symlink), and launch the wrapper as above.
4. Limitations to keep in mind are listed in Known limits (podman unavailable in the Nested Sandbox; transient a11y tree gaps; partial-failure path unit-tested only; app-created stale temp dir).
