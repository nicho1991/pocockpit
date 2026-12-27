# pi runtime surfaces for Project context and a live Projects/Sessions read-only tool

Research ticket: [#94](https://github.com/nicho1991/pocockpit/issues/94). Builds on
[`research/pi-sandbox-context.md`](https://github.com/nicho1991/pocockpit/blob/research/pi-sandbox-context/research/pi-sandbox-context.md)
(branch `research/pi-sandbox-context`, ticket #57) and [ADR-0002](../docs/adr/0002-artifacts.md).

Sources: installed `@earendil-works/pi-coding-agent@1.10.0` (`node_modules/.../dist/**/*.d.ts`,
`docs/*.md`), `pi-subagents@0.90.0` (`src/**`, `docs/agents.md`), Pocockpit master at `de447fc`
(`src/main/*`, `src/shared/*`, `docs/adr/*`). Line numbers are from those exact trees.
Items not verified against source are marked **unverified**.

## 1. Fixed runtime shape (unchanged from #57)

| Fact | Source |
|---|---|
| One Electron utility process per Session, one `AgentSessionRuntime` + one `InteractiveMode` in-process | `src/main/session-worker-host.ts:28-31`; `src/main/pi-runtime.ts:69-131`; #57 §1 |
| Pocockpit supplies `createRuntime` and therefore owns `resourceLoaderOptions` (`extensionFactories`, `appendSystemPrompt`) | `src/main/pi-runtime.ts:79-108` |
| `createRuntime` runs once at worker start and again on every session replacement (`newSession`/`switchSession`/`fork`) | #57 §1, `dist/core/agent-session-runtime.js:346-350` |
| Main↔worker control channel is the fixed `MainToWorkerMessage` union: `start` (`cwd`, `resumeFile?`, `sessionId?`, `cols`, `rows`), `input`, `submit`, `resize`, `remove-queued`, `rename`, `stop`. No context-update message and no restart message | `src/shared/session-worker-protocol.ts:13-34`; `src/main/session-manager.ts:426-437` |
| A Session's `cwd` is the Project directory, fixed when the worker is spawned (`start.cwd`) or resumed (`session.project`) | `src/main/session-manager.ts:426-448`; `:756-762` |
| Pocockpit has no "move Session to another Project" path today: `project` is written once into the catalog at creation (`RememberedSession.project`) and nothing rewrites it | `src/main/app-state.ts:9-14`; `src/main/session-manager.ts:756-762`; grep for move/relocate finds none |
| A pi Session's cwd is not changeable after creation: no extension API sets it; session replacement enters a new cwd | `dist/extensions/types.d.ts:239-279`; `docs/extensions.md:431` |

Consequence: "Project context" can only be a worker/extension-held value; it cannot be folded
into pi session `cwd`, and moving a Session between Projects means a new runtime (new worker or a
session replacement), not an in-place edit.

## 2. (a) Injecting per-Session Project context into the system prompt

Two surfaces exist and only these two matter (skills/prompt-template paths are disk-bound, ruled
out by the same reasoning as #57 §3):

| Surface | Where set | Read when |
|---|---|---|
| `resourceLoaderOptions.appendSystemPrompt: string[]` (already used for `ARTIFACT_HARNESS_NOTE`) | `src/main/pi-runtime.ts:100` | `DefaultResourceLoader.reload()`; i.e. at `createRuntime` and on `session.reload()` (`dist/core/resource-loader.js:503-514`, #57 §3) |
| Extension `before_agent_start` → `event.systemPromptOptions.sections` (or `.appendSystemPrompt`) | per-run handler in an inline extension factory | every run, after input handling, before the agent loop (`docs/extensions.md:318-336`) |

### 2.1 Creation, resume, reload, compaction

- **Creation / resume**: both surfaces are available, because `createRuntime` builds a fresh loader
  and extension set per runtime, and resume goes through `createRuntime` too
  (`src/main/pi-runtime.ts:79-108`; `src/main/session-manager.ts:440-448`). A `before_agent_start`
  handler additionally sees `session_start` with `reason: "startup" | "new" | "resume" | "fork"`
  (`docs/extensions.md:393`, `:473-483`), which is the place to reconcile state on resume.
- **Reload**: `session.reload()` / `ctx.reload()` requires idle, re-runs `_resourceLoader.reload()`,
  rebuilds the prompt, and emits `session_start` with `reason: "reload"` (#57 §3;
  `docs/extensions.md:1513-1545`). A static `appendSystemPrompt` value survives a reload (same
  loader options, `src/main/pi-runtime.ts:100`); an `appendSystemPromptOverride` closure is
  re-invoked per reload (#57 §3).
- **Compaction**: compaction rewrites the *message* span, not the prompt. The prompt is rebuilt
  for the post-compaction request (`docs/compaction.md:78-81` shows the `prompt` column), and
  `before_agent_start` fires again for the next run. A `before_agent_start` section therefore
  re-asserts itself automatically after compaction; `appendSystemPrompt` does too, because it is
  part of the prompt builder. Compaction also invalidates prompt cache by construction, and
  summarization requests disable cache writes (`docs/compaction.md:23`). No compaction-specific
  hook is needed for Project context; `session_before_compact`/`session_compact` exist if a
  summary-time note is ever wanted (`docs/extensions.md:534-571`).
- **Subagents** (`pi-subagents@0.90.0`, loaded into every Pocockpit Session through
  `additionalExtensionPaths`, `src/main/pi-runtime.ts:449-454`): child sessions construct their
  **own** `DefaultResourceLoader` (`node_modules/pi-subagents/src/runs/shared/child-session.js:455-475`) with their own
  `extensionFactories` (`launch.hooks` + pi-subagents' own + codemode + mcp) and
  `appendSystemPrompt: launch.appendSystemPrompt !== undefined ? [launch.appendSystemPrompt] : []`.
  The parent's `appendSystemPrompt` (`ARTIFACT_HARNESS_NOTE`) is **not** inherited by children.
  Ambient extensions are loaded only for background/detached children (`host === "runner"`,
  `node_modules/pi-subagents/src/runs/shared/child-launch.js:206`), and discoverable ambient extensions are filesystem paths
  — Pocockpit's inline `<inline:N>` factories are not on disk, so they never load in any child.
  Documentation states the same: "Local foreground children ... never load the parent's ambient
  extensions"; "Background children ... load the ambient extensions"
  (`node_modules/pi-subagents/docs/agents.md:580`). A per-Session Project context injected at creation or in
  `before_agent_start` is therefore **parent-only** unless a disk-based extension path is also
  registered (`subagentOnlyExtensions`/`extensions`, `node_modules/pi-subagents/docs/agents.md:479-480`, `:504-510`).

### 2.2 Prompt-cache stability

- `before_agent_start` section edits are **diff patches**: Pi diffs the resulting sections and
  appends one system message patching only the changed sections; models that accept mid-conversation
  system messages keep their cached prefix, other models get the prompt replayed (one cache miss per
  change) (`docs/extensions.md:657-659`; #57 §4).
- Returning `systemPrompt` or setting `forceSystemPrompt` replaces the whole prompt → a cache miss
  per change; do not use it for Project context (`docs/extensions.md:657`).
- Precedent for the "keeps the cache" pattern: pi-subagents sends its `advertised_subagents`
  section as a small appended system message rather than changing the prompt, and notes explicitly
  that this "only works if no other loaded extension returns a replacement `systemPrompt` from
  `before_agent_start`; in that case Pi folds section changes back into the system prompt and the
  cache is lost for that request" (`node_modules/pi-subagents/docs/agents.md:399`). That is a hard constraint on any
  Pocockpit Project-context extension: never return `systemPrompt`.
- A static `appendSystemPrompt` entry is the most cache-friendly form: constant per runtime, no
  per-run patch. A per-run section that flips (Project changed, session list changed) costs a patch
  per flip and persists the patch in the transcript (#57 §4.1).
- Practical rule: inject **only slow-changing facts** (Project name, path, sibling Projects list)
  into the prompt; never splice the live Projects/Sessions table into the prompt — that changes on
  every rename/new session and would produce a patch on nearly every run. Put the live table behind
  the tool instead (see §3-4).

## 3. (b) Registering a read-only live-state tool

API and semantics, verified in `@earendil-works/pi-coding-agent@1.10.0`,
`docs/extensions.md:1582-1610`, `:2230-2360`, `:2775-2810`, `dist/extensions/types.d.ts:295-306`,
`:554`:

- `pi.registerTool({ name, label, description, promptSnippet?, promptGuidelines?, parameters,
  execute(toolCallId, params, signal, onUpdate, ctx), outputSchema?, annotations?, exposure?,
  defaultActive?, executionMode? , ... })`; schemas are `typebox` (`Type.Object`), as used already
  in `src/main/artifact-extension.ts:16-37`.
- `execute` receives an `ExtensionToolContext` = `ExtensionContext` + `tools`, `executeTool`; the
  base context exposes `cwd`, read-only `sessionManager`, `model`, `isIdle()`,
  `getSystemPrompt()` (`dist/extensions/types.d.ts:239-279`). It does **not** expose Pocockpit app
  state (§4).
- **Session scoping**: a tool registered from an inline `ExtensionFactory` is scoped to the Session
  whose runtime invoked the factory. Pocockpit already does this: `createArtifactExtension(cwd, publish)`
  called from `createRuntime` (`src/main/pi-runtime.ts:96-99`; `src/main/artifact-extension.ts:87-106`),
  so a `projects` tool registered in the same factory is intrinsically per-Session (per worker,
  per runtime). `registerTool` may also be called later, e.g. inside `session_start`
  (`docs/extensions.md:1586-1590`).
- **Read-only**: mark the tool with `annotations: { readOnlyHint: true, idempotentHint: true,
  openWorldHint: false }` if a permission extension is ever added (`docs/extensions.md:2799-2810`);
  pi does not enforce annotations, they are hints. Read-only is a contract of the implementation.
- **Visibility to subagents**: none by default — child sessions build an independent loader with
  their own `extensionFactories` (§2.1), so a Pocockpit inline factory's tools do not exist in
  `pi-subagents` children, foreground or background. Even in the parent, the tool is declared to
  the model while active (`exposure: "direct"` default) and can be pulled out of the prompt with
  `defaultActive: false`, `exposure: "hidden"`, or `exposure: "deferred"`/`"codemode"`
  (`docs/extensions.md:2791-2801`). Note `promptSnippet` is what puts a one-line entry in the
  `<tools>` section; omission keeps it out of that section (`docs/extensions.md:2215`).
- Adding a tool to a live Session is not free: "Pi stores the initial prompt and tool loadout in the
  transcript's first system message, then appends tool and prompt deltas before the next model
  request. Providers that cannot represent a transition receive a complete transcript checkpoint,
  which may invalidate the cached prefix" (`docs/extensions.md:2684`). Registering the tool in the
  same factory as `present_artifact` at `createRuntime` keeps the tool set stable from the first
  request; registering it lazily costs a cache transition. `pi-subagents` itself works around this
  by exposing a small `subagents_enable` loader to fresh parent Sessions on cache-sensitive models
  (`node_modules/pi-subagents/README.md:47`).
- **Tool output size**: pi does not hard-cap custom tool results, but built-in tools are limited to
  **50 KB / 2000 lines** and pi exports the truncation helpers for custom tools
  (`docs/extensions.md:2484-2530`). MCP text results over **20 KB** reach the model with the middle
  removed (`docs/mcp.md:261`). During compaction, tool results are serialized truncated to **2000
  characters** (`docs/compaction.md:291`). A Projects/Sessions listing tool must truncate and
  summarize its own output, and should accept a filter/limit argument to keep the common call small.

## 4. Where the extension runs, and whether it can see live main-process state

- Pocockpit's extensions run **inside the Session Worker process**, in-process with Pocockpit's own
  worker code: `resourceLoaderOptions.extensionFactories` are plain closures created in
  `src/main/pi-runtime.ts:92-99`, and `loadExtensionFactories` invokes them in-process
  (#57 §4; `dist/core/resource-loader.js:897-915`). The existing `publish` closure and the
  `session_start` replay give the pattern: worker-side closure → `WorkerToMainMessage` → main
  (`src/main/artifact-extension.ts:92-105`; `src/main/session-worker.ts:39-62`; `src/main/artifact-bridge.ts:26-28`).
- Reaching **main-process** Projects/Sessions state live is therefore possible only over an explicit
  channel. What exists **today**:
  1. Main→worker: the fixed `MainToWorkerMessage` union, with no "project/state" message
     (`src/shared/session-worker-protocol.ts:13-34`).
  2. Worker→main: the `WorkerToMainMessage` union, with no request/response correlation
     (`src/shared/session-worker-protocol.ts:36-52`); `rename` is the only existing request/response
     pair (requestId, `rename-result`) — a precedent for adding one more.
  3. Electron's `process.parentPort` is reachable inside the worker
     (`src/main/session-worker.ts:268-279`), so the transport exists, but Pocockpit owns the typed
     protocol; an extension would not use it directly.
  4. Disk: the catalog is persisted by the main process to `state.json` on each catalog change
     (`src/main/app-state.ts:150-160`; `src/main/session-store.ts:178`), readable from the worker.
     It is written on catalog mutations, so it lags memory and a read is not atomic with respect to
     in-flight changes.

- Options for a live read-only tool, in increasing surface:
  - **Main pushes state to the worker.** A new `MainToWorkerMessage` (e.g.
    `{ type: 'project-context', project, projects, sessions }`) stored in a worker-local value the
    extension closure reads at `execute` time. No restart, no new correlation. Trade-off: main must
    push on every catalog change, and each Session Worker carries a copy of the catalog (bounded,
    but duplicated per worker).
  - **Worker asks main per call.** New `WorkerToMainMessage` `projects-request { requestId }` +
    `MainToWorkerMessage` `projects-response`; the closure returns a pending promise resolved from the
    worker's message loop. Freshest possible, no duplication; adds a request/response pair and a
    timeout path, mirroring `rename`.
  - **File read.** Extension reads `state.json` at call time. Zero protocol work; stale by however
    much the catalog has advanced since the last `saveCatalog`.
  - **No live state at all.** Project context in the prompt is a snapshot injected with `start`
    and the tool reports only what the Session can see (`ctx.sessionManager`, `ctx.cwd`).
- Also relevant: a per-Session `Project` value is available to the extension closure at
  `createRuntime` time (the worker already knows `start.cwd`, `src/main/session-manager.ts:426-437`,
  and Pocockpit passes `cwd` into `createArtifactExtension`). That is enough for static Project
  context; freshness during a long run needs one of the channels above.

## 5. Prompt-cache, output-size, and mid-run Project-move limits (summary)

| Limit | Fact | Source |
|---|---|---|
| Cache stability, section patch | diff-patch of changed sections appended as a system message; prefix preserved on models accepting mid-conversation system messages, one miss per change otherwise | `docs/extensions.md:657-659` |
| Cache stability, forced prompt | returning `systemPrompt` / `forceSystemPrompt` replaces the prompt → miss per change, and breaks pi-subagents' section-diff cache behavior | `docs/extensions.md:657`; `node_modules/pi-subagents/docs/agents.md:399` |
| Cache stability, tool set | adding tools mid-session emits tool deltas / a full checkpoint on providers that cannot represent them; register tools at `createRuntime` | `docs/extensions.md:2684` |
| Static append | `appendSystemPrompt` is constant per runtime and survives reload/resume; no patch per run | `src/main/pi-runtime.ts:100`; #57 §3-4 |
| Tool output | built-ins 50 KB / 2000 lines (helpers exported); MCP 20 KB middle-truncation; compaction serializes tool results at 2000 chars | `docs/extensions.md:2484-2530`; `docs/mcp.md:261`; `docs/compaction.md:291` |
| Mid-run Project move | Session `cwd` is fixed at runtime creation; no API to change it; a Project move requires a new runtime/worker or session replacement, so the prompt context and the tool's captured Project update only at the next runtime | `src/main/session-manager.ts:426-448`; `dist/extensions/types.d.ts:239-279`; §1 |
| Mid-run move, prompt visibility | `before_agent_start` runs before each run, so a Project change made between runs is reflected on the next run; an in-flight request keeps the previous prompt; `context`/`context_with_system` could rewrite per LLM call but are non-persisted | `docs/extensions.md:318-336`, `:827`, `:829-845`; #57 §4 |
| Subagent visibility | parent inline factories and parent `appendSystemPrompt` are not inherited by `pi-subagents` children; only disk extension paths can be selected into children | `node_modules/pi-subagents/src/runs/shared/child-session.js:455-475`; `node_modules/pi-subagents/src/runs/shared/child-launch.js:206`; `node_modules/pi-subagents/docs/agents.md:479-480`, `:580` |
| Transcript growth | a section patch per change is persisted in the transcript; a prompt-visible live table would grow the transcript and thrash the cache | #57 §4.1; `docs/extensions.md:657-659` |

## 6. Answer in one paragraph

For (a), both `resourceLoaderOptions.appendSystemPrompt` (already used for
`ARTIFACT_HARNESS_NOTE`, `src/main/pi-runtime.ts:100`) and an inline extension's
`before_agent_start` → `systemPromptOptions.sections` can inject per-Session Project context, at
creation and at resume, and both survive reload and compaction; only the `before_agent_start`
section is live per run. Cache stability requires diff-patch sections and forbids returning
`systemPrompt`/`forceSystemPrompt`; a static `appendSystemPrompt` is the most stable form and a
live table must not go into the prompt. Subagent children inherit neither, so Project context would
be parent-only unless a disk extension path is registered for children. For (b),
`pi.registerTool` with a typebox schema, registered from the existing inline factory, yields a
Session-scoped, read-only tool (`annotations.readOnlyHint`) whose `execute` runs in the worker;
it cannot see main-process state directly today — that needs a new `MainToWorkerMessage` push, a
`requestId` request/response pair like `rename`, or a read of `state.json`. Tool output should be
truncated to well under the 50 KB / 2000-line convention. Moving a Session between Projects mid-run
cannot be applied in place (Session `cwd` is fixed at runtime creation and Pocockpit has no move
path today); a live-updated Project value would take effect on the next run at the earliest, and
the safest design is static prompt context plus a live read-only tool.

## 7. Unverified / open

- Whether a `before_agent_start` section patch on a model that only accepts mid-conversation system
  messages is fully prefix-cached was not probed on a real provider; the docs state the behaviour
  (`docs/extensions.md:657`).
- Whether Pocockpit would accept per-worker catalog duplication (the push option) versus a
  request/response round-trip per tool call is a product/architecture choice, not a pi fact.
- Whether `pi-subagents` children should see Project context at all is undecided; the fact here is
  that they do not by default, and that only a disk extension path can reach them.
- No probe was run against a live model/worker for this note; all claims are from installed source
  and docs, cross-checked against Pocockpit's own code. A minimal probe (register a tool in the
  artifact-style factory, call it from a Session) would confirm runtime behaviour cheaply.

## Appendix — searches run

`gh issue view 94`; `git worktree add -b research/projects-pi-surfaces`; read of
`research/pi-sandbox-context.md` (branch worktree), `docs/adr/0002-artifacts.md`,
`src/main/{pi-runtime,artifact-extension,session-worker,session-worker-host,session-manager,app-state,session-store}.ts`,
`src/shared/{session-worker-protocol,project}.ts`;
`grep -n` over `node_modules/@earendil-works/pi-coding-agent/{docs,dist}/**` for `registerTool`,
`before_agent_start`, `appendSystemPrompt`, `session_start`, `exposure`, `truncat`, `cache`,
`compaction`; `grep -rn` over `node_modules/pi-subagents/{src,docs}` and
`node_modules/pi-subagents/README.md` for `extensionFactories`, `appendSystemPrompt`,
`ambientExtensions`, `hooks`; `grep -rn` over `src/` for `subagent`, `move`, `project`.
