# Artifacts and Sandbox Attachments share one app-state store

**Artifacts** and **Sandbox Attachments** both belong to a **Session**, but were heading toward two persistence systems: Artifacts as pi transcript `custom` entries (the original approach in [ADR-0002](0002-artifacts.md)) and Sandbox Attachments in Pocockpit's app state. Two stores would mean two rehydration paths, two failure modes, and an extra source-adapter seam. Instead, both are persisted through one main-process `AttachmentStore` in `userData/state.json`, keyed by Session id, with its own parser and atomic serialized writes. Features such as Artifacts and Sandboxes read and write through this store rather than owning persistence, and future Session-scoped records should use the same interface. Existing `pocockpit.artifact` transcript entries are ignored rather than migrated, and new Artifacts are not written to the transcript.

**Considered Options**

- Keep Artifacts persisted as pi transcript `custom` entries (the original approach) and Sandbox Attachments in `userData/state.json`, hiding both behind a shared read interface: rejected because it preserves two persistence and rehydration paths and adds an adapter seam without simplifying either store.
- Dual-write Artifacts to the transcript and app state: rejected as redundant state with drift risk.
- Hard-cut Artifacts from transcript persistence: chosen. No migration script, dual-read compatibility, or new transcript custom entries.

**Consequences**

- `userData/state.json` becomes the source of truth for both Artifacts and Sandbox Attachments; losing or corrupting it loses both. Writes must be atomic and serialized, and every app-state merge must preserve the store's section.
- Artifacts no longer replay from a Session transcript; they load from the store for the Session id. Existing `pocockpit.artifact` entries are ignored, not imported. The `present_artifact` tool, harness note, and external-only opening from [ADR-0002](0002-artifacts.md) still stand.
- The store holds Sandbox Attachments only (Session or Draft ↔ Sandbox Name), not Sandbox process state; live or unavailable status derives from the Harness inventory. The open Draft's pending Sandbox Attachment lives in memory and is promoted on send.
- The store interface enforces per-kind cardinality: many Artifacts per Session, at most one Sandbox Attachment per Session or Draft, and each Sandbox Attachment belongs to one target.
