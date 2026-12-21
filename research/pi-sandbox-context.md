# Injecting per-Session Sandbox context into the pi 1.10.0 runtime

Research ticket: [#57](https://github.com/nicho1991/pocockpit/issues/57). Related:
#55 (Sandbox observability/attachment), #56 (Harness contract), #61 (agent contract grilling).

Date: this machine, `pi 1.10.0` installed in the repo at
`node_modules/@earendil-works/pi-coding-agent` (`electron 45.8.2`, `pi-subagents 0.90.0`).
The workspace Harness is `/home/nicholas/workspace/tools/kde-sandbox/kde-harness`.

Sources are the installed package's `dist/*.js`, `dist/**/*.d.ts`, `docs/*.md`, the Pocockpit
source in this checkout (`/home/nicholas/workspace/pocockpit`, working tree at
`fix/draft-slash-commands` + uncommitted Draft-command work — **pocockpit line numbers below
are from that working tree and may shift**), `pi-subagents` `src/`, `electron.d.ts`, the
Harness CLI source, plus two headless probes run in `/tmp/pi-probe` (Appendix). Items I did not
verify are marked **unverified**.

This note records facts and options with trade-offs. **It does not choose the product answer**;
that belongs to #61.

## 1. Runtime shape that constrains every option

Facts, all verified in this repo:

| Fact | Source |
|---|---|
| One Electron **utility process per Session**, named `pocockpit-session-<sessionId>`; no `env` option passed, so Electron's default applies | `src/main/session-worker-host.ts:29-31`; `electron.d.ts:23033-23035` (`ForkOptions.env`, "Default is `process.env`") |
| Each Session Worker hosts exactly **one** `AgentSessionRuntime` and **one** `InteractiveMode` **in-process** (the SDK is `await import`ed in the worker, not a subprocess) | `src/main/pi-runtime.ts:64-66`, `:101-131` |
| The runtime is created through a `createRuntime` factory that Pocockpit supplies, so Pocockpit controls `SettingsManager`, `resourceLoaderOptions`, and `extensionFactories` | `src/main/pi-runtime.ts:68-99` |
| `createAgentSessionRuntime` calls that factory **once at startup and again on every session replacement** (`newSession`/`switchSession`/`fork`/…), each time recreating cwd-bound services | `dist/core/agent-session-runtime.js:346-350`, calls at `:156,:180,:226,:245,:262,:315`; `dist/core/agent-session-services.d.ts:1-33` |
| The worker's only host→worker control channel is the `MainToWorkerMessage` union: `start` (`cwd`, `resumeFile?`, `sessionId?`, `cols`, `rows`), `input`, `submit`, `resize`, `remove-queued`, `stop`. There is no "update context" message and no restart message | `src/shared/session-worker-protocol.ts:11-31`, `:61-110`; handled in `src/main/session-worker.ts:201-231` |
| Workers are spawned only in two situations: a new Session (`spawnRuntime`) or resuming a catalogued Session on focus (`spawnResumeRuntime`); the only teardown paths are `stop` and crash | `src/main/session-manager.ts:313-372`, `:374-385`, `:495-496`, `:208-213` |
| The Session's `cwd` given to pi is the **host project directory**; there is no sandbox filesystem access in v1 | `src/main/session-manager.ts:360-367`; `src/main/pi-runtime.ts:101-114` |

Consequences that matter for the ticket:

1. Because the pi SDK runs **in the worker process**, an inline extension factory registered by
   Pocockpit is a plain closure in that same process. Pocockpit and the agent's extension code
   share memory. There is no IPC boundary to cross to pass "the Sandbox just got attached".
2. Because the worker process is per-Session, **process environment is a per-Session channel**
   already. Nothing set there can reach another Session's agent (only the Electron main process
   env is shared at fork time).
3. A mid-Session attach does **not** require a worker restart *if* the mechanism reads live state
   (env read per command, or an extension hook fired per run/request). Restart would be required
   only for state that pi reads once at `createRuntime` time (see §3).

## 2. Mechanism A — process environment inherited by the shell tools

### 2.1 What the shell tool actually inherits (verified in source **and** probe)

`bash.js` builds the child environment per command:

```js
// node_modules/@earendil-works/pi-coding-agent/dist/core/tools/bash.js:162-183
function resolveSpawnContext(command, cwd, spawnHook, exposeSessionEnvironment, ctx) {
    const env = { ...getShellEnv() };
    delete env.PI_SESSION_ID; delete env.PI_SESSION_FILE;
    delete env.PI_PROVIDER;  delete env.PI_MODEL; delete env.PI_REASONING_LEVEL;
    if (exposeSessionEnvironment && ctx) { … PI_SESSION_ID = ctx.sessionManager.getSessionId(); … }
    const baseContext = { command, cwd, env };
    return spawnHook ? spawnHook(baseContext) : baseContext;
}
```

and `getShellEnv()` is `{...process.env}` plus a PATH edit:

```js
// dist/utils/shell.js:201-212
const binDir = getBinDir();                       // = join(getAgentDir(), "bin")  (dist/config.js:552-554)
… return { ...process.env, [pathKey]: updatedPath };   // binDir prepended
```

So, per shell command:

- **Env** = the worker process's *entire* `process.env` at the moment the command starts, with
  the five `PI_SESSION_*`/`PI_PROVIDER`/`PI_MODEL`/`PI_REASONING_LEVEL` names first deleted and
  then re-set from live session state. Any other variable Pocockpit puts in `process.env` is
  inherited unchanged.
- **PATH** = existing PATH with `<agentDir>/bin` (`~/.pi/agent/bin` here) prepended
  (probe: `PATH` began `/home/nicholas/.pi/agent/bin`).
- **cwd** = `ctx?.cwd || cwd` (`bash.js:201`) — the tool-context cwd, i.e. the Session's host
  project directory passed at `pi-runtime.ts:102`, **not** `/work`. The Repo Mount only exists
  inside the Sandbox, reachable via `kde-harness run`.
- **Timing**: the env snapshot is taken inside `execute()`, so it is **re-read on every
  command**. Probe: a variable set in `process.env` *after* `createBashTool()` was visible to the
  very next `tool.execute()` call.

Docs agree: `docs/environment-variables.md:22-49` (the `PI_*` session env table, "resolved when
each command starts", and "not injected into user-entered `!` or `!!` commands").

`!` / `!!` user bash still inherits `process.env` through `createLocalShellOperations`
(`bash.js:62-81`, `env ?? getShellEnv()`), it just does not get the `PI_SESSION_*` set. So a
Pocockpit variable reaches `!` commands too.

### 2.2 How Pocockpit would set it

Two variants, both supported today:

- **At fork time**: pass `env: { ...process.env, KDE_SANDBOX_NAME: name, … }` to
  `utilityProcess.fork` (`session-worker-host.ts:29-31`, `electron.d.ts:23033-23035`). Fixed for
  the worker's lifetime → needs a restart for later attach/detach.
- **Live, in-process**: the worker already mutates `process.env` at startup
  (`pi-runtime.ts:52-62`, `preparePiEnvironment`: `PI_SKIP_VERSION_CHECK`, `COLORTERM`,
  `PI_HYPERLINKS`, `PI_IMAGE_PROTOCOL`, `PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT`). Adding a
  protocol message (e.g. `{ type: 'sandbox', name, repoMount, harnessPath } | null`) that sets
  and deletes namespaced variables would take effect on the **next shell command**, no restart,
  no prompt rebuild. This is the smallest-surface live mechanism available.

### 2.3 What the agent can do with it — Harness side (primary source)

The Harness CLI already treats `KDE_SANDBOX_NAME` as its default Sandbox Name:

```
# tools/kde-sandbox/kde-harness (module docstring, lines 69-70)
Sandbox-targeted commands other than start accept --name <slug> or KDE_SANDBOX_NAME.
```
```python
# kde-harness:91-99
def require_name(cli_name: str | None) -> str:
    name = cli_name if cli_name is not None else os.environ.get("KDE_SANDBOX_NAME")
    if not name:
        raise HarnessError("no Sandbox Name supplied: pass --name <slug> or set KDE_SANDBOX_NAME")
    return validate_slug(name)
```

- Slug regex enforced by the Harness: `[a-z0-9][a-z0-9-]*` (`kde-harness:52`, `:79-85`).
- `run` picks `/work` as the exec workdir when the Repo Mount is present
  (`kde-harness:701-702`); `--repo` is mounted at `/work`, `--out` at `/out`
  (`kde-harness:434-435`, usage at `:508-509`).
- `kde-harness` is **not** on PATH on this machine (`command -v kde-harness` → not found). So the
  agent needs either the absolute Harness path in its context, or a PATH entry (options: an env
  var like `KDE_HARNESS`, a `~/.pi/agent/bin` symlink — pi prepends that dir to PATH — or the
  prompt text).

Env-based context is therefore *usable*, not merely declarative: `KDE_SANDBOX_NAME` is a
first-party Harness convention, and `kde-harness status/screenshot/run/...` work without
`--name` once it is set.

### 2.4 Pitfalls / limits of Mechanism A

- **Not visible in the system prompt.** Env vars are silent unless the model knows they exist.
  The Harness-side fallback (a missing name produces a "pass `--name` or set
  `KDE_SANDBOX_NAME`" error) is an accidental but real discoverability path.
- **Leaks into every child process** of the worker: bash tool, `!` commands, MCP servers spawned
  by `pi-mcp` (config-level `env`), codemode worker threads (Node worker threads inherit
  `process.env`; spawn site `dist/extensions/codemode/execute.js:558` — inheritance is Node
  semantics, **not** verified by probe), and in-process `pi-subagents` child Sessions.
- **Name collisions with pi's own configuration**: pi reads many `PI_*` names from the
  environment (`docs/environment-variables.md:74-101`: `PI_OFFLINE`, `PI_CODING_AGENT_DIR`,
  `PI_SELF_UPDATE_COMMAND`, `PI_CODEMODE_MAX_WORKERS`, …), and `resolveConfigValue` interpolates
  `$VAR`/`${VAR}` from `process.env` (`dist/core/resolve-config-value.js:72-74`, `:123-129`).
  Rule to keep: **never** pick names in pi's `PI_*` namespace, never delete or overwrite existing
  entries wholesale; only add/remove the exact namespaced names Pocockpit owns.
- **Auth surface (checked because the ticket asks)**: pi resolves stored credentials on read —
  `AuthStorage.read()` (also `ReadOnlyAuthStorage.read`) returns `{ ...credential, key: resolveConfigValue(credential.key, credential.env) }`
  (`dist/core/auth-storage.js:223-226` for `ReadOnlyAuthStorage`, `:377-387` for `AuthStorage`), and `resolveEnvConfigValue` falls back to
  `process.env[name]` (`resolve-config-value.js:72-74`). So an API key stored as a `$VAR`
  reference is resolved from `process.env` **at resolution time**, not cached at startup, and
  provider availability is refreshed with a fresh credential read
  (`dist/core/model-runtime.js:238-245`). `ModelRuntime` is constructed once per service set and
  only ever reads `PI_OFFLINE` from env (`model-runtime.js:101`). Whether a resolved key is
  memoised further inside `pi-ai` for an in-flight request was **not verified** — treat it as
  "do not touch unrelated env names", not as "verify key caching".
- **Pre-existing exposure to note**: today `getShellEnv()` already hands the agent's shell the
  whole worker env, i.e. any provider key present as a real env var is already visible to
  `env` in a shell command. That is a pi behaviour, not something this ticket introduces; it is
  the reason to keep sandbox env *additive*.
- **Subagent interaction**: `pi-subagents` builds in-process child Sessions, temporarily applies
  its own `processEnv` to `process.env` while the child is created, then restores it
  (`node_modules/pi-subagents/src/runs/shared/child-session.js:136-162`, `:591-599`;
  `child-launch.js:49-65`, `:234-235`; documented in `child-session.d.ts:78-91`). It only writes
  its own namespaced variables, so Pocockpit's variables pass through to subagents unchanged —
  which is consistent (same Session's Sandbox) but means "one Sandbox per Session" is inherited
  by subagents of that Session rather than re-decided.
- **No path to the system prompt = no enforcement text**: "you must not do live testing without
  a Sandbox" cannot be expressed by env alone.

## 3. Mechanism B — resource-loader system prompt at runtime creation

`DefaultResourceLoaderOptions` (passed by Pocockpit at `pi-runtime.ts:82-90`) offers
(`dist/core/resource-loader.d.ts:72-130`):

| Option | Effect | Read when |
|---|---|---|
| `appendSystemPrompt?: string[]` | appended into the `addendum` prompt section (`dist/core/system-prompt.js:101-102`) | `resourceLoader.reload()` (`dist/core/resource-loader.js:503-514`) |
| `appendSystemPromptOverride?: (base) => string[]` | function form; **re-invoked on every reload** | `resource-loader.js:511-514` |
| `systemPromptOverride?: (base) => string \| undefined` | replaces the `preamble` | `resource-loader.js:498-502` |
| `agentsFilesOverride` | inject synthetic "AGENTS.md-like" context files without writing to the repo; rendered as `<project_instructions path="…">` in the `project_context` section (`system-prompt.js:26-31`, `:103-104`) | `resource-loader.js:492-497` |
| `additionalSkillPaths` | extra skill directories (files on disk) | `resource-loader.js:437-450` |
| `additionalPromptTemplatePaths` | extra `/template` files on disk | `resource-loader.js:451-465` |

Probe (Appendix P2) confirmed all four prompt-visible injections in one loader instance:
`appendSystemPrompt` landed as an `addendum`, the `agentsFilesOverride` file rendered as
`project_instructions`, the extra skill appeared in the skills section, and changing the closure
behind `appendSystemPromptOverride` then calling `loader.reload()` changed the appended text.

**Timing caveat.** `session.systemPrompt` is rebuilt only in `_rebuildSystemPrompt`
(`dist/core/agent-session.js:1389-1413`, called at `:1229` when the active tool set changes, at
`:2855` from `extendResourcesFromExtensions`, and during session construction). `session.reload()`
(`agent-session.js:3159-3200`, requires idle: it throws if streaming or compacting) re-runs
`_resourceLoader.reload()`, rebuilds the runtime and emits `session_start` with reason `reload`.
So a resource-loader-only approach is **creation-time** for practical purposes; changing it
mid-Session means calling `session.reload()` (documented for extensions as `await ctx.reload()`,
`docs/extensions.md:1514-1545`) or recreating the runtime — both heavier than Mechanism C.

**Skill paths are ruled out by the ticket**: `additionalSkillPaths` reads files from disk
(`resource-loader.js:437-450`); per-Session content would mean writing files somewhere.

## 4. Mechanism C — inline extension factory + `before_agent_start` (live, prompt-visible)

Pocockpit already registers inline extension factories (`pi-runtime.ts:83-87`:
`createCodemodeExtension()`, `createToolSearchExtension()`, `createMcpExtension()`), and inline
factories are invoked **in-process** during `loadExtensionFactories`
(`dist/core/resource-loader.js:897-915` — `await loadExtensionFromFactory(factory, this.cwd, this.eventBus, runtime, extensionPath)`, path `<inline:N>` or `<inline:name>`). An inline
factory is either a bare `ExtensionFactory` or `{ name, factory, hidden?, replaceable? }`
(`dist/core/extensions/types.d.ts:1551-1570`).

`before_agent_start` fires on every run, after input handling/expansion, and can mutate the
structured prompt:

```typescript
// docs/extensions.md:615-660 (abridged)
pi.on("before_agent_start", async (event, ctx) => {
  // event.systemPromptOptions.sections — mutable XML-wrapped sections keyed by tag name
  // event.systemPromptOptions.appendSystemPrompt / .contextFiles / .skills / .selectedTools /
  // .promptGuidelines / .cwd / .forceSystemPrompt
  return { message: { customType: "…", content: "…" }, systemPrompt: "…" };
});
```

Verified mechanics:

- `emitBeforeAgentStart` passes a **fresh normalised copy** of the prompt options to handlers
  (`dist/core/extensions/runner.js:1136-1176`; `normalizeBuildSystemPromptOptions` clones every
  collection — `system-prompt.js:9-25`), so a handler must set its section **on every run**; it
  cannot rely on last run's mutation surviving.
- Sections are rendered as `<name>…</name>` and their names must match
  `/^[a-z][a-z0-9_-]*$/` and not be `preamble` (`system-prompt.js:7`, `:76-80`, `:118-126`).
  Probe: `sections: { sandbox: '…' }` → `<sandbox>\n…\n</sandbox>`; `'bad name'` throws
  `Invalid system prompt section name: bad name`.
- The change is applied as a **diff patch**, not a full prompt replacement:
  `_preparePromptAndToolLoadout` → `diffSystemPromptSections(current, desired)`
  (`agent-session.js:1416-1432`, `system-prompt.js:147-158`), unshifted as a leading system
  message with `sections` for that run (`agent-session.js:1632-1634`). Docs spell out the
  caching consequence: sections diff → "Pi … appends one system message patching only the changed
  sections … keep their cached prefix. Other models get the replayed prompt as their system
  prompt, which is a cache miss once per change" (`docs/extensions.md:648-660`).
- `forceSystemPrompt` / returning `systemPrompt` replaces the whole prompt for the run → cache
  miss per change and the transcript keeps recording structured sections instead
  (`agent-session.js:1384-1392` comment; `docs/extensions.md:648-660`).
- Other live extension hooks worth knowing: `context` (per LLM call, non-destructive message
  edits, `docs/extensions.md:815-827`) and `context_with_system` (per LLM call, owns the whole
  transcript including the system message; output sent as-is, `docs/extensions.md:829-845`).
  These are **not persisted** in the transcript, unlike `before_agent_start` section patches.
- Mid-Session notification without a prompt rebuild: `pi.sendMessage({customType, content,
  display}, {triggerTurn?, deliverAs?})` injects a persistent custom message into the Session
  and can optionally start a turn (`docs/extensions.md:1627-1650`).
- Host→extension signalling: closures work directly (same process). pi also exports
  `createEventBus()` (`dist/index.d.ts:7`, `dist/core/event-bus.d.ts:1-9`) and passes it to
  extensions as `pi.events` (`docs/extensions.md:1996-2004`); the host can create the bus and
  pass it via `resourceLoaderOptions.eventBus` (`resource-loader.d.ts:76`). A closure is simpler;
  the bus matters only if the state owner must be decoupled from the factory.
- Static, non-disk context-file trick in the same family: `agentsFilesOverride` (§3) is the only
  way to add "context file" style content without touching the repo.

### 4.1 Pitfalls / limits of Mechanism C

- **Prompt injection from untrusted names.** A Sandbox Name is validated by the Harness to
  `[a-z0-9][a-z0-9-]*` (`kde-harness:52`, `:79-85`), so it is injection-safe *if* Pocockpit
  validates the same way before interpolating. Any free-form field (Harness path, mount path)
  must be quoted/escaped and never allowed to break out of the section's XML-ish tags. Note the
  section name regex (`system-prompt.js:7`) constrains the *tag*, not the *content*.
- **Persistence vs freshness**: a section patch is written into the session transcript
  (`agent-session.js:1632-1634`), so attach/detach events accumulate system patch messages. A
  long session that toggles attachment will grow the transcript and can invalidate provider
  prompt caching once per change.
- **Caching**: `appendSystemPrompt` (static `addendum` section) has the same cache profile as any
  other section change; a per-run section whose text flips between attached/detached will
  produce a patch each flip.
- **Prompt size/salience**: the prompt already has `preamble`, `tools`, `rules`, `docs`,
  `addendum`, `project_context`, `skills`, `model`, `cwd` sections
  (`system-prompt.js:83-121`). An extra `<sandbox>` section sits after `cwd` (custom sections
  are appended last, `:118-121`).
- **Errors are contained**: a throwing `before_agent_start` handler is reported as an extension
  error and the run continues (`runner.js:1166-1175`), so a buggy context provider degrades to
  "no sandbox context" rather than a broken run.
- **One-per-runtime**: factories run at (re)creation; a factory reading live state is fine,
  but any state captured by value at factory time is as stale as Mechanism B.

## 5. When each mechanism is read (creation / resume / mid-Session attach)

| Mechanism | New Session | Resume (existing JSONL) | Mid-Session attach / detach | Worker restart needed? |
|---|---|---|---|---|
| A1 `utilityProcess.fork({env})` | ✅ at spawn | ✅ at spawn | ❌ frozen for the worker lifetime | **yes** |
| A2 live `process.env` mutation in the worker (new worker protocol message) | ✅ | ✅ | ✅ next shell command | **no** |
| B resource loader (`appendSystemPrompt`, `appendSystemPromptOverride`, `agentsFilesOverride`) | ✅ at `createRuntime` | ✅ at `createRuntime` | ⚠️ only via `session.reload()`/`ctx.reload()` or runtime replacement | no, but needs an explicit reload that must be run while idle (`agent-session.js:3159-3165`) |
| C inline extension factory + `before_agent_start` sections | ✅ | ✅ | ✅ next run (per-run hook, diff patch) | **no** |
| C2 `context` / `context_with_system` hook | ✅ | ✅ | ✅ next LLM call, not persisted | **no** |
| D `additionalSkillPaths` / prompt templates | ✅ (disk) | ✅ (disk) | ❌ unless rewritten + reloaded; ruled out by ticket | n/a |
| E `pi.sendMessage` from host at attach time | n/a | n/a | ✅ persists a custom message, can `triggerTurn` | **no** |

Note on resume: resuming a Session replays transcript entries, including earlier system section
patches. If the Sandbox was attached before the Session was archived, the transcript already
contains that `<sandbox>` patch; a resumed Session with the Sandbox since stopped/detached would
replay *stale* context unless the first run after resume re-sets the section (C handles this
naturally because the handler runs on every run; A/B/A2 need their own logic). This is the
strongest argument for a per-run hook over creation-time injection: freshness is automatic, and
`session_start` with `reason: "resume"` (`docs/extensions.md:473-483`) is available for
reconciliation side-effects.

## 6. Options with trade-offs (no recommendation made here)

| Option | What the agent sees | Freshness | Cost / risk |
|---|---|---|---|
| **A2 only** — namespaced env vars updated live via a new `MainToWorkerMessage` | Nothing in the prompt. Discovers nothing unless it happens to run the Harness (whose error message names `KDE_SANDBOX_NAME`) | Immediate, next command | Smallest diff (protocol + worker + manager). Cannot express "no live testing without a Sandbox" or "don't touch another Session's Sandbox"; leaks to every child process; name-namespace discipline needed |
| **A1** — env at fork | Same as A2 | Frozen per worker | Requires worker restart for attach/detach; restart loses TUI/in-flight state and needs a resume-file path |
| **B** — `appendSystemPrompt`/`agentsFilesOverride` at `createRuntime` | Prompt text (visible, deterministic) | Only on runtime replacement/reload | Static per runtime; relabelling needs `session.reload()`; cleanly typed, no extension needed; `appendSystemPromptOverride` gives a live closure only if something calls reload |
| **C** — inline extension + `before_agent_start` `<sandbox>` section | Prompt text, present every run, auto-correct on resume/attach/detach | Per run, automatic | One new inline factory next to the SDK's built-ins; section patches accumulate in transcript and shift prompt-cache boundaries on each flip; needs name validation for injection safety |
| **A2 + C** (env for tools, section for instructions) | Both: strict instructions *and* Harness-ready env | Both live | Two mechanisms to keep consistent — needs a single source of truth in the worker (e.g. one `SandboxAttachment | null` value feeding both) |
| **A2 + C + E** | Above plus a persisted "Sandbox attached" custom message so the transcript records the transition | Live + auditable | More transcript noise; `sendMessage` delivery-mode rules when streaming |
| **D** (skill/additional skill path) | Skill listing in prompt | Disk-bound | Ruled out by the ticket's "no repo agent files or skills" constraint |

Cross-cutting facts that any option inherits:

- The Session `cwd` stays the host project directory; nothing here changes tool cwd or grants
  sandbox filesystem access (v1 has no see-into-Sandbox).
- Any context string is *advisory*; pi has no mechanism that can stop the agent from running
  `kde-harness` on a name it invents (the Harness itself refuses unmanaged containers,
  `kde-harness:691-700`, but it does not know about Session↔Sandbox ownership).
- `PI_SESSION_ID`/`PI_SESSION_FILE` are already exposed to the agent's shell
  (`bash.js:169-180`), so a Session-linked Sandbox could also be resolved from a Pocockpit
  lookup keyed by Session id, rather than injected at all — a design option outside the pi
  mechanisms in scope here.

## 7. Open questions / unverified

- Whether a resolved API key is memoised across requests inside `pi-ai` for an in-flight stream
  (affects whether live env mutation could ever disturb mid-run auth). Not traced here.
- Whether pi's `InteractiveMode` re-invokes `_rebuildSystemPrompt` on its own (e.g. after a mode
  change) — only the three call sites in `agent-session.js` were found.
- Whether codemode worker threads should see Sandbox env at all (they inherit it by Node
  semantics; not probed).
- Whether mid-Session worker restart is acceptable at all is a product question for #59/#61;
  this note only records that A2/C avoid needing one.
- `apps`/UI surface for the attach action is out of scope here (see #58, #59).

## Appendix — probes and commands run

Probe 1 (`/tmp/pi-probe/probe1.mjs`) — loaded `dist/utils/shell.js`, `dist/core/tools/bash.js`,
`dist/core/system-prompt.js` directly with `node` (no model calls, no GUI):

```
PROBE1 shellEnv has sandbox name: probe-box | mount: /work
PROBE1 PATH head after injection: /home/nicholas/.pi/agent/bin:/home/nicholas/.local/share/mise/shims
PROBE1 createBashTool exported: function
PROBE1 bash tool output: "attached-later|/home/nicholas/workspace/pocockpit"
PROBE1 session env output: "sid2|prov|attached-later"
PROBE1 section rendered: "<sandbox>\nSandbox name: probe-box\n</sandbox>"
PROBE1 diff patch: {"sandbox":"<sandbox>\nSandbox name: other\n</sandbox>"}
PROBE1 diff none: undefined
PROBE1 invalid section name rejected: Invalid system prompt section name: bad name
```

Probe 2 (`/tmp/pi-probe/probe2.mjs`) — `DefaultResourceLoader` with a temp agentDir/cwd,
`noExtensions/noThemes/noPromptTemplates`, then `reload()` twice:

```
P2 appendSystemPrompt: ["Pocockpit sandbox: attached as probe-box at /work","Live sandbox: Sandbox: none"]
P2 agentsFiles: ["/virtual/SANDBOX.md"]
P2 skill names: ["sandbox-usage", …]                # temp skill dir added via additionalSkillPaths
P2 append after live change + reload: ["Pocockpit sandbox: attached as probe-box at /work","Live sandbox: Sandbox: attached-later"]
P2 prompt excerpt: … Pocockpit sandbox: attached as probe-box at /work || Live sandbox: Sandbox: attached-later || Harness CLI available in this sandbox. || <name>sandbox-usage</name> …
```

Other commands: `gh issue view 57`, `gh issue view 55`, `gh issue view 61`, `gh issue list --limit 30`,
`git fetch origin`, `git worktree add -b research/pi-sandbox-context … origin/master`,
`grep -n` across `node_modules/@earendil-works/pi-coding-agent/{dist,docs}`,
`node_modules/pi-subagents/src`, `src/main/*`, `tools/kde-sandbox/kde-harness`,
`command -v kde-harness`.
