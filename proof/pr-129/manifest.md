# Questionnaire UI live proof manifest

Branch: `feat/questionnaire-ui` at `2b55afc` (Questionnaire UI through `ae89b12`, merged with
`origin/master` `900a37b` in `63c11b4`, Notes→Questions hide fix `2b55afc`, proof fixture `22677ab`).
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
| Dismiss | `questionnaire-dismiss2.webm` (9.4 s, 94 frames) | `questionnaire-dismiss2.gif` | Fresh pending Questionnaire; Open Questions; Dismiss returns to Terminal with `Questionnaire dismissed` toast and `[questionnaire] dismissed · continuing`; Questions tab lists the Dismissed record with the dismissed note. |
| Quit/restart Stale | `questionnaire-stale-restart2.webm` (17.9 s, 179 frames) | `questionnaire-stale-restart2.gif` | Fresh pending Questionnaire; quit confirmation; app closes to desktop; relaunch; persisted Stale record (`Superseded — the Session ended while this Questionnaire was pending.`) with no pending marker and Terminal not blocked; typing `hello` reaches pi and the model replies. |
| Archive Stale | `questionnaire-stale-archive2.webm` (15.3 s, 153 frames) | `questionnaire-stale-archive2.gif` | Fresh pending Questionnaire; session menu Archive; confirmation dialog; session archived; Archived section; Unarchive; Questions tab shows the new Stale record plus all earlier history. |
| Blocked input (final build `2b55afc`) | `questionnaire-blocked-input.webm` (7.7 s, 77 frames) | `questionnaire-blocked-input.gif` | Fresh pending Questionnaire on the final build; clipboard seeded with `PASTE-BLOCKED-PAYLOAD`; Ctrl+Shift+V paste, context-menu paste, typed `TYPED-BLOCKED`, Enter, Escape, and Ctrl+C leave the Terminal paused and state Pending with no extra model request. |

The four flow clips were recorded on the merged build `63c11b4`; the blocked-input clip and
its state/log were recorded after the Notes→Questions fix on `2b55afc`. Both builds contain
identical Questionnaire UI behaviour for the Ungrouped proof Session.

## Stills and manifest data

- `questionnaire-pending-form.png` — pending form with context, numbered Questions, Recommendation cards, Use recommendation, answer textareas, Remarks, Dismiss/Submit.
- `questionnaire-answered-history.png` — Answered read-only record.
- `questionnaire-dismissed-history.png` — Dismissed read-only record with toast.
- `questionnaire-stale-history.png` — Stale read-only record after quit/restart.
- `questionnaire-archive-stale-history.png` — history after archive/unarchive showing two Stale records in order.
- `questionnaire-paste-blocked.png` — final-build pending terminal after Ctrl+Shift+V, context-menu paste and key attempts; no pasted/typed text reached pi.
- `questionnaire-state.json` — four-flow-run Sandbox `state.json`: four records Answered, Dismissed, Stale, Stale; archive flag false after unarchive.
- `questionnaire-llm-log.jsonl` — seven requests from the four clips: Submit 2 (tool call then continuation after Submit), Dismiss 2 (tool call then continuation after Dismiss), quit/restart 2 (pending tool call, then post-relaunch `hello` continuation), Archive 1 (superseded while pending).
- `questionnaire-blocked-state.json` and `questionnaire-blocked-llm-log.jsonl` — final-build blocked-input capture: five records with the fifth `Pending`, and eight requests (`before=7`, one request to start the pending tool call, no further request during the blocked attempts).
- `questionnaire-blocked-input.webm` / `.gif` / `questionnaire-paste-blocked.png` — recording and still of that blocked-input verification.

## Exact checks and outcomes

- `npm run check` (final tree): typecheck, lint, format:check, `check:unused-exports`, `check:glossary`, Vitest (63 files / 1072 tests), Sandbox Python tests (70 tests) all passed after `2b55afc`.
- `npm run build`: electron-vite main/preload/renderer production bundles built.
- Blocked-input assertion (final build `2b55afc`): with pending Questionnaire active, clipboard paste, context-menu paste, typing, Enter, Escape and Ctrl+C left `questionnaire-blocked-state.json` record 5 `Pending` and `questionnaire-blocked-llm-log.jsonl` at eight requests (no extra request during attempts).
- Persistence assertions: `questionnaire-state.json` recorded `Answered` (answer `Ship it`, second question `""`, Remarks `Ship it and schedule the retro.`), `Dismissed`, `Stale` on quit/restart, `Stale` on archive, and retained all records across archive/unarchive and app relaunch.
- Stale after quit/restart: after relaunch the Questions tab shows the Stale note and the Terminal accepted a new `hello` prompt.

## Known limits

- The model is a deterministic local mock (`mock-1`), not a live LLM or network provider; the
  real app, pi runtime, worker protocol, tool extension, IPC, persistence, and renderer were
  exercised.
- Live checks cover one seeded Session. Multi-Session/background pending behaviour and
  Draft/no-focus tab visibility are covered by unit/source-regex tests, not separate clips.
- Host desktop, host config, and host input devices were never touched.
