# Footprint cleanup is limited to deterministic, safe actions

Pocockpit and its **Sessions** leave substantial data on the computer (`~/.config/pocockpit`, `~/.pi/agent/sessions`, `~/.cache/kde-sandbox`, `/tmp` agent scratch, repo worktrees and branches) with no overview or in-app way to clean it up. The **Footprint Tab** in **Settings** reports all of it and offers in-app cleanup only for items that match deterministic safety rules; everything else stays report-only with a copyable command.

**Decision**

- Scope: App data, Sandboxes, Temp & agent scratch, and Repos discovered in **Project Directories** (linked worktrees plus local and remote branches).
- In-app cleanup is offered only for stale or orphan items: stale `/tmp/pocockpit-agent-*` (not referenced by a **Running Session**), orphan `kde-sandbox` outboxes/logs (no live **Sandbox** and no **Sandbox Attachment**), orphan `.worktrees` dirs (not listed by `git worktree list`), stale linked worktrees (branch merged into the default branch or branch gone), and merged local branches (fully merged, not checked out in any worktree, never the default branch or a **Project Branch**).
- Report-only with a copyable command: unmerged branches, pi session transcripts, the sandbox image and containers, `/tmp/pi-subagents` runs, and loose proof files.
- The tab scans on first open, keeps results while switching tabs, and re-scans only through an explicit Refresh action.

**Considered Options**

- Automatic background cleanup: rejected because worktrees, branches, and transcripts can hold unreviewed work; the human decides each removal.
- Age-based staleness for everything: rejected in favour of deterministic ownership and git-merge rules.

**Consequences**

- Removing a **Footprint** item needs the main process to run git and inspect app-owned paths; nothing is deleted without an explicit inline confirmation.
