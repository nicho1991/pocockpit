# Questionnaire UI live proof manifest

Branch: `feat/questionnaire-ui` at `63c11b4` (Questionnaire UI through `ae89b12`, merged with `origin/master` `900a37b`, proof fixture `22677ab`).
Spec: https://github.com/nicho1991/pocockpit/issues/125

## Environment

- KDE Sandbox `workspace-c0k13l`, Nested Desktop `1280x800`, Fedora 43 Kinoite.
- Staged production build (`npm run build`) of the real Pocockpit app, pi 1.10.0 runtime,
  Session Worker, `questionnaire` tool extension, IPC, persistence store, and renderer.
- Deterministic local OpenAI-compatible mock model (`mock-1`) only: a turn containing
  `QUESTIONNAIRE-DEMO` makes the real agent call the real `questionnaire` tool with two
  Questions, recommendations, and a context note. Everything except the model is real.
- Fixture and repeatable commands: `tools/kde-sandbox/proofs/questionnaire-ui/README.md`.

## Recordings

Each clip shows the full Pocockpit window and Plasma panel/tray. WebM files are the raw
recordings; GIFs are inline-review copies.

| Flow | Raw WebM | GIF | What the clip shows |
| --- | --- | --- | --- |
| Submit | `questionnaire-submit2.webm` (15.3 s, 153 frames) | `questionnaire-submit2.gif` | Agent calls `questionnaire`; terminal waiting bar + paused input; typing/Enter/Esc/Ctrl+C/right-click while pending do nothing; Open Questions; Use recommendation fills answer 1; Remarks typed; answer 2 left blank; Submit returns to Terminal with `Questionnaire submitted` toast and transcript rows `[questionnaire] 1 pending · 2 questions · terminal input paused` / `[questionnaire] 1 of 2 answers answered · continuing`; Questions tab lists the Answered record with `Left blank — question skipped.` and Remarks. |
| Dismiss | `questionnaire-dismiss2.webm` (9.4 s, 94 frames) | `questionnaire-dismiss2.gif` | Fresh pending Questionnaire; Open Questions; Dismiss returns to Terminal with `Questionnaire dismissed` toast and `[questionnaire] dismissed · continuing`; Questions tab lists the Dismissed record with the dismissed note; Answer/blank/Remarks round-trip. |
| Quit/restart Stale | `questionnaire-stale-restart2.webm` (17.9 s, 179 frames) | `questionnaire-stale-restart2.gif` | Fresh pending Questionnaire; quit confirmation; app closes to desktop; relaunch; persisted Stale record (`Superseded — the Session ended while this Questionnaire was pending.`) with no pending marker and Terminal not blocked; typing `hello` reaches pi and the model replies. |
| Archive Stale | `questionnaire-stale-archive2.webm` (15.3 s, 153 frames) | `questionnaire-stale-archive2.gif` | Fresh pending Questionnaire; session menu Archive; confirmation dialog; session archived; Archived section; Unarchive; Questions tab shows the new Stale record plus all earlier history. |

## Stills and manifest data

- `questionnaire-pending-form.png` — pending form with context, numbered Questions, Recommendation cards, Use recommendation, answer textareas, Remarks, Dismiss/Submit.
- `questionnaire-answered-history.png` — Answered read-only record.
- `questionnaire-dismissed-history.png` — Dismissed read-only record with toast.
- `questionnaire-stale-history.png` — Stale read-only record after quit/restart.
- `questionnaire-archive-stale-history.png` — history after archive/unarchive showing two Stale records in order.
- `questionnaire-paste-blocked.png` — pending terminal after Ctrl+Shift+V and context-menu paste attempts; no pasted text reached pi.
- `questionnaire-state.json` — final Sandbox `state.json` for the four-record run: `questionnaires.version = 1`, records in order Answered, Dismissed, Stale, Stale; archive flag false after unarchive.
- `questionnaire-llm-log.jsonl` — seven mock-model requests from the four clips: Submit 2 (tool call then continuation after Submit), Dismiss 2 (tool call then continuation after Dismiss), quit/restart 2 (pending tool call, then post-relaunch `hello` continuation), Archive 1 (superseded while pending). Blocked input produced no extra request.

## Exact checks and outcomes

- `npm run check` (final merged tree): typecheck, lint, format:check, `check:unused-exports`, `check:glossary`, Vitest (63 files / 1072 tests), Sandbox Python tests (70 tests) all passed.
- `npm run build`: electron-vite main/preload/renderer production bundles built.
- Blocked-input assertion (final merged build): clipboard seeded with `PASTE-BLOCKED-PAYLOAD` via `wl-copy`; with a pending Questionnaire active, Ctrl+Shift+V paste, context-menu paste, typed `TYPED-BLOCKED`, Enter, Escape, and Ctrl+C left `state.json` record status `Pending` and the mock request count unchanged (`before=8`, `after=8`).
- Persistence assertions: `state.json` recorded `Answered` (answer `Ship it`, second question `""`, Remarks `Ship it and schedule the retro.`), `Dismissed`, `Stale` on quit/restart, `Stale` on archive, and retained all records across archive/unarchive and app relaunch.
- Stale after quit/restart: after relaunch the Questions tab shows the Stale note and the Terminal accepted a new `hello` prompt.

## Known limits

- The model is a deterministic local mock (`mock-1`), not a live LLM or network provider; the
  real app, pi runtime, worker protocol, tool extension, IPC, persistence, and renderer were
  exercised.
- Live checks cover one seeded Session. Multi-Session/background pending behaviour and
  Draft/no-focus tab visibility are covered by unit/source-regex tests, not separate clips.
- Host desktop, host config, and host input devices were never touched.
