# Artifacts are published by an agent tool and persisted with the Session

_Persistence and replay are superseded by [ADR-0004](0004-shared-attachment-store.md): Artifacts now live in the shared app-state store, and existing `pocockpit.artifact` transcript entries are ignored._

Pocockpit's terminal pane cannot show images and its hyperlinks are inert, so anything an agent generates for the human must reach the app structurally instead of as terminal text. A pocockpit-owned pi extension registers a `present_artifact` tool in every **Session**; publications travel extension → worker protocol → main → validated IPC → renderer and are persisted as pi session `custom` entries that replay when the Session opens. Every Session also receives a code-owned harness note through `resourceLoaderOptions.appendSystemPrompt` explaining the tool, and **Artifacts** open externally only.

**Considered Options**

- Infer artifacts from terminal output or message content: no explicit contract, noisy, and depends on parsing rendered text.
- Render artifacts inside the app (inline image preview, embedded browser): would need a custom protocol, CSP changes, and an in-app viewer; rejected for v1 because opening externally covers prototypes, images, and files.
- Detect missing artifact files and tell the agent on resume: deferred; v1 keeps references as recorded and lets a deleted file fail to open.
- Deliver the harness note through `AGENTS.md` or skills: user-owned or opt-in and not guaranteed in every Session; `appendSystemPrompt` applies to every run, survives resume and compaction, and keeps the prompt cache stable.

**Consequences**

- The tool schema is the single source of truth for how agents publish **Artifacts**; there is no separate markdown how-to.
- In-app preview and a broader kind set would be new decisions: the fixed `link | image | file` kinds and external-only opening are deliberate v1 boundaries.
- Session transcripts once contained app-owned `custom` entries; ADR-0004 stops writing and reading them, while the session reader still tolerates unknown custom types.
