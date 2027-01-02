# Pi runtime seams

Verified integration facts for the pi coding agent (`@earendil-works/pi-coding-agent`
1.10.0) and `pi-subagents` 0.90.0 that Pocockpit's Sandbox agent tools depend on.
Each claim names the source it was read from and the test that pins it; there is
no speculation here. Vocabulary: [`GLOSSARY.md`](../../GLOSSARY.md).

## Stable `<sandbox>` prompt section

- `createSandboxExtension` writes `SANDBOX_PROMPT_SECTION` into
  `event.systemPromptOptions.sections[SANDBOX_PROMPT_SECTION_NAME]` (`'sandbox'`)
  on every `before_agent_start`, so the section is byte-identical for every run
  and every Session.
- The section text contains no Sandbox Name, state, harness path, or
  environment variable; `SANDBOX_PROMPT_TEXT` wraps it in `<sandbox>…</sandbox>`
  for assertions only.
- Source: `src/main/sandbox-extension.ts` (`createSandboxExtension`),
  `src/shared/sandbox-agent.ts` (`SANDBOX_PROMPT_SECTION`,
  `SANDBOX_PROMPT_TEXT`).
- Tests: `tests/sandbox-extension.test.ts` ("sets the exact byte-identical
  `<sandbox>` section on every run via `before_agent_start`"),
  `tests/pi-runtime.test.ts` ("registers the Sandbox extension with the stable
  prompt section and live snapshot tools"), `tests/sandbox-agent.test.ts`.

## Per-Session Project prompt context, `current_project`, `all_projects`, `project_notes`, `project_tldr` and `set_project_tldr` are parent-only

- `createProjectExtension` is an inline factory in `createRuntime`'s
  `extensionFactories` (alongside the Artifact, Questionnaire and Sandbox
  extensions), so it is
  Session-scoped and available from the first request. On every
  `before_agent_start` it writes `projectPromptContext(...)` into
  `event.systemPromptOptions.sections['projects']` and returns no `systemPrompt`
  override or `forceSystemPrompt`, preserving section diffing. The exact
  in-Project and Ungrouped wording lives in `src/shared/project-context.ts`.
- Main pushes live membership to workers: `project-context { project }` follows
  `start` and `sandbox-snapshot` on spawn, and `notifyCatalog` sends another update
  whenever a Session's Project id, name, Project Directory or Project Branch
  changes (move/create, rename, set-directory, delete becomes `project: null`).
  New and resumed Sessions use the same live lookup before any `submit`. The
  worker keeps only the latest context and `before_agent_start` reads it each
  run, so a move, rename, set-directory or delete mid-run appears from the next
  run; no value captured at spawn is reused. Compaction needs no special hook
  because the handler re-asserts the section on the post-compaction run.
- `current_project` and `all_projects` are registered by the same inline
  extension with labels `Read Current Project` and `Read All Projects`,
  `executionMode: 'sequential'`, annotations
  `{ readOnlyHint: true, idempotentHint: true, openWorldHint: false }`, a
  zero-argument object schema, and `promptSnippet`/`promptGuidelines`. Both
  `execute` paths resolve only from the correlated
  `projects-state-response { requestId, payload }`; on timeout, malformed
  response, stop or exit they return an `isError` result saying current Project
  state is unavailable with no cached fallback. `current_project` reads the
  live Project from `readProjectContext()`: when grouped it sends
  `projects-state-request { requestId, projectId: <current id> }` (the worker
  trims and omits a blank `projectId`; main validates it again); when
  ungrouped (or the live Project id/name is blank) it returns
  `CURRENT_PROJECT_UNGROUPED_TEXT` with no request. `all_projects` sends
  `projects-state-request { requestId }` with no filter for cross-Project
  overviews.
- Main builds the payload from the live in-memory catalog (`snapshot()` with the
  running/focus overlay) through `buildProjectStatePayload`, never from
  `state.json` or a per-worker copy. It includes Projects in creation order and
  discovered Sessions only (Draft Sessions and dormant missing-transcript records
  are absent), ordered by Project creation then `modifiedAt` descending with an id
  tie-break and Ungrouped last, with each Project's `directory` and `branch` and
  no Session paths or Working Directory. With a
  `projectId`, both Projects and Sessions are filtered to that Project (archived
  Sessions included), an unknown id returns empty lists, and
  `projectsTotal`/`sessionsTotal`/truncation describe the filtered set. It caps
  at 200 Sessions and 50 KB / 2000 lines, dropping whole trailing Sessions and
  adding `truncated`, `projectsTotal`, `sessionsTotal` only when truncated.
- `project_notes` is registered next to `current_project` and `all_projects`
  by the same inline extension with label `Read Project Notes`,
  `executionMode: 'sequential'`, annotations
  `{ readOnlyHint: true, idempotentHint: true, openWorldHint: false }`, a
  zero-argument object schema, and `promptSnippet`/`promptGuidelines`. It is
  read-only and never injected into Session prompts or the Project tools.
  `execute`
  sends `project-notes-request { requestId }` and resolves only from the
  correlated `project-notes-response { requestId, payload }`; on timeout,
  malformed response, stop or exit it returns an `isError` result saying current
  Project notes are unavailable with no cached fallback.
- Main answers `project-notes-request` from the live in-memory catalog for the
  calling Session id through `buildProjectNotesPayload`, never from `state.json`
  or a per-worker copy, so moves, renames and note edits appear on the next
  call. The payload carries the Project name and raw note when the Session is
  grouped, or `ungrouped`; `parseProjectNotesPayload` validates it before
  `projectNotesText` renders the readable `Project: … / Notes:` text, a
  `Project "…" has no notes.` message for an empty or whitespace note, or the
  Ungrouped message.
- `project_tldr` is registered next to `project_notes` by the same inline
  extension with label `Read Project TLDR`, `executionMode: 'sequential'`,
  annotations `{ readOnlyHint: true, idempotentHint: true, openWorldHint: false }`,
  a zero-argument object schema, and `promptSnippet`/`promptGuidelines`. It is
  read-only and is the only way an agent reads the **Project TLDR**. `execute`
  sends `project-tldr-request { requestId }` and resolves only from the
  correlated `project-tldr-response { requestId, payload }`; on timeout,
  malformed response, stop or exit it returns an `isError` result saying current
  Project TLDR is unavailable with no cached fallback. The request type is not in
  `DELIVERABLE_AFTER_EXIT_TYPES`, so a stale reply cannot arrive after the worker
  exits, and stop/exit reject every pending request.
- Main answers `project-tldr-request` from the live in-memory catalog for the
  calling Session id through `buildProjectTldrPayload`, never from `state.json`
  or a per-worker copy, so moves, renames and Project TLDR updates appear on the
  next call. The payload carries the Project name and the trimmed current TLDR
  paragraph (or `null` when no TLDR has been written), or `ungrouped`;
  `parseProjectTldrPayload` validates it before `projectTldrText` renders the
  readable `Project: … / TL;DR:` text, a `Project "…" has no TL;DR yet.`
  message, or the Ungrouped message.
- `set_project_tldr` is registered next to `project_tldr` by the same inline
  extension with label `Set Project TLDR`, `executionMode: 'sequential'`,
  annotations `{ readOnlyHint: false, idempotentHint: true, openWorldHint: false }`,
  and a schema with one required string `paragraph`. Its `execute` returns the
  adapted Ungrouped message with no side effects when the Session is ungrouped,
  validates the paragraph with `validateProjectTldrParagraph` (returning a
  fixable `isError` result naming the 1–40 word single plain present-tense
  paragraph rules on invalid input), then sends
  `set-project-tldr-request { requestId, paragraph }` and resolves only from the
  correlated `set-project-tldr-response { requestId, payload }`. Timeout,
  malformed response, `failed` status or stop/exit returns an `isError` result
  saying the Project TLDR could not be saved with no cached fallback. Main
  validates again, rejects ungrouped requests with an `ungrouped` status,
  persists a valid save as `{ paragraph }` through
  `SessionStore.setProjectTldr`, and broadcasts the catalog snapshot through
  `notifyCatalog`. Prompt guidance (`promptGuidelines` and the appended
  `PROJECT_TLDR_HARNESS_NOTE`) tells the main agent to update the Project TLDR
  only when the Project's purpose or scope changes, when the Project has no
  TLDR yet, or when the human asks, never for routine progress; to produce it,
  spawn the `project-tldr` subagent with a task prompt giving Project name,
  Project Directory and Project Note (call `project_notes` if needed) and no
  PR/issue/status material, wait for its result, then call `set_project_tldr`
  with the returned paragraph unchanged. Children have no Project tools, so the
  parent supplies the facts in the task prompt. The tool saves synchronously in
  the turn and fails gracefully when ungrouped.
- **Explicit-only exposure:** Project TLDR content is never written into Session
  prompts, the `projects` prompt section (`projectPromptContext`),
  `current_project`/`all_projects` payloads, `project_notes` payloads or text,
  Project Note data, or subagent/child prompts. `project_tldr` returns it only
  when the agent calls it explicitly; the prompt guidance only explains when to
  call the tool.
- Subagents: pi-subagents children build their own `DefaultResourceLoader` with
  `extensionFactories: [...launch.hooks, ...commands, ...codemode, ...builtinMcp]`
  and `appendSystemPrompt` only from the launch's tagged prompt
  (`pi-subagents/src/runs/shared/child-session.js`); the parent's inline factories
  and `ARTIFACT_HARNESS_NOTE` are not passed. `prepareSandboxAgentDir` edits
  tool allowlists in the overlay `settings.json` and provides the bundled
  `project-tldr` definition, and the required child extension registration adds
  only `pocockpit-sandbox`. No disk-based extension path adds Project context,
  `current_project`, `all_projects`, `project_notes`, `project_tldr` or
  `set_project_tldr` to children, so children inherit none of them (including any
  Project TLDR content) and the parent relays grouping facts in the task prompt.
  The bundled `project-tldr` subagent has read-only file inspection only (it does
  not opt into Sandbox tools) and no Project tools.
- Source: `src/shared/project-context.ts`, `src/main/project-extension.ts`,
  `src/main/project-tldr-agent.ts`, `src/main/session-worker.ts`,
  `src/main/session-manager.ts`, `src/main/pi-runtime.ts`,
  `src/shared/session-worker-protocol.ts`.
- Tests: `tests/project-context.test.ts` (including notes and TLDR kept out of
  prompts, project state payloads and `project_notes`, plus save payload
  round-trip), `tests/project-extension.test.ts` (`current_project`,
  `all_projects`, `project_notes`, `project_tldr` and `set_project_tldr`
  metadata, schema, output, validation and fail-closed errors),
  `tests/session-worker-protocol.test.ts`,
  `tests/session-worker.test.ts` (`project-notes-request`/`-response`,
  `project-tldr-request`/`-response` and `set-project-tldr-request`/`-response`
  round-trip, timeout, malformed response, stop/exit rejection),
  `tests/session-manager.test.ts` (live catalog round-trip, context push, Draft
  and dormant exclusions, live `project_notes` and `project_tldr` across moves,
  renames and updates, `set_project_tldr` save/invalid/ungrouped handling and
  catalog broadcast, TLDR absence from state and notes payloads),
  `tests/pi-runtime.test.ts` ("registers the Project extension with live prompt
  context, current_project, all_projects, project_notes, set_project_tldr and
  project_tldr tools", plus the fail-closed default requesters),
  `tests/sandbox-extension.test.ts` ("registers the Session toolset into child
  Sessions from the shared snapshot provider" — child gets only `sandbox_*`
  tools and the `<sandbox>` section, no `current_project`, `all_projects`,
  `project_notes`, `project_tldr`, `set_project_tldr` or `projects` section),
  `tests/sandbox-agent-dir.test.ts`.

## Project TLDR tools, bundled `project-tldr` subagent and persistence

- The bundled `project-tldr` subagent definition lives in TypeScript in
  `src/main/project-tldr-agent.ts` so electron-vite bundles it with no extra copy
  step. Its frontmatter sets name `project-tldr`, a description saying it writes
  one plain paragraph describing what a Pocockpit Project is from the Project
  Note and Project Directory (never status, issues, PRs or progress), `tools:
read, grep, find, ls, bash`, `systemPromptMode: replace`,
  `inheritProjectContext: false`, `inheritSkills: false` and `thinking: low`. Its
  system prompt requires one plain present-tense sentence/paragraph of 25–35
  words (hard max 40) describing what the Project is and its domain, forbids
  issues, pull requests, merge/review state, progress, next steps, blockers and
  task status, and requires no heading, label, markdown, bullets, quotes or
  commentary. `prepareSandboxAgentDir` writes it to the overlay's real
  `agents/project-tldr.md` and includes its parsed definition in the tool
  override scan so it receives `SANDBOX_TOOL_NAMES` beside its read-only tools.
- The main agent owns updates through the explicit tools: `project_tldr` reads
  the live paragraph and `set_project_tldr` saves one (see the Project tools
  section above). Prompt guidance (`promptGuidelines` and the appended
  `PROJECT_TLDR_HARNESS_NOTE`) tells the main agent to update the Project TLDR
  only when the Project's purpose or scope changes, when the Project has no
  TLDR yet, or when the human asks, never for routine progress; to produce it,
  spawn the `project-tldr` subagent with a task prompt giving the Project name,
  Project Directory and Project Note (call `project_notes` if needed) and no PR,
  issue or status material; wait for its result, then pass the returned
  paragraph unchanged to `set_project_tldr` without rewriting. Children have no
  Project tools, so the parent supplies the Project facts in the task prompt.
  `set_project_tldr` saves synchronously in the turn and fails gracefully when
  the Session is not in a Project (Ungrouped).
- Validation: `set_project_tldr` validates the paragraph with
  `validateProjectTldrParagraph` (a trimmed, single plain present-tense
  paragraph of 1–40 words with no heading, label, markdown, bullets, quotes or
  multiple paragraphs) and returns a fixable `isError` tool result naming those
  rules on invalid input. Validation errors are returned as tool errors, so an
  invalid paragraph never reaches persistence.
- Persistence and broadcast: a valid save stores the paragraph-only record
  `{ paragraph }` through `SessionStore.setProjectTldr` and broadcasts the
  catalog snapshot through `SessionManager.notifyCatalog` / `catalog:changed`;
  no new renderer IPC channel exists. `parseProjectTldrRecord` tolerates the old
  `{ paragraph, lastAttempt }` stored shape by ignoring `lastAttempt`, so
  existing `state.json` files load and are rewritten as `{ paragraph }` through
  the existing catalog path. There is no background writer, retry loop,
  `turn-complete` report, `tldrUpdating` overlay or Project TLDR coordinator:
  Project TLDR updates happen only through `set_project_tldr` during a Session
  turn.
- Source: `src/main/project-extension.ts`, `src/main/project-tldr-agent.ts`,
  `src/shared/project-tldr.ts`, `src/main/pi-runtime.ts`,
  `src/shared/session-worker-protocol.ts`, `src/main/session-worker.ts`,
  `src/main/session-manager.ts`, `src/main/session-store.ts`,
  `src/main/app-state.ts`, `src/shared/bridge.ts`,
  `src/main/sandbox-agent-dir.ts`.
- Tests: `tests/project-tldr.test.ts` (ready/missing view projection, tolerant
  parse of the paragraph-only and old stored shapes, paragraph validator),
  `tests/project-extension.test.ts` (`set_project_tldr` metadata, schema,
  validation, save, ungrouped behavior, save failures and prompt guidance),
  `tests/session-worker-protocol.test.ts` (`set-project-tldr-request`/`-response`
  round-trip and rejection), `tests/session-worker.test.ts` (correlated
  `project-tldr` and `set-project-tldr` round-trip, timeout, malformed response,
  stop/exit rejection), `tests/pi-runtime.test.ts` (tool registration, harness
  note, `agent_settled` generating state with no turn-complete event,
  fail-closed requesters), `tests/sandbox-extension.test.ts` (child has no
  `set_project_tldr`), `tests/sandbox-agent-dir.test.ts` (bundled `project-tldr`
  overlay file, user agent symlinks, discovery and Sandbox tool overrides),
  `tests/project-context.test.ts` (save payload round-trip),
  `tests/project-tldr-persistence.test.ts` (old shape tolerance, paragraph-only
  records, malformed records), `tests/session-manager.test.ts` (`project_tldr`
  and `set_project_tldr` save/invalid/ungrouped handling, catalog broadcast and
  stored TLDR snapshots), `tests/project-overview.test.ts` and
  `tests/renderer-project-overview-ui.test.ts` (ready and missing TLDR states
  with no status note).

## Questionnaire tool, harness note, and pending-Questionnaire settle

- `createQuestionnaireExtension` is the fourth inline factory in
  `createRuntime`'s `extensionFactories`, next to the Artifact, Project and
  Sandbox extensions, so the `questionnaire` tool is Session-scoped from the
  first request. `QUESTIONNAIRE_HARNESS_NOTE` is appended after
  `ARTIFACT_HARNESS_NOTE` in `appendSystemPrompt`.
- The tool takes two or more Questions with an optional recommendation each and
  an optional context note, calls `requestQuestionnaire(input, signal)`, and
  returns the settled record. `requestQuestionnaire` is passed in by the worker
  (`session-worker.ts`), so a missing requester fails closed with
  `QUESTIONNAIRE_UNAVAILABLE_TEXT` instead of asking silently.
- One Questionnaire is pending per Session at a time: the worker rejects a
  second concurrent request, posts `questionnaire-pending` to main, and settles
  only from the correlated `questionnaire-resolve { id, outcome, answers?,
remarks? }`. `questionnaire-stale { id }` closes a pending Questionnaire when
  the Session aborts, stops, exits or the worker runtime is disposed, so the
  agent learns it was superseded rather than receiving answers.
- Source: `src/main/questionnaire-extension.ts`, `src/shared/questionnaire.ts`,
  `src/main/session-worker.ts`, `src/main/pi-runtime.ts`,
  `src/shared/session-worker-protocol.ts`.
- Tests: `tests/questionnaire-extension.test.ts`,
  `tests/questionnaire.test.ts`, `tests/session-worker-protocol.test.ts`,
  `tests/session-worker.test.ts` (pending, answered, dismissed, aborted, stop
  and dispose settle), `tests/pi-runtime.test.ts` ("registers the Questionnaire
  extension and harness note in the resource loader", plus the fail-closed
  default requester).

## Retro tool, harness note, and pending-Retro settle

- `createRetroExtension` is registered beside the Questionnaire extension in
  `createRuntime`'s `extensionFactories`, so the `retro` tool is Session-scoped
  and subagents and Sandbox children do not receive it.
  `RETRO_HARNESS_NOTE` is appended after `QUESTIONNAIRE_HARNESS_NOTE` and
  describes the tool plus the rule that Retro Items stay in the agent's severity
  order.
- The tool takes an optional context note and an ordered list of Retro Items
  (title, finding/evidence, optional recommendation, plus an optional per-item
  `acceptedFix` on follow-up Retros carrying the prior accepted fix), calls
  `requestRetro(input, signal)`, and returns the settled record. A missing
  requester fails closed with `RETRO_UNAVAILABLE_TEXT`.
- One Retro is pending per Session at a time: the worker rejects a second
  concurrent request, posts `retro-pending` to main, and settles `Dismissed` from
  the correlated `retro-resolve { id, outcome: 'Dismissed' }`. `retro-stale { id }`
  closes a pending Retro when the Session aborts, stops, exits or the worker
  runtime is disposed. The Session Manager records the Pending Retro in the
  Retro store, overlays it on the Session summary, and marks it Stale on Session
  end, worker exit, archive, stop, or replacement; a new Pending Retro supersedes
  an older Pending Retro for the same Session.
- Source: `src/main/retro-extension.ts`, `src/shared/retro.ts`,
  `src/shared/retro-handoff.ts`, `src/main/retro-handoff-writer.ts`,
  `src/main/retro-store.ts`, `src/main/retro-bridge.ts`,
  `src/main/session-worker.ts`, `src/main/session-manager.ts`,
  `src/main/pi-runtime.ts`, `src/shared/session-worker-protocol.ts`.
- Tests: `tests/retro-extension.test.ts`, `tests/retro.test.ts`,
  `tests/retro-handoff.test.ts`, `tests/retro-handoff-writer.test.ts`,
  `tests/retro-store.test.ts`, `tests/retro-bridge.test.ts`,
  `tests/retro-preload.test.ts`, `tests/session-worker.test.ts`,
  `tests/session-worker-protocol.test.ts`, `tests/session-manager.test.ts`,
  `tests/pi-runtime.test.ts`, `tests/renderer-retros.test.ts`.

## All `sandbox_*` tools are registered per Session and fail closed

- Every Session worker's pi runtime registers `sandbox_status` plus the thirteen
  action tools in `SANDBOX_ACTION_TOOL_NAMES` (`sandbox_run`, `sandbox_launch`,
  `sandbox_screenshot`, `sandbox_record_start`, `sandbox_record_stop`,
  `sandbox_windows`, `sandbox_a11y`, `sandbox_click`, `sandbox_doubleclick`,
  `sandbox_drag`, `sandbox_scroll`, `sandbox_type`, `sandbox_key`) through
  `pi.registerTool`;
  the action tools use `executionMode: 'sequential'`.
- Each call re-reads the live snapshot via `readSnapshot()` and projects it with
  `sandboxStatusFromSnapshot`. When the Sandbox is absent or not usable, the
  call returns the plain `sandbox_status` text with `isError: true` and never
  invokes the Harness; a snapshot change mid-Session takes effect on the next
  call.
- Tool descriptions carry no Sandbox lifecycle verbs (creating, terminating, or
  sharing a Sandbox) and no Harness CLI or `KDE_SANDBOX_NAME`; the two recording
  tool descriptions name the start → drive → stop → publish workflow and both
  `sandbox_record_*` tools plus `present_artifact`. The extension never injects
  custom messages or transcript entries.
- `sandbox_screenshot`, `sandbox_record_start`, and `sandbox_record_stop`
  require the harness-reported host path to stay inside the attached Outbox
  (`fileStaysInOutbox`, realpath-based) and to end with the expected extension
  (`.png` for screenshots, `.webm` for recordings). When the caller passed an
  explicit `filename`, `sandbox_screenshot` and `sandbox_record_start` also
  match the reported path against that requested target (`sameHostPath`);
  `sandbox_record_stop` takes no filename and only checks Outbox containment
  and the `.webm` extension. The recording tools never publish an Artifact
  themselves. Harness spawn errors are sanitized (`sanitizeHarnessErrorText`) so
  the absolute Harness path is never returned.
- Source: `src/main/sandbox-extension.ts` (`createSandboxTools`,
  `actionContextFor`, `failClosedResult`), `src/shared/sandbox-agent.ts`
  (`sandboxStatusFromSnapshot`, `renderSandboxStatus`, the
  `sandbox*HarnessArgs` builders), `src/main/sandbox-harness.ts`.
- Tests: `tests/sandbox-extension.test.ts`, `tests/sandbox-agent.test.ts`,
  `tests/sandbox-harness.test.ts`.

## Subagent tool allowlists via a per-worker agent-dir overlay

- `startPiSession` calls `prepareSandboxAgentDir({ sourceAgentDir, cwd })` in
  the Session worker. It builds a temporary overlay directory, symlinks every
  real agent-dir entry except `settings.json` and `agents`, creates a real
  overlay `agents/` directory, symlinks the entries of `sourceAgentDir/agents`
  into it (a bundled `project-tldr.md` wins over the same-named user file), and
  writes the bundled `project-tldr.md` from `src/main/project-tldr-agent.ts`. It
  writes an overlay `settings.json` whose `subagents.agentOverrides.<agent>.tools`
  changes are opt-in for explicit allowlists: Sandbox tools are added only when
  the winning definition's frontmatter `tools` list or an existing override
  `tools` array already names at least one `sandbox_*` tool, in which case the
  list is expanded to the full `SANDBOX_TOOL_NAMES` set. Explicit allowlists
  without a `sandbox_*` entry stay untouched, and definitions with no `tools:`
  line get no override. Sandbox tools cannot be injected into every strict
  allowlist: pi-subagents treats `tools` as a complete allowlist and fails child
  `agent_start` with "requested unavailable child tools" for any listed tool the
  child lacks, while the required child extension registry is process-global and
  keyed by parent session, so background/detached children in their own process
  never load `pocockpit-sandbox` and have no `sandbox_*` tools. Keeping Sandbox
  tools opt-in lets read-only allowlisted agents (`spec-reviewer`,
  `standards-reviewer`, `scout`, `reviewer`, `oracle`, `project-tldr`) launch in
  every child mode; an agent that needs Sandbox tools declares one explicitly
  and gets the full set.
- Agent definitions are read from pi-subagents' builtin `agents/`, then
  `<agentDir>/agents`, `~/.agents`, and the project's `.agents` and
  `.pi/agents` (later definitions win on a name collision), plus the bundled
  `project-tldr` definition. Overrides that are `false` or `'inherit'` are left
  untouched.
- Startup self-check: after merging, `selfCheckSandboxOverlay` validates the
  generated `subagents.agentOverrides` against the source definitions and base
  settings. It reports non-string/empty tool entries, duplicate tools, unknown
  `sandbox_*` names, a partial Sandbox toolset, and Sandbox tools present in an
  allowlist without an explicit source opt-in. Each issue is logged as
  `[pocockpit] Sandbox subagent self-check: <message>` and exposed on
  `SandboxAgentDir.selfCheckIssues`; the overlay is still written so the
  Session can start with the rest of its configuration.
- `process.env.PI_CODING_AGENT_DIR` is pointed at the overlay for the worker and
  the children it spawns. `dispose()` removes the overlay and restores the
  previous value (deleting the variable when there was none) only while the
  variable still points at the overlay; a value another writer set is left
  untouched.
- The real `sessions/` directory is never copied: it is symlinked and created in
  the source agent dir, so Session files stay where pi's own discovery looks.
- Overlay `settings.json` edits made by the child are merge-written back into
  the real `settings.json` on dispose (three-way against what the overlay was
  written with, atomic rename), preserving concurrent edits elsewhere.
- Source: `src/main/sandbox-agent-dir.ts` (`prepareSandboxAgentDir`,
  `toolsForAgent`, `mergeSubagentOverrides`, `selfCheckSandboxOverlay`,
  `persistOverlaySettings`), `src/main/project-tldr-agent.ts`,
  `src/main/pi-runtime.ts` (`startPiSession`).
- Tests: `tests/sandbox-agent-dir.test.ts` (overlay `agents/` directory,
  bundled `project-tldr.md` without a Sandbox opt-in, user agent symlinks,
  opt-in expansion for definitions and existing overrides, builtin/read-only
  allowlists producing no Sandbox required child tools, pi-subagents discovery
  and launch planning, and self-check issues).

## Foreground and detached child `parentSession` chain, snapshot provider files

- The parent Session's extension registers a live snapshot provider in a
  process-global registry (`Symbol.for('pocockpit.sandbox.snapshot-provider.v1')`)
  and subscribes `onSandboxSnapshot` to publish the current snapshot to a
  private file keyed by the parent session file (`sandboxSnapshotFilePath`: the
  first 32 hex characters of the sha256 of the session path, inside
  `${XDG_RUNTIME_DIR:-$HOME/.cache/pocockpit}/pocockpit-sandbox-snapshots/`).
  The directory is mode 0700, files are 0600 and written atomically; the file is
  deleted on `session_shutdown` along with the provider.
- On the parent's `session_start`, `createSandboxExtension` registers the built
  child extension entry (`sandbox-child-extension.js`, resolved next to the main
  bundle) as a pi-subagents required child extension through
  `pi-subagents/required-child-extensions` `registerRequiredChildExtensions`
  with id `pocockpit-sandbox`; `session_shutdown` disposes that registration.
  The child entry runs `createSandboxExtension({ childSession: true })`, which
  registers the same `sandbox_*` tools but never publishes a provider.
- A foreground child runs in the parent's process, so it reads the registered
  provider directly and can load `pocockpit-sandbox`; an agent whose explicit
  allowlist opted into Sandbox tools gets them through its planned allowlist.
  A detached child runs in its own process with no provider and cannot resolve
  the process-global required-child-extension registry, so it has no `sandbox_*`
  tools and its strict allowlist must not require them (the opt-in overlay rule
  keeps default allowlists free of Sandbox tools). It reads its
  `sessionManager.getHeader().parentSession` and walks the
  `parentSession` header chain (up to `MAX_PARENT_DEPTH = 4` levels) to the
  nearest published snapshot file. A missing, mistyped, symlinked, wrongly
  permissioned, or other-uid snapshot resolves to
  `EMPTY_WORKER_SANDBOX_SNAPSHOT`, and the child's tools fail closed.
- Source: `src/main/sandbox-provider.ts`, `src/main/sandbox-child-registration.ts`,
  `src/main/sandbox-child-extension.ts`, `src/main/sandbox-extension.ts`
  (`session_start`, `session_shutdown`), `src/main/session-worker.ts`
  (`notifySandboxSnapshot`).
- Tests: `tests/sandbox-subagent-sharing.test.ts` (detached sharing, nested
  `parentSession` chain, missing-snapshot fail-closed, foreground provider,
  snapshot file trust), `tests/sandbox-extension.test.ts` (child toolset,
  child-extension registration).

## No lifecycle tools and no environment leakage

- `preparePiEnvironment()` sets pi's GUI defaults (`PI_SKIP_VERSION_CHECK`,
  `COLORTERM`, `PI_HYPERLINKS`, `PI_IMAGE_PROTOCOL`), points pi-subagents at
  Pocockpit's pi package root via
  `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT`, and deletes
  `KDE_SANDBOX_NAME` so no agent shell can select a Sandbox through the Harness.
- The Harness runner passes an explicit attached Sandbox Name in every command
  and removes `KDE_SANDBOX_NAME` from the child environment
  (`sandboxHarnessEnv`); every call carries a bounded timeout from
  `SANDBOX_HARNESS_TIMEOUTS_MS` and the selected bounded overrides.
- Source: `src/main/pi-runtime.ts` (`preparePiEnvironment`),
  `src/main/sandbox-harness.ts` (`sandboxHarnessEnv`,
  `createSandboxHarnessRunner`).
- Tests: `tests/pi-runtime.test.ts` ("scrubs `KDE_SANDBOX_NAME` from the worker
  and agent environment"), `tests/sandbox-extension.test.ts` ("keeps tool
  descriptions free of lifecycle verbs and Harness CLI env"),
  `tests/sandbox-harness.test.ts`.
