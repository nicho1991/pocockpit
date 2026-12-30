# Questionnaire UI feasibility (prototype Variant B refined)

Research question: is the chosen Questionnaire design from pocockpit #120 (Variant B refined) actually implementable against pocockpit and pi 1.10.0?

Chosen behaviour checked:

- Pending **Questionnaire** renders as a form in a new **Questions Tab** (not inside the terminal TUI); one Submit for all answers, secondary Dismiss.
- While the focused **Session** has a pending Questionnaire, the **Terminal** blocks all user input (typing, Enter, Shift+Enter, Esc, Ctrl+C, paste) and shows a waiting notice. No steering path while pending.
- Submit returns all answers + optional Remarks to the agent as one tool result; Dismiss tells the agent the human skipped it.
- After Submit/Dismiss the main pane switches back to the Terminal tab and input resumes.
- Answered / Stale / Dismissed Questionnaires remain read-only history; a new pending Questionnaire signals via Questions-tab badge and Sidebar Session marker without stealing focus.

Primary sources inspected: pi `@earendil-works/pi-coding-agent` 1.10.0 (`node_modules/@earendil-works/pi-coding-agent`, incl. `dist/core/extensions/types.d.ts`, `dist/core/agent-session.js`, `dist/core/agent-loop.js`, `pi-agent-core/dist/agent-loop.js`, `examples/extensions/questionnaire.ts`, `docs/extensions.md`), and pocockpit `src/main`, `src/renderer`, `src/shared`, `src/preload`.

## Verdict

| Requirement | Verdict |
|---|---|
| Pending Questionnaire rendered in renderer, not terminal TUI | **Possible** — inject a pocockpit-owned pi tool extension whose `execute()` awaits an out-of-band promise. Do **not** use `ctx.ui.custom()` (bundled questionnaire example is TUI-only and writes into the terminal editor slot; pocockpit runs pi in-process via `InteractiveMode`, mode `"tui"`). |
| Agent waits while pending; answers return as one message | **Possible** — `ToolDefinition.execute(toolCallId, params, signal, onUpdate, ctx)` (`types.d.ts:554`) is awaited by the agent loop (`agent-loop.js:568-582`); return `AgentToolResult.content`. Do not use `sendUserMessage`/`session.prompt` while streaming — those queue as steer/followUp and do not unblock the tool. Use `executionMode: "sequential"` (`types.d.ts:546-552`) so sibling tool calls don't run. |
| Dismiss tells the agent the human skipped it | **Possible** — resolve the same tool promise with a Dismiss result. |
| Block terminal input while pending | **Possible** — every user keystroke/paste/mouse/focus reply reaches pi through `terminal.onData` → `sendTerminalInput` (`src/renderer/renderer.ts:424-426`); the only other user forwarder is the window-capture Shift+Enter listener (`renderer.ts:527-549`). Paste (`renderer.ts:373-387`, `:432-438`, `:485-509`) goes through xterm `onData`. Ignoring these paths stops all user input; xterm does not echo locally. Keep the internal `notifyThemeChanged` terminal reply unblocked (`src/main/session-manager.ts:988-996`). |
| Waiting notice + disabled prompt in Terminal | **Possible** — pane visibility already uses `.hidden` and `syncMainPane` (`renderer.ts:625-631, 706-721`); add waiting UI in the terminal view. |
| Auto-return to Terminal after Submit/Dismiss | **Possible** — `activeMainTab` renderer state and `render()` (`renderer.ts:462-476`) can set `'terminal'` and call `render()` with focus (`syncMainPane(focusTerminal=true)`; `shouldAutoFocusTerminal` in `src/renderer/focus.ts:9-17`). |
| New Questions tab | **Possible** — static tab bar in `src/renderer/index.html:66-107`; extend `MAIN_TABS`/`mainTabState`/`resolveMainTab` in `src/shared/main-tabs.ts:3-43` and renderer tab/pane rendering (`renderer.ts:462-476, 643-660`); tests in `tests/main-tabs.test.ts`, renderer source-regex tests. |
| Pending state reaches renderer for badge/marker/blocking | **Possible** — extension callback → worker message → `SessionManager` runtime → `overlay()` (`session-manager.ts:206-226`) → `SessionSummary` (`src/shared/session.ts:8-19`) → `parseSessionSummary` (`src/shared/bridge.ts:772-841`) → `catalog:changed`. Worker↔main request/response precedent: `projects-state-request/response` (`session-worker.ts:96-148,362-368`; `session-manager.ts:381-411`; protocol `src/shared/session-worker-protocol.ts:16-65`). |
| Submit/Dismiss IPC chain | **Possible** — mirror `catalogRemoveQueuedMessage` (`bridge.ts`, `session-bridge.ts:126-139`, `preload/index.ts:307`, `session-manager.ts:971-987`, worker protocol) and resolve the waiting extension promise inside the worker. |
| Sidebar Session marker | **Possible with caveat** — row glyph/meta slots exist (`renderer.ts:2006-2055`), but `sessionAttention` precedence is generating > unread (`src/shared/sidebar.ts:183-191`); a pending marker needs either a new `SidebarAttention` variant (touch dot-class/label maps) or a separate badge in the row meta. |
| Stale on quit/restart | **Possible with caveat** — `finishRuntime`/`stopRuntime`/`shutdown` (`session-manager.ts:263-321, 1021-1027`) are natural stale triggers; history needs a new in-memory (or persisted) store; app state currently stores no questionnaires (`src/shared/app-state.ts:17-44`). Tools must settle on `signal` abort or `runtime.dispose()` (`agent-session-runtime.js:329-338`) hangs until pocockpit SIGKILLs the worker after 1500 ms (`session-manager.ts:101,306-321`). |
| Stale on Steering Message while pending | **Not pi behaviour** — pi does not deliver steering during a tool call; steering drains only at turn boundaries (`pi-agent-core` `agent-loop.js:89-90,115-117,191`; `agent.js:187-189,335-342`). With terminal input blocked there is no steer path at all. #119's note that the tool can observe steer input via pi's input hook does not hold for a blocking tool call under this design; either drop steer-supersedes or implement it as a pocockpit policy from `queue_update`, which conflicts with "no steer while pending". |

## Shortest verified integration path

1. Add a pocockpit-injected pi tool extension (`src/main/questionnaire-extension.ts`): `pi.registerTool({ name: "questionnaire", executionMode: "sequential", execute(...) => ask(params, signal), renderCall/renderResult: quiet/empty })` — no `ctx.ui` so nothing is drawn or consumed in the terminal TUI. On `signal.abort`, settle as stale.
2. Worker: pending-request map like `pendingProjectStates`; post `questionnaire-pending` / receive `questionnaire-response`; resolve the tool promise; post `questionnaire-resolved`; clear on finish/stop.
3. Extend `session-worker-protocol.ts` message unions + parsers.
4. `SessionManager`: runtime pending-questionnaire field, overlay into `SessionSummary`, clear in `finishRuntime`/`stopRuntime`, forward Submit/Dismiss responses.
5. Add bridge/preload IPC methods mirroring `catalogRemoveQueuedMessage`.
6. Renderer: gate `renderer.ts:424` and `:546` (and short-circuit paste) when the focused Session has a pending Questionnaire; show the waiting notice; Questions tab + badge + sidebar marker; on Submit/Dismiss call IPC and switch `activeMainTab` back to `'terminal'`.

## Risks / gotchas

- pi TUI still paints a tool-execution row and working indicator while the tool is blocked; quiet it with `renderCall`/`renderResult` or suppress in `WorkerTerminal` if needed.
- Tool-name collision with user-installed extensions (`runner.js:417`: first registration wins).
- Esc/Ctrl+C cannot reach pi while input is blocked; there is no per-session app-level abort IPC today (only worker stop/archive/shutdown), so abort-supersedes-pending would come from those lifecycle paths.
- After an aborted/stale tool result, the transcript retains the skipped tool result and an aborted assistant turn.
- Glossary gate (`npm run check`) rejects avoided terms; new UI copy must use **Questionnaire**, **Question**, **Remarks**, **Questions Tab**, **Stale Questionnaire**, **Dismissed Questionnaire**.
- Real-input proof for the eventual implementation requires the KDE Sandbox per `docs/agents/verification.md`; headless/static checks are not proof.
