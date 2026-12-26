# Session attachments share one app-state store

**Artifacts** and **Sandbox Attachments** both belong to a **Session**, but were heading toward two persistence systems: Artifacts as pi transcript `custom` entries (ADR-0002) and Sandbox links in Pocockpit's app state. Two stores would mean two rehydration paths, two failure modes, and an extra source-adapter seam. Instead, all Session-scoped attachments persist through one main-process `AttachmentStore` in `userData/state.json`, keyed by Session id, with its own parser and atomic serialized writes. Features such as Artifacts and Sandboxes read and write through this store rather than owning persistence; future Session-scoped resources use the same interface.

**Considered Options**

- Keep Artifacts in the pi Session transcript and Sandbox links in `userData/state.json`, hiding both behind a shared read interface: rejected because it preserves two persistence and rehydration paths and adds an adapter seam without simplifying either store.
- Dual-write Artifacts to the transcript and app state: rejected as redundant state with drift risk.
- Hard-cut Artifacts from transcript persistence: chosen. New Artifacts are not written as transcript custom entries, and existing `pocockpit.artifact` entries are ignored rather than migrated; no migration script or dual-read compatibility.

**Consequences**

- `userData/state.json` becomes the source of truth for both Artifacts and Sandbox Attachments; losing or corrupting it loses both. Writes must be atomic and serialized, and every app-state merge must preserve the attachments section.
- Artifacts no longer replay from a Session transcript; they load from the store for the Session id. This supersedes the transcript-persistence and replay part of ADR-0002; the `present_artifact` tool, harness note, and external-only opening still stand.
- The Sandbox store holds links only (Session or Draft ↔ Sandbox Name), not process state; live or unavailable status derives from the Harness inventory. The open Draft's pending attachment lives in memory and is promoted on send.
- The store interface enforces per-kind cardinality: many Artifacts per Session, at most one Sandbox Attachment per Session or Draft, and one target per attachment.
