# PR #147 live proof — static amber waiting dot (KDE Sandbox Nested Desktop)

Capture date: 2026-12-31. Branch `feat/plum-perth-tapir`, final HEAD `0e81070`
(clean worktree; no product source modified; nothing committed).

## Result

One 10.2 s click-through clip of the real built Pocockpit app in the outer KDE
Sandbox Nested Desktop (`workspace-dzdmk7`, 1280×800), showing a Session with a
Pending Questionnaire as a **static amber "waiting for your answer" dot** on:

- its **Project rail icon** while another Project/Session (Atlas) is selected and
  focused — visible from another Project;
- its **Sidebar Session row** and **Project rail icon** when the waiting Project
  (Beacon) is selected;
- alongside the unchanged **Questions tab pending badge (`Questions 1`)** and
  **terminal waiting banner / paused input**;
- with **no trailing pending-Questionnaire marker** (a11y has no
  `Pending Questionnaire` node; visually only the single left status dot).

The amber dot is static: the dot pixels are byte-identical at t=6.0 s, 8.0 s, and
9.5 s in the waiting view (no blink/pulse).

## Environment

- Sandbox: `workspace-dzdmk7` (Session Sandbox, Live), Repo Mount `/work` =
  `/home/nicholas/workspace`, Outbox `/out` =
  `/home/nicholas/.cache/kde-sandbox/workspace-dzdmk7/out`.
- Nested Desktop: Fedora 43 Kinoite rootless-Podman container, nested KWin +
  Plasma shell; wallpaper and bottom panel (launcher/task manager/tray/clock)
  visible in all frames.
- App: real `dist/` built from worktree
  `/work/pocockpit/.worktrees/plum-perth-tapir` (HEAD `0e81070`), Electron
  `--ozone-platform=wayland --force-renderer-accessibility`; app window
  `Pocockpit` 1100×750 at `(90,2)`, default light theme.
- Real app runtime: main process, renderer, Session Worker, pi runtime,
  `questionnaire` tool extension, IPC, and `state.json` persistence unchanged.
- Model: deterministic local OpenAI-compatible mock (`mock-1`,
  `tools/kde-sandbox/proofs/questionnaire-ui/mock_llm.py`) whose
  `QUESTIONNAIRE-DEMO` turn calls the real `questionnaire` tool with two
  Questions, recommendations, and a context note.
- Seed: two Projects with one seeded pi Session each — **Atlas** (`proj-atlas`,
  `/tmp/proof-atlas`, Session `Atlas Kickoff`) and **Beacon** (`proj-beacon`,
  `/tmp/proof-beacon`, Session `Beacon Release`). `state.json` starts selected on
  Atlas / focused `Atlas Kickoff`.
- Why the pending Questionnaire is created live: `parseQuestionnairesState`
  deliberately converts persisted `Pending` records to `Stale` on load
  (`stalePersistedRecord`), so a seeded pending record cannot show as waiting.
  The waiting state in this proof comes from a real live `questionnaire` tool
  call in the running unit/session.

## Exact commands

From `/home/nicholas/workspace/pocockpit/.worktrees/plum-perth-tapir` (host) and
the Session Sandbox tools (`workspace-dzdmk7`):

```bash
# 1. Stage the real built app with two Projects/Sessions (script in this dir).
sandbox_run: python3 /out/proof-147/stage_two_projects.py
# wrote /tmp/pocockpit-q-mock, /tmp/pi-q-agent (2 sessions + mock models),
# dirs /tmp/proof-atlas and /tmp/proof-beacon, and
# /home/sandbox/.config/pocockpit/state.json (Atlas selected/focused).

# 2. Start the scripted mock model inside the Sandbox.
sandbox_run: sh -c 'nohup python3 /tmp/pocockpit-q-mock/mock_llm.py --port 8899 \
  --log /tmp/pocockpit-q-mock-state/llm-log.jsonl \
  >/tmp/pocockpit-q-mock-state/mock-llm.out 2>&1 &'
# -> "mock LLM listening on http://127.0.0.1:8899/v1"

# 3. Launch the app in the Nested Desktop.
sandbox_launch: /tmp/pocockpit-q-mock/run-app.sh
# -> pid 383, window "Pocockpit" @ (90,2) 1100x750

# 4. Prepare the waiting state in Beacon (not recorded).
#    Click Beacon rail (117,107) -> click "Beacon Release" row (252,149)
#    -> click terminal (700,400) -> type QUESTIONNAIRE-DEMO -> key Return.
#    Asserted via llm-log.jsonl, state.json, and sandbox_a11y (see below).

# 5. Set the clip's opening state: non-waiting Project/Session in front.
#    Click Atlas rail (117,64) -> click "Atlas Kickoff" row (252,149).

# 6. Record one click-through clip (harness sequence in one host bash command;
#    wall-clock recording, so clicks/sleeps are chained).
./tools/kde-sandbox/kde-harness record-start --name workspace-dzdmk7 \
  --duration 15 --fps 10 \
  /home/nicholas/.cache/kde-sandbox/workspace-dzdmk7/out/pr147-waiting-dot-clickthrough.webm
sleep 2.0   # Atlas focused: Beacon rail amber, Atlas row idle
./tools/kde-sandbox/kde-harness click --name workspace-dzdmk7 117 107   # Beacon rail
sleep 2.2   # Beacon Project overview: rail + Beacon row amber
./tools/kde-sandbox/kde-harness click --name workspace-dzdmk7 200 150   # Beacon Release row
sleep 5.0   # Beacon Session: row amber, Questions 1, terminal banner
./tools/kde-sandbox/kde-harness record-stop --name workspace-dzdmk7
# -> duration 10.2, fps 10, frames 102

# 7. Derive assets on the host (ffmpeg 7.1.5).
ffmpeg -y -i pr147-waiting-dot-clickthrough.webm -vf \
  "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" \
  pr147-waiting-dot-clickthrough.gif
ffmpeg -y -i pr147-waiting-dot-clickthrough.webm \
  -vf "fps=1,scale=400:-1,tile=4x3" -frames:v 1 contact-sheet.png
ffmpeg -y -i still-01-other-project.png -vf "crop=380:150:90:45,scale=760:-1:flags=neighbor" \
  detail-other-project-rail.png
ffmpeg -y -i still-02-waiting.png -vf "crop=380:150:90:45,scale=760:-1:flags=neighbor" \
  detail-waiting-rail-row.png
```

## Expected vs observed state

A11y snapshots: `a11y-atlas-other-project.json` (Atlas focused, waiting Beacon in
another Project) and `a11y-beacon-waiting.json` (Beacon Session focused).
`state-final.json` and `llm-log.jsonl` are copied from the Sandbox.

| Moment | Expected | Observed |
| --- | --- | --- |
| Clip opening: Atlas selected + `Atlas Kickoff` focused (non-waiting Project/Session) | Beacon rail icon shows static amber dot from another Project; Atlas row has no waiting dot; Questions 0; no terminal banner | a11y: `toggle button "Atlas"`, `toggle button "Beacon (Waiting for your answer)"`, `Sessions in Atlas`, `button "Atlas Kickoff, /tmp/proof-atlas"`, `page tab "Questions 0"`, no waiting banner, no `Pending Questionnaire` node. Still `still-01-other-project.png` shows amber dot on rail B; Atlas row dot grey. |
| Click Beacon rail -> Beacon Project overview | Beacon rail icon amber; Beacon Release sidebar row amber; no other Project marked waiting | a11y: `Sessions in Beacon`, `button "Beacon Release, /tmp/proof-beacon"`, rail still `Beacon (Waiting for your answer)`. Frame t=3.5 shows both amber dots. |
| Click `Beacon Release` row -> Beacon Session | Session row amber static dot (not green pulse/unread); no trailing marker; Questions tab pending badge; terminal waiting banner + paused input | a11y: `button "Beacon Release, /tmp/proof-beacon"`, `page tab "Questions 1"`, `status bar` text `Waiting for your answers — 2 questions pending in the Questions tab.`, `entry "Terminal input paused while the Questionnaire is pending"`, paragraph `Submit or dismiss the Questionnaire to resume terminal input.`; no node named `Pending Questionnaire`; `state-final.json` has one `Pending` Questionnaire (2 questions) for `proof-session-beacon`; `llm-log.jsonl` records one chat completion whose plan is the `questionnaire` tool. Frame t=7.0 shows all of it. |
| Static (non-blinking) amber dot | No animation/blink; colour `--amber` (#8a6100 light theme) | Extracted frames t=6.0, 8.0, 9.5: rail dot center `(127,115)` and row dot center `(166,141)` both RGB `(136,95,0)` ≈ #8a6100, 0 max channel diff between frames; both dots 7×7 px. |

A11y checks were read from the JSON snapshots; frames/stills were opened and
visually inspected (see below).

## Assets (all under this directory)

| File | What it is | Size / notes |
| --- | --- | --- |
| `pr147-waiting-dot-clickthrough.webm` | Primary 10.2 s click-through clip, VP9 1280×800 @ 10 fps, 102 frames | 624,996 bytes; silent |
| `pr147-waiting-dot-clickthrough.gif` | Reviewer-friendly GIF derived from the WebM (960×600, 10 fps, 102 frames) | 1,059,666 bytes; inline-viewable on GitHub |
| `contact-sheet.png` | One frame per second (4×3 tiles, 400 px wide) | 317,995 bytes; skim aid only |
| `still-01-other-project.png` | Full Nested Desktop still: Atlas focused, Beacon rail amber | 245,352 bytes |
| `still-02-waiting.png` | Full Nested Desktop still: Beacon focused, row + rail amber, Questions 1, banner | 239,978 bytes |
| `detail-other-project-rail.png` | 2× crop of rail+sidebar from `still-01` (Beacon rail amber, Atlas row grey) | 760×300; 19,835 bytes |
| `detail-waiting-rail-row.png` | 2× crop of rail+sidebar from `still-02` (Beacon rail + row amber) | 760×300; 20,179 bytes |
| `frames/frame-t1.0.png`, `frames/frame-t3.5.png`, `frames/frame-t7.0.png` | Full-size clip frames for the three states | from WebM |
| `a11y-atlas-other-project.json` | AT-SPI tree: Atlas focused, Beacon waiting in another Project | 8,192 bytes |
| `a11y-beacon-waiting.json` | AT-SPI tree: Beacon Session waiting (badge, banner, paused input) | 9,760 bytes |
| `state-final.json` | App `state.json` at final state (catalog + Pending Questionnaire for Beacon) | 1,805 bytes |
| `llm-log.jsonl` | Mock model log: one `questionnaire` tool plan for `QUESTIONNAIRE-DEMO` | 1,093 bytes |
| `stage_two_projects.py` | Reproducible staging script (copies built dist, seeds two Projects/Sessions) | fixture, not product source |

WebM SHA-256: `82d19eed56c456954e21cb9e652c3108a1919b495db153a124fe1269ec3bf9fa`
GIF SHA-256: `3f7d70e2e499da9498d8106ce782a8fa6b59951d855b2426192056d29c3aba25`

## What was inspected

I opened `still-01-other-project.png`, `still-02-waiting.png`, the three extracted
frames, both 2× detail crops, and the contact sheet at full resolution:

- Real Nested Desktop chrome is present in every full frame: Plasma wallpaper,
  bottom panel with launcher icons, system tray, and clock (`15:14`, `31 Dec
  2026`); app header (`Pocockpit`, minimise/maximise/close), Project rail,
  Sidebar, tab bar (Project/Terminal/Questions/Artifacts/Sandboxes), and real pi
  TUI output (`v1.10.0`, seeded message, `[questionnaire] 1 pending · 2
  questions · terminal input paused`) are readable.
- In the opening view the Beacon rail icon (`B`) has a dark-amber dot at its
  lower-right while the selected Atlas Session row has a plain grey dot; the
  clip then clicks Beacon, shows the Beacon Project overview with amber rail +
  amber Session row, then opens `Beacon Release` showing the row amber dot,
  `Questions 1` badge (outlined/pending), terminal banner `Waiting for your
  answers — 2 questions pending in the Questions tab.`, `Open Questions` button,
  and paused terminal input.
- No trailing pending marker appears on the waiting row; only the single left
  status dot. The 7 px dots are small at 1280×800, so the 2× detail crops are
  included for readability; the dot is unambiguously visible in the crops.
- `contact-sheet.png` shows the transition: tiles 1–2 Atlas (Beacon rail amber),
  tiles 3–4 Beacon overview (rail + row amber), tiles 5–10 Beacon waiting.

## Known limits

- Model is the deterministic mock fixture (`mock-1`), not a live LLM; the app,
  Session worker, `questionnaire` tool extension, IPC, and renderer are real.
- Waiting > generating > unread precedence and non-animation are also asserted by
  unit tests (`tests/sidebar.test.ts`, `tests/renderer-questionnaires.test.ts`);
  this capture shows the static amber waiting state, not a separate live
  generating/unread transition.
- Light theme only (dark-theme `--amber` not exercised); default 1280×800 Nested
  Desktop; app window is 1100×750 (not maximized) and the sidebar's `Start
  Sandbox` chip truncates long Session titles (`Beacon R…`) — pre-existing
  layout behaviour, unrelated to this PR.
- `--force-renderer-accessibility` was passed for AT-SPI assertions; it does not
  alter the rendered UI.
- Capture is one clip; `webm` is not embeddable on GitHub, use the GIF for inline
  PR proof and keep the WebM as the source recording.
- The Sandbox app/mock process was left running in the Session Sandbox; the
  Sandbox was not stopped (owned by the parent session).
