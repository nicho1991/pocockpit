# Projects are Session groupings independent of Working Directories

Previously a **Project** was a filesystem directory that **Sessions** were bound to: Sidebar grouping used that directory, and `userData/state.json` stored the directory path as `project`. This tied session grouping to the pi runtime `cwd` and prevented Sessions with different directories from sharing a group or a group from existing before any Session.

**Decision**

- Redefine **Project** as an id-keyed, named grouping of **Sessions** with no filesystem path.
- Introduce **Working Directory** as the per-Session pi `cwd` and Artifact-relative-path root, fixed at Session creation.
- A Session has one Working Directory and at most one Project (otherwise **Ungrouped**).
- Persist Projects and per-Session membership in app state; pi owns transcript existence, title, Working Directory, and transcript files.

**Considered Options**

- Keep directory-as-Project: rejected because grouping stays coupled to `cwd` and cannot hold mixed-directory Sessions.
- Attach a default directory to each Project: rejected as a false coupling; Draft Working Directory stays independent.
- Allow a Session in multiple Projects: rejected for v1; membership is at most one Project.

**Consequences**

- App state gains Project entities and per-Session membership ids; legacy `project` paths migrate to Working Directory (from pi transcripts) and Ungrouped.
- Relative Artifact paths resolve against the Session's Working Directory; copy and errors must say Working Directory, not Project root.
- UI, prompts, and agent-facing state reference Projects by stable id.
