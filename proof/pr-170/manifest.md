# PR #170 — Project TL;DR overview live proof

## Result

Live KDE Sandbox capture of the real built Pocockpit app from branch
`feat/indigo-oslo-finch`. The Project Overview's TL;DR section shows only its two
states, with no background-writer status notes:

- **Payout Reconciliation** (stored TL;DR loaded from the old
  `{ paragraph, lastAttempt }` shape) shows the `TL;DR` heading and the purpose
  paragraph; no `Updating TLDR…` or `Couldn't update TLDR` note.
- **Desktop Timer Widget** (no stored TL;DR) shows the `TL;DR` heading and the
  `No TL;DR yet.` placeholder; no status note.

The recording clicks between the two Projects in the Project rail so both states
appear in one clip. The real Plasma panel, wallpaper, and app titlebar are
visible throughout.

## Artifacts

| File | What it shows | Details |
| --- | --- | --- |
| `project-tldr-overview.gif` | Click-through between both Project Overviews | 960×600, 9.4 s, 10 fps, 94 frames, 919,800 bytes |
| `project-tldr-paragraph.png` | Payout Reconciliation TL;DR paragraph | 1280×800, 216,467 bytes |
| `project-tldr-missing.png` | Desktop Timer Widget `No TL;DR yet.` placeholder | 1280×800, 207,926 bytes |

Source recording (Sandbox Outbox, not attached): VP9 WebM, 1280×800, 9.4 s,
10 fps, 94 frames, 632,474 bytes. GIF derived on the host with:

```bash
ffmpeg -y -i project-tldr-overview.webm -vf \
  "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer" \
  project-tldr-overview.gif
```

Inspected frames (extracted with `ffmpeg -vf fps=1`):

- t≈1 s: Desktop Timer Widget, `TL;DR` heading with `No TL;DR yet.` placeholder.
- t≈3–4 s: Payout Reconciliation, `TL;DR` heading with the full purpose paragraph.
- t≈6 s: Desktop Timer Widget again (placeholder).
- t≈8–9 s: Payout Reconciliation again (paragraph).

No frame shows `Updating TLDR…` or `Couldn't update TLDR`, and no frame is
marker-dominated or missing desktop chrome.

## Environment

- **Sandbox:** `workspace-i8vry7`, KDE Sandbox Nested Desktop (headless sway
  hosting nested KWin and the Plasma shell: desktop wallpaper, bottom panel with
  Kickstart/task manager/system tray/clock), 1280×800. Repo Mount: host workspace
  at `/work`; Outbox at `/out`.
- **Build:** built on the host worktree with `npm run build` (electron-vite
  build); `dist/main/index.js`, `dist/preload/index.js`,
  `dist/renderer/index.html` present.
- **Launch binary:** Electron 45.8.2, launched from
  `/work/pocockpit/node_modules/electron/dist/electron` against the worktree app
  directory `/work/pocockpit/.worktrees/indigo-oslo-finch`. (The worktree's own
  `node_modules/electron` package was present but its `dist/` binary was absent
  on this host; the primary checkout has the identical Electron 45.8.2 binary.)
- **Isolated state:** `XDG_CONFIG_HOME=/tmp/pocockpit-proof-config` (userData
  `.../pocockpit/state.json`), `PI_CODING_AGENT_DIR=/tmp/pocockpit-proof-agent`,
  `PI_OFFLINE=1`.
- **No mock model or live agent Session** was used.

## Seeded state

`/tmp/pocockpit-proof-config/pocockpit/state.json` was seeded with catalog
version 4, `sessions: []`, `selectedProjectId: "payout-reconciliation"`, and two
Projects:

| Project | Directory / branch | TL;DR seed |
| --- | --- | --- |
| Payout Reconciliation | `/work/stripe_tax`, `feat/indigo-oslo-finch` | `{ "paragraph": "Web application for reconciling Stripe payouts against bank deposits and internal ledgers, giving finance teams one trustworthy view of settled funds and outstanding discrepancies before month-end close.", "lastAttempt": "succeeded" }` |
| Desktop Timer Widget | `/work/desktop_timer`, `feat/indigo-oslo-finch` | no `tldr` key |

The Payout paragraph is 27 words and describes only what the Project is. It was
stored in the old `{ paragraph, lastAttempt }` shape to exercise the tolerant
parser. After the UI run, the app rewrote `state.json` with
`"tldr": { "paragraph": "…" }` only (the legacy `lastAttempt` key is gone),
confirming backward-compatible load and paragraph-only persistence.

## Launch and driving commands

```bash
# On host worktree: build
npm run build

# In Sandbox: launch real app through the Nested Desktop
kde-harness launch --name workspace-i8vry7 -- /bin/sh -c \
  'export XDG_CONFIG_HOME=/tmp/pocockpit-proof-config; export PI_CODING_AGENT_DIR=/tmp/pocockpit-proof-agent; export PI_OFFLINE=1; exec /work/pocockpit/node_modules/electron/dist/electron /work/pocockpit/.worktrees/indigo-oslo-finch --ozone-platform=wayland --force-renderer-accessibility'

# Observed launch result
# {"pid":344,"window":{"title":"Pocockpit","app_id":"pocockpit","rect":{"x":90,"y":2,"width":1100,"height":750}}}
```

Project rail clicks (Nested Desktop pixels): Payout Reconciliation `(114, 63)`,
Desktop Timer Widget `(114, 105)`.

Recording driven from one host command (wall-clock chained):

```bash
H=tools/kde-sandbox/kde-harness
$H record-start --name workspace-i8vry7 --duration 15 --fps 10 \
  /home/nicholas/.cache/kde-sandbox/workspace-i8vry7/out/project-tldr-overview.webm
sleep 1
$H click --name workspace-i8vry7 114 63    # Payout Reconciliation
sleep 2.5
$H click --name workspace-i8vry7 114 105   # Desktop Timer Widget
sleep 2.5
$H click --name workspace-i8vry7 114 63    # Payout Reconciliation
sleep 2
$H record-stop --name workspace-i8vry7
# record-stop -> {"duration":9.4,"fps":10,"frames":94,"hostPath":".../out/project-tldr-overview.webm"}
```

Stills were captured with `kde-harness screenshot --name workspace-i8vry7 <path>`
after each corresponding state; a11y trees were saved with
`kde-harness a11y --name workspace-i8vry7 --window pocockpit --max-chars 24000`.

## Accessibility-tree assertions (text evidence)

Run against the saved JSON trees for each Project Overview:

```text
PASS payout: heading "TL;DR" present
PASS payout: paragraph text present (120-char a11y prefix)
PASS payout: placeholder absent
PASS payout: removed status notes absent
PASS timer: heading "TL;DR" present
PASS timer: placeholder "No TL;DR yet." present
PASS timer: stored paragraph absent
PASS timer: removed status notes absent
```

Observed TL;DR nodes (AT-SPI caps node text at 120 chars; full paragraph is
legible in the still and GIF):

- Payout Reconciliation:
  - `heading | name='TL;DR' | text='TL;DR'`
  - `paragraph | text='Web application for reconciling Stripe payouts against bank deposits and internal ledgers, giving finance teams one tru…'`
  - no `No TL;DR yet.` node; no `Updating TLDR` / `Couldn't update TLDR` text.
- Desktop Timer Widget:
  - `heading | name='TL;DR' | text='TL;DR'`
  - `paragraph | text='No TL;DR yet.'`
  - no stored paragraph text; no `Updating TLDR` / `Couldn't update TLDR` text.

## What was inspected

Opened both PNG stills and extracted frames from the recording GIF. Each shows
the real Pocockpit window (custom titlebar with icon, "Pocockpit", window
controls), the Project rail with both Projects, the left Session list, and the
Project Overview content. Readable at normal zoom: `Payout Reconciliation` with
the two-line TL;DR paragraph and no status note; `Desktop Timer Widget` with
`No TL;DR yet.` and no status note. The Plasma wallpaper and bottom panel with
app icons, system tray, and clock are visible around the window. The app was
built from the branch under test; the interaction (clicking the rail between
Projects) is real pointer input delivered through the Sandbox Input Helper.

## Known limits

- User data was seeded directly in `state.json`; no live model, Session, or
  `project-tldr` subagent run and no `set_project_tldr` tool call was exercised
  in the recording. That flow is covered by `npm run check` (1398 Vitest tests
  and 70 Sandbox Python tests).
- The Payout Reconciliation paragraph was seeded, so this proves the renderer's
  two TL;DR states, tolerant load of the old stored shape, and simplified
  paragraph-only record, not live paragraph generation.
- The KDE Sandbox Nested Desktop is not a booted KDE session (no SDDM/login,
  logind seat, or systemd user session); it runs the real Plasma shell and
  nested KWin.
- `gh` is not installed in the Sandbox, so the unrelated Repositories section
  shows `Pull Requests unavailable. Check that gh is installed and signed in.`
  This does not affect the TL;DR section.
