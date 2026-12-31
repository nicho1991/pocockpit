# Stage-aware Sessions and Project Timeline — Pocockpit seams

Research ticket: [#145](https://github.com/nicho1991/pocockpit/issues/145) (map [#140](https://github.com/nicho1991/pocockpit/issues/140)).
Sources: Pocockpit `origin/master` at `a6d75f0`, installed `@earendil-works/pi-coding-agent@1.10.0`
(`node_modules/.../dist/**`), `docs/*.md`, local `~/.config/pocockpit/state.json` and session
transcripts under `~/.pi/agent/sessions/` (read-only inspection), `~/.agents/skills/*` and
`~/.pi/agent/handoffs/`. Line numbers are for those trees. Unverified items are marked **unverified**.

## 1. Session metadata & persistence seams

| Fact | Evidence |
|---|---|
| `SessionSummary` carries id, path, workingDirectory, projectId, title, modifiedAt, archived plus runtime overlay fields (running/generating/unread/queue/error/pendingQuestionnaire). No stage, round, timeline or skill field. | `src/shared/session.ts:7-21` |
| Discovery uses pi's `SessionManager.listAll()` and maps only `id`, `path`, `cwd`→`workingDirectory`, `firstMessage`, `modified`, `name`. | `src/main/session-discovery.ts:3-14` |
| `listAll()` walks `~/.pi/agent/sessions/--<path>--/*.jsonl`, stats and reads every transcript to build `SessionInfo` (`firstMessage` is the first user text, `allMessagesText` also exists). Discovery is already a full-transcript pass over all sessions on refresh, not a cached index. | `node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts:163-177`; `dist/core/session-manager.js:502,543-544,572,1506-1567` |
| `deriveSessionTitle` uses `name`, else collapsed `firstMessage`, truncated to 60 chars. A first message beginning `<skill name="…">` therefore becomes the raw title leak the map notes. | `src/shared/session.ts:53-71` |
| `RememberedSession` persists only `id`, `path`, `archived`, optional `projectId`; `parseRememberedSession` drops every unknown key and rejects malformed `projectId`. | `src/main/app-state.ts:23-28,132-156` |
| `mergeDiscoveredSessions` builds `SessionSummary` from discovered fields plus only remembered `projectId`/`archived`; `mergeRemembered` rebuilds remembered entries with only those same fields; `catalogStateOf` copies only the fixed project fields and passes remembered Sessions through. Any new session field (stage/round/inference confidence) must be threaded through all three plus `CatalogState`/`RememberedSession` parsers and `SessionCatalog` overlays. | `src/main/session-store.ts:98-130,133-177,226-250`; `src/main/app-state.ts:30-37` |
| `mergeDiscoveredSessions` only emits Sessions present in `discover()`. Remembered entries whose transcript is missing stay in `state.json` but are absent from the live catalog (dormant). A stage record stored only in `RememberedSession` therefore disappears from UI/sidebar with its transcript, though it survives state rewrites. | `src/main/session-store.ts:146-177,246-262` |
| Rename is disk-backed: title changes append a `session_info` entry to the pi transcript via `SessionManager.open(path).appendSessionInfo(name)`; `store.setTitle` persists with `shouldPersist: false` because `listAll()` rediscovers the name. Stage data has no pi-transcript home today, so it must either persist in `state.json` (`RememberedSession`/catalog) or be written as a pi custom entry through the SDK. | `src/main/session-manager.ts:192-203,955-998`; `src/main/session-store.ts:585-595` |
| `CATALOG_VERSION = 4`. `parseCatalogState` accepts `4` and `3` (`requireNotes: true`), `2` (`requireNotes: false`), and `undefined` migrates v1; unknown versions are rejected. `parseCatalog` requires `sessions` to be an array and validates projects/sessions strictly. | `src/main/app-state.ts:19,176-195,242-253` |
| Adding an optional field to remembered sessions/projects can stay backward-compatible under v4 if absent-by-default and tolerated by parsers; a schema bump to v5 must add `version === 4` to `parseCatalogState` and update tests that assert exact `version` values. `mergeRemembered`/`catalogStateOf` must preserve new fields or every save drops them. | `src/main/app-state.ts:242-253`; `tests/app-state.test.ts` (v4 expectations); `tests/project-catalog-v4.test.ts` |
| `state.json` lives at `join(app.getPath('userData'), 'state.json')` with `userData` pinned to `appData/pocockpit` (observed `~/.config/pocockpit/state.json`). Top-level sections are `window`, `catalog`, `attachments`, `questionnaires`; saves read latest state and merge one section atomically (temp file + rename). A new top-level timeline section requires extending `AppState`, `AppStateStore`, `parseAppState`, `mergeAppState` and the store, or timeline state must live inside `catalog` (project record or a catalog-level map) and be preserved by `catalogStateOf`/`parseCatalog`. | `src/main/index.ts:43-45,108-114`; `src/main/app-state.ts:39-50,266-292,324-346,360-415` |
| `ProjectRecord` has only id/name/archived/notes/directory/branch/initialRepoPaths; no timeline, rounds or stage fields. | `src/shared/project.ts:6-19` |
| Project tools receive a compact `ProjectStatePayload` built from the live catalog (projects + sessions with id/title/projectId/archived/running/focused/modifiedAt, truncated at 200 sessions/50KB/2000 lines). It has no stage/timeline field; adding one is additive but consumes payload budget and changes the agent-visible contract pinned by tests. | `src/shared/project-context.ts:17-40,134-161,251-310`; `tests/project-context.test.ts` |

**Implication.** Explicit stage/round belongs in `state.json` (either a new optional field on
`RememberedSession` and/or project-level timeline rounds) because pi only persists `session_info`
names and transcript messages; deriving it purely from transcript is a heuristic. Keep transcript
discovery untouched so rename, discovery, and dormant-session semantics do not regress. If saved in
`RememberedSession`, stage survives transcript disappearance in state but not in catalog; if a
Session is later re-discovered it returns automatically.

## 2. Draft Session and slash-command launch path

| Fact | Evidence |
|---|---|
| A Draft is renderer state (`DraftState`: workingDirectory, targetProjectId, prompt; `DraftUiState` adds draftId, commands, commandsStatus, commandsDirectory, sandbox flags, rendered snapshot) plus a lazy main-side prepared runtime. No Session exists and no transcript may be written before the first prompt (ADR 0002). | `src/shared/draft.ts:9-23`; `src/renderer/renderer.ts:312-396`; `docs/adr/0002-prepared-draft-runtime.md` |
| Opening a Draft today only takes `targetProjectId`; `draftForNewSession` retargets/keeps existing prompt/directory and has no initial-prompt or stage parameter. `openNewSessionDraft` is called from `+ New Session`, empty state and keyboard/global open. A stage launcher needs a new entry point (or optional prefill argument) that sets project target plus prompt (and optionally stage metadata) before `render()`/`focusDraftPrompt()`. | `src/renderer/renderer.ts:1703-1738,3814,3829,4586`; `src/shared/draft.ts:115-117,143-160` |
| `prepareDraft(workingDirectory, targetProjectId)` lazily spawns at most one prepared pi runtime per directory, waits for its command catalog, reuses it for send, and idle-cancels after 5 minutes. It accepts no stage/prompt data. | `src/main/session-manager.ts:160-165,1025-1090`; `docs/adr/0002-prepared-draft-runtime.md` |
| The renderer requests commands only when `resolveDraftPreparation` says so; `detectSlashCommandQuery` matches only a prompt whose whole text is `/query` (`^(\s*)\/(\S*)$`). A prefilled prompt like `/skill:grill-with-docs context...` does not match the slash query (space breaks it) and does not need the menu; a bare alias like `/prototype, read …` also does not match, so no runtime is prepared and `normalizeDraftCommandAlias` has an empty command catalog — the alias is never rewritten. | `src/shared/draft-command.ts:61-72,226-244,285-300`; `src/renderer/renderer.ts:1612-1701`; `src/main/pi-runtime.ts:296-310` |
| The slash menu filters/ranks pi commands including `skill:*` entries (`skillBareName` strips `skill:` for matching) and completion writes `/${command.name} `. Commands come from pi's `InteractiveMode` autocomplete provider (`createBaseAutocompleteProvider().commands`), including skills registered by pi. | `src/shared/draft-command.ts:74-76,196-224,246-255`; `src/main/pi-interactive-adapter.ts:15-57`; `dist/core/agent-session.js:2913-2914` |
| Send from UI constructs exactly `{workingDirectory, prompt, targetProjectId?, draftId}`; bridge parser validates the same; `sendDraft` resolves the locked Project directory, adopts the prepared runtime if any, marks it non-draft, calls `store.addSession({id, path, workingDirectory, projectId, title: deriveSessionTitle({firstMessage: prompt}), modifiedAt})`, then posts `{type:'submit', text: prompt}`. Any explicit stage must be added to `DraftSendRequest`/parse and to `addSession`/`NewSessionRecord` so it is recorded at the exact moment the Session comes into existence. | `src/renderer/renderer.ts:2083-2130`; `src/shared/bridge.ts:225-230,1413-1435`; `src/main/session-manager.ts:1091-1167`; `src/main/session-store.ts` `addSession` |
| `submitPrompt` normalizes a bare exact skill alias via the cached command catalog, then calls `adapter.submitPrompt`. Pi itself expands `/skill:name args` in `_expandSkillCommand` only when text starts with `/skill:`: it reads the skill file and builds a `<skill name="…" location="…">…</skill>` user message with args appended. Bare `/prototype …` is not expanded by pi; only Pocockpit's alias normalizer turns it into `/skill:prototype …` when a command catalog exists. | `src/main/pi-runtime.ts:296-310`; `dist/core/agent-session.js:1871-1890` |
| A stage action can therefore open a Project-scoped Draft prefilled with `/skill:<skill> <carried context>` (or prompt-prose plus explicit skill command) in the Project Directory. This keeps the real skill Session, Questions/Artifacts/terminal, and existing send path; ADR 0002 forbids treating the prefilled Draft as a Session or writing transcript/stage state before send. Stage-specific input (e.g. carried handoff selection, round picker) has no existing field in `DraftState`/`DraftProjection` or a renderer composer section; it would be new pure state + draft-pane rendering. | `src/shared/draft.ts:9-23,32-55`; `src/renderer/renderer.ts:2188+` (`renderDraftPane`); `docs/adr/0002-prepared-draft-runtime.md` |

**Launch constraint.** Prefill must begin with `/skill:<name>` (or an explicit stage launcher
action), not a bare alias, or pi will not expand it when the prepared runtime/command catalog is
absent. The prompt textarea and lock/Project-target rules (`projectDraft`, `canSendDraft`) already
work for this; the gap is an open-with-prefill path and carrying explicit stage metadata through
send.

## 3. Stage/completion signals, cost, and where inference runs

### Available data (verified locally)

| Signal | Evidence / availability |
|---|---|
| **Explicit skill invocation** | Pi persists the expanded skill request as the first user message `<skill name="…" location="…">…</skill>` (or `<skill…>\n\nargs`), parsed by `parseSkillBlock`; `firstMessage` in `SessionInfo` is that raw text. Real workspace transcripts contain `<skill name="grill-with-docs">`, `prototype`, `to-spec`, `implement-spec`, `retro`, `handoff`, `wayfinder`. | `dist/core/agent-session.js:64,1871-1890`; `dist/core/session-manager.js:543-544`; `dist/core/session-manager.d.ts:163-177`; `~/.pi/agent/sessions/--home-nicholas-workspace--/*.jsonl` |
| **SKILL.md reads / tool calls** | Transcript assistant tool calls include `toolCall`/`tool_use` arguments (e.g. `read` of a `SKILL.md`, `bash` `gh issue`/`gh pr`). `tools/retro/session-stats.mjs` already scans transcript JSONL for roles, tool calls, usage, titles, guard blocks. | `tools/retro/session-stats.mjs`; `src/renderer/renderer.ts` not involved (workspace tool); transcript inspection |
| **Handoffs** | Handoff convention writes `~/.pi/agent/handoffs/<slug>.md` (overwritten per workstream, deleted when landed/abandoned). Current files are `pocockpit-<feature>.md`, `workspace-health-check.md`; not keyed by Project id/name. | `~/.agents/skills/handoff/SKILL.md`; `ls ~/.pi/agent/handoffs`; `src/main/session-store.ts` has no handoff reference |
| **Prototype / settled capture** | Prototype convention records a prototype branch and `## Settled interactions` on the ticket/spec (or linked file), and `SETTLED.md`-style markers are not present in the workspace today (`find` found none). Artifacts published with `present_artifact` are persisted per Session in `state.json` attachments (kind/title/ref) and also appear as transcript tool calls. | `~/.agents/skills/prototype/SKILL.md`; `src/main/attachment-store.ts:50,65-77`; `src/shared/attachment-store.ts:102-156`; `src/main/artifact-extension.ts` |
| **GitHub issues/PRs** | Main already runs `gh` with `execFile` for Project PR discovery per repo (`headProjectBranch` queries) and exposes `ProjectPullRequest`/`ProjectRepoState` cards; unavailable outcome is explicit (`pullRequestsUnavailable`). Wayfinder issue labels live on the workspace tracker, which is the Project Directory repo only when that directory is the workspace repo. | `src/main/project-repos.ts:38,122-146,234-269`; `src/shared/project-repos.ts`; `src/shared/project-overview.ts:106-260` |
| **Retro artifacts** | `tools/retro/project-sessions.mjs` (workspace repo, not Pocockpit) reads `~/.config/pocockpit/state.json` catalog and prints transcript paths/`--stats` per Project; `~/.pi/agent/retros/` currently holds only a `desktop-timer-*` directory, no Project-keyed retro convention. | `tools/retro/project-sessions.mjs`; `tools/retro/session-stats.mjs`; `ls ~/.pi/agent/retros` |

### Placement and cost

- **Main process, not renderer.** The renderer is sandboxed with no Node access
  (`docs/agents/architecture.md`); filesystem transcripts, `~/.pi/agent/handoffs`, git/prototype
  branches and `gh` all belong to main. Renderer should receive precomputed stage/timeline view
  state through the catalog/bridge and pure shared view models, following the existing pattern
  (`projectRepos` is fetched by main via IPC and projected in `shared/project-overview.ts`).
- **Discovery already pays the transcript-read cost.** `listAll()` parses all JSONL files and
  returns `firstMessage`/`allMessagesText`, so extracting the explicit skill tag from
  `firstMessage` in `discoverPiSessions` adds essentially no I/O. Deeper parsing (tool calls,
  handoff reads, usage) should be lazy/cached by path + mtime and bounded, not repeated on every
  `notifyCatalog()` (which fires on each generating/queue/archive change).
- **`gh` is network/subprocess work.** Reuse `project-repos.ts`'s per-repo query and its
  `pullRequestsUnavailable` fallback, cache results alongside `ProjectReposSnapshot`, and keep
  backfill off synchronous UI render/startup. Never block `sendDraft` or catalog notifications on
  inference.
- **Hybrid completion:** heuristic signals (skill tag, handoff, SETTLED/spec issue, PR state, retro
  edit) can prompt a confirmable next-stage suggestion; an explicit recorded stage/round must be
  authoritative because signals are uneven (see §6).

## 4. UI seams

### Project Overview (Project Timeline)

- `shared/project-overview.ts` is a pure view model: `ProjectOverviewView` currently has `legacy`,
  `identity`, `note`, `repositories` only (`src/shared/project-overview.ts:155-160,266-304`).
  `projectOverviewView(project, snapshot, options)` takes only the project and repo snapshot; a
  timeline needs a new pure input (e.g. stage/round records + session stage summary) and a new view
  field, keeping date/copy formatting testable without DOM.
- `src/renderer/project-overview.ts` builds header → note section → repositories section and does
  `root.append(header, noteSection, reposSection)` (`:133-224`), with `render()` syncing each
  section, `flushPending()`, `forgetProject()` and `clear()`. A **Project Timeline** section slots
  naturally between header and note or between note and repositories; it must be added to
  `build`, `render`, and likely cleared/rebuilt on project change.
- `renderer.ts` calls `projectOverviewView(project, projectRepos.get(project.id) ?? null)` and
  `renderProjectOverview(project)` (`src/renderer/renderer.ts:963+`); timeline data therefore has
  to reach the renderer through the catalog or a new IPC snapshot fitting the existing
  `projectRepos` pattern (`ensureProjectRepos` in renderer tests).
- **Hard test seam:** `tests/renderer-project-overview-ui.test.ts:136-162` explicitly asserts the
  Overview contains only identity/note/repositories DOM strings and `not.toContain('Sessions')`.
  Adding a timeline section requires deliberately updating this test and `tests/project-overview.test.ts`
  exact copy constants; it is a signal, not an accidental blocker.

### Sidebar (stage-grouped Sessions)

- `shared/sidebar.ts` projects one selected Project/Ungrouped group with a flat
  `sessionList.rows: SidebarSessionRow[]`, sorted by recency (`:25-83,336-386`); archived Sessions
  are separate. `SidebarSessionRow` has no stage field, `SidebarProject.sessionCount` counts all
  active Sessions, and `findSelectedGroup` / empty-state / rail counts assume flat rows.
- `renderer.ts` `renderRail` renders project rail buttons (`:3577+`), `computeProjection` calls
  `projectSidebar` twice for archived state (`:2660-2675`), and `renderSessionList` renders one
  flat `model.rows` list plus `+ New Session` and the archived section (`:3752-3846`). Stage
  grouping requires a new group structure in `SidebarSessionList` (stage groups + Side
  sessions/Uncategorised bucket, with ordering/round order) and grouped rendering/CSS, plus new
  `tests/sidebar.test.ts` expectations (existing tests pin flat rows, recency order, counts and
  archived section).
- A stage launcher entry point can live next to the existing `+ New Session` affordance or in the
  Project Overview/Sidebar actions; both currently call `openNewSessionDraft(model.project.id)`
  (`renderer.ts:3814,3829`).

### Tabs, ADR 0009, glossary and checks

- Tabs are fixed: `MAIN_TABS = ['project','terminal','questions','artifacts','sandboxes']`,
  `PROJECT_SESSION_TABS = MAIN_TABS`, `UNGROUPED_SESSION_TABS` omits project
  (`src/shared/main-tabs.ts:3-9`). `mainPaneMode` shows `project-overview` when a Project is
  selected with no focused Session, `draft` when a Draft is open, `archive`, `session`, `idle`
  (`:74-88`). `mainTabVisibility` hides the tab bar for New Project, Draft and Project Overview
  (`:117-150`), and tests assert this ordering. Timeline on the existing Project Overview reuses
  the Project pane and needs no new tab; stage launch uses the existing Draft pane.
- **ADR 0009 constraint:** the decision bullet fixes the overview to identity header → Project
  Note → Repositories with "no **Sessions** section" (`docs/adr/0009-project-directory-and-project-branch.md:12`)
  and the glossary defines **Project Overview** with exactly those three parts and "has no
  Sessions section" (`GLOSSARY.md:27-29`), **Project Tab** tab order (`GLOSSARY.md:31-33`).
  A Project Timeline is compatible with "no Session list" (it shows stages/rounds/launch actions,
  not a Session list), but ADR 0009's UI bullet and the glossary wording must be amended via
  `domain-modeling`, and new terms (**Workflow Stage**, **Round**, **Project Timeline**, **Side
  sessions / Uncategorised**) added to `GLOSSARY.md`.
- `npm run check:glossary` (`scripts/check-glossary-vocabulary.mjs`) machine-checks only a fixed
  `CHECKED_TERMS = ['sandbox link','sandbox binding','dangling','project root']` list of
  `_Avoid_` terms and verifies they remain listed; it does not automatically scan new terms unless
  the fixed list is extended. `npm run check:unused-exports` fails on unused exports unless
  allowlisted in `scripts/check-unused-exports.mjs`. Renderer tests are source-string tests reading
  `src/renderer/*.ts`, `style.css`, `index.html` (e.g. `tests/renderer-project-overview-ui.test.ts`,
  `tests/sidebar.test.ts`, `tests/renderer-projects.test.ts`); pure view models get unit tests.

## 5. Skill integration options

Current state:

- Pocockpit runs the real pi `InteractiveMode` with inline extensions (`present_artifact`,
  `current_project`, `all_projects`, `project_notes`, `questionnaire`, `sandbox_*`) and prompt
  sections; there is **no** stage tool, extension, or metadata today
  (`src/main/pi-runtime.ts:121-190`; `src/main/project-extension.ts`; `src/main/artifact-extension.ts`).
- Skills are disk files under `~/.agents/skills/<name>/SKILL.md` discovered by pi; `/skill:name`
  expands the skill body into a user message prefixed with `<skill name="…" location="…">` (or
  with args after the block). `disable-model-invocation` skills are only reachable via `/skill:name`
  (`pi docs/skills.md`; `dist/core/agent-session.js:1871-1890`).
- Handoff convention is prompt-only: the `handoff` skill writes a Markdown file under
  `~/.pi/agent/handoffs/<slug>.md`; Pocockpit does not read it and it is transient.

Options for a skill run to announce stage start/completion, and what each proves:

1. **Prompt-only / skill-file convention.** Add an instruction in `SKILL.md` (or the prefill
   context) telling the agent to announce stage start/completion, write a marker/tool call, or
   include a stage marker in its final message/handoff.
   - No code change; works for external skills and non-Pocockpit harnesses.
   - Only proof is transcript text/tool calls; the model can omit or format it differently, and
     detection must parse free text. Weakest contract; no structured state update.
2. **Pocockpit extension tool (recommended contract seam if structured proof is needed).** Add a
   small inline extension in `pi-runtime.ts` `extensionFactories` registering e.g. a
   stage-announcement tool (or `pi.registerTool`) that sends a worker→main message through the
   existing `session-worker-protocol.ts` / `session-worker.ts` channel (the same request/response
   pattern as `projects-state-request`/`questionnaire-*`) so main records start/completion in
   `state.json` and notifies the catalog. The call is persisted in the transcript as a structured
   `toolCall` entry and its result can fail closed when ungrouped/unknown. This matches the
   existing extension seams and `docs/agents/pi-runtime-seams.md` (parent-only inline factories;
   children do not inherit them), and gives machine-checkable proof: transcript tool entry +
   persisted stage record + catalog/UI tests. Requires new protocol messages, tool schema, and
   skill prompt snippet/guidelines; skills can then call the tool (or the launcher can rely on the
   explicit record on send).
3. **Handoff/marker-file convention.** Keep handoff files or write a repo marker (e.g. under
   `~/.pi/agent/handoffs` or a branch `SETTLED.md`). No skill/code coupling beyond text, but
   handoffs are per-workstream, overwritten/deleted, not Project-keyed, and markers in the Project
   Directory can collide across Projects/rounds; only signals stage boundaries, not live state.

**What proves it:** the exact expanded `<skill name="…">` user entry (or a structured stage tool
call) in the Session JSONL, the persisted stage/round record in `state.json` (and its absence for
Drafts before send), a catalog/UI delta (sidebar group/timeline advance), and tests at the pure
projection + worker-protocol seams. A real skill run should be verified in the next implementation
ticket with a fresh Session; research-only evidence here cannot prove model compliance with a new
prompt instruction.

## 6. Findings that constrain or challenge settled framing

1. **Five macro stages vs skill names are not 1:1.** Skills observed and installed include
   `grill-with-docs`, `grilling`, `wayfinder`, `prototype`, `to-spec`, `to-tickets`,
   `implement-spec`, `retro`, plus cross-cutting `handoff`. `wayfinder` appears inside Explore &
   decide; `handoff` is not a stage; `to-tickets` is skipped in the observed clean pipeline; a
   session can invoke `/handoff` mid-stage. Detection and the launcher need an explicit
   stage↔skill mapping and multi/ambiguous-skill handling; do not map every skill tag to a stage.
   (`~/.agents/skills/*`; confirmation from map #140 past-session evidence; our transcript scan
   shows `prototype`, `handoff`, `retro`, `grill-with-docs`, `to-spec`, `implement-spec`,
   `wayfinder`).
2. **Explicit stage persistence does not exist yet and must be added through the strict catalog
   path.** `RememberedSession` parsing drops unknown fields; `mergeRemembered`, `catalogStateOf`,
   `CatalogState` and `SessionSummary` are closed lists. Adding stage/round is a schema change
   (optional field under v4 or v5 bump with migration) and must also decide whether stage lives on
   remembered Sessions, in a project timeline map, or in pi custom transcript entries. `CATALOG_VERSION`
   tests assert exact shapes. (§1 evidence.)
3. **Skill tag reliability for legacy backfill is partial, and bare aliases break the assumption.**
   Pi only expands `/skill:name`; Pocockpit rewrites a bare leading `/prototype` alias only when a
   prepared Draft runtime has loaded the command catalog. Two real Dec 31 sessions start with
   literal `/prototype, read …` (comma means no slash query → no prepare → no rewrite) and have no
   `<skill>` block. Backfill must treat missing/raw slash text as uncertain (Side sessions /
   Uncategorised) and can recover some signals from `SKILL.md` reads, handoff/gh tool calls and
   artifacts; explicit stage records are authoritative from then on. This matches the map's
   "uncertain Sessions go to Uncategorised" but rules out treating "no skill tag" as "no stage".
4. **ADR 0009 currently fixes the Project Overview to identity + Note + Repositories and tests pin
   it.** "Timeline on Project Overview with no Session list" is compatible in intent, but requires
   a deliberate ADR 0009 amendment and GLOSSARY update via `domain-modeling`, plus updating
   `tests/renderer-project-overview-ui.test.ts` and `tests/project-overview.test.ts`; the glossary
   check does not enforce new terms automatically (`CHECKED_TERMS` is fixed). (§4 evidence.)
5. **ADR 0002 forbids Draft Sessions being Sessions or writing transcripts before send.** A native
   stage launcher must prefill the Draft and only record stage at `sendDraft`/`addSession`; it
   must not create a Session on launcher click or persist a ghost Session if the Draft is
   discarded. Prefill must start with `/skill:<name>` to expand reliably (bare aliases depend on
   the lazy prepared runtime). (§2 evidence.)
6. **Completion signals are uneven / not directly Project-keyed.** Handoffs are global workstream
   files deleted when landed; no `SETTLED.md` exists in the workspace (settled captures live in
   ticket comments/prototype branches); PR discovery needs `gh` availability and is per repo under
   the Project Directory; retro artifacts have no Pocockpit Project convention. The hybrid
   "detect signals → show confirmable prompt; allow manual mark-done/override" framing is sound,
   but the spec must name each signal's scope, failure mode, and that only the explicit stage/round
   record is authoritative.
7. **Session title leak has a concrete cause.** `deriveSessionTitle` falls back to raw
   `firstMessage`, and pi's `firstMessage` is the expanded `<skill name="…">…</skill>` block
   (`dist/core/session-manager.js:543-544,572`; `src/shared/session.ts:53-71`). This is not a
   blocker for stage work, but the stage launcher/backfill may want to strip the skill block when
   deriving or displaying titles; do not assume `name` is always set.

## 7. Not verified / open for the spec

- Exact effect on pi's transcript of adding a custom extension stage tool (`pi.appendEntry` vs
  `appendCustomEntry` API availability and whether children/subagents or forks carry it) — not
  exercised here; verify against `docs/extensions.md` / SDK before choosing option 2.
- Whether pi `SessionManager.listAll()` cost becomes unacceptable with many large transcripts;
  measured only structurally (it parses every JSONL). The implementation spec should set a cache/
  budget if stage inference reads beyond `firstMessage`.
- Prototype marker convention actually used by past work (settled captures live in tickets; no
  `SETTLED.md` found), and where a Project's spec issues live when the Project Directory contains
  multiple repos.
- How wayfinder labels/issues map to a Pocockpit Project when the map issue lives in the
  workspace repo vs a nested app repo.
- Real skill-run compliance with any new stage-announcement prompt/tool; requires a live Session
  proof later.
