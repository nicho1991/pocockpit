# Dormant Session rename writes pi `session_info` from main

Renaming a Session must update pi's canonical session name, which pi stores as a `session_info` transcript entry. [ADR 0001](0001-session-workers.md) gives each Running Session's pi runtime and TUI to a worker process because pi's process-global state and exit handling cannot be shared inside Electron main. A dormant Session has no live pi runtime or worker; starting one just to append a single transcript entry would spend a process on a rename and blur what a Running Session is. Reading pi transcripts from main already exists in `src/main/session-discovery.ts`, and pi's `SessionManager.open(path).appendSessionInfo(name)` is a file-level transcript API rather than an interactive runtime.

**Decision**

- A dormant Session rename appends pi's `session_info` entry from the main process through pi's `SessionManager` API, after checking the transcript file exists, without spawning a worker or pi runtime.
- A Running Session rename routes the request through that Session's worker, which owns the live pi runtime and calls its session naming API. Main never writes a transcript while a worker owns the Session, so there are no concurrent transcript writers.
- The Session manager updates the in-memory catalog and notifies listeners only after a confirmed successful write; a failed worker request or exit leaves the title unchanged.
- This keeps [ADR 0001](0001-session-workers.md)'s ownership boundary: the worker still owns the pi runtime, terminal, and process-global state for every Running Session. The main-process path is a transcript write for a dormant Session, performed by the Session manager, which already owns Session lifecycle and the catalog.
- No app-state schema changes: Pocockpit's persisted `RememberedSession` shape does not gain a title field; pi's `session_info` remains the single source of truth and existing discovery reads it back.

**Considered Options**

- Spawn a temporary worker for a dormant Session rename: rejected because renaming an idle Session would start a pi runtime and worker process.
- Write a Pocockpit-local title override in app state: rejected because pi would keep the old name and two competing titles would exist.
- Hand-write a `session_info` JSONL line from main: rejected because pi's transcript format and append behaviour belong to pi's own API.
