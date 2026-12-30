# Archiving a Project masks its Sessions instead of rewriting them

Archiving was only available per **Session**, so finished **Projects** accumulated in the project rail with no way to clear them. We archive a **Project** with its own persisted archived flag and treat every **Session** belonging to an **Archived Project** as an **Archived Session**: **Running Sessions** are stopped, their **Sandboxes** are detached, unread/error state is cleared, and transcripts stay on disk.

**Decision**

- A **Project** carries its own `archived` flag; archiving does not write the archived flag onto its **Sessions**.
- While the **Project** is archived, its **Sessions** are hidden and unfocusable. Archived **Projects** leave the active project rail, which instead shows one always-present, icon-only Archived Projects button (no count) that opens the **Archived Projects Page** — a main-pane overview of all archived **Projects**. Clicking one opens its **Archived Project Page**: a main-pane page below the fixed tab bar with a back link to the overview, the **Project** name, an `Archived` label, `Unarchive Project`, and a read-only **Session** list; transcripts remain unreachable until unarchived. Archiving the currently viewed **Project** lands on its **Archived Project Page**; archiving any other leaves the current view untouched.
- Unarchiving the **Project** clears only the **Project** flag, returning it to its rail position and restoring the exact pre-archive mix of active and directly archived **Sessions**.
- **Archived Projects** are excluded as targets for **Draft Sessions** and Session moves; an open **Draft** targeting a just-archived **Project** keeps its prompt and **Working Directory** and falls back to **Ungrouped**.
- `Archive Project` (reversible cleanup) and `Delete Project` (sessions become **Ungrouped**) stay distinct, and deleting an **Archived Project** leaves each **Session**'s own archived flag untouched.

**Considered Options**

- Cascade the archive by setting each **Session**'s archived flag: rejected because it destroys the pre-archive active/archived distinction, so unarchiving could not restore the previous mix without a second snapshot field.
- Treat an **Archived Project** as a delete or as a hidden sidebar group: rejected because the rail is what needs freeing, and archived **Sessions** stay readable only after restoring the **Project**.
- Inline archived **Projects** in an expandable rail section: rejected in the UI prototype because a single icon button into an overview page keeps the rail minimal; the overview page is the only entry point.

**Consequences**

- App state schema carries the **Project** archived flag; rail projection, Draft target selection, and `Move to project` options filter archived **Projects** out of active lists.
- Archiving a **Project** reuses the **Session** archive teardown (stop runtime, detach **Sandbox**, clear unread/error), and the confirmation appears only when one of its **Sessions** is still generating.
- UI shape settled in prototype `prototype/project-archive-ui` (variant A with the archived overview page); UI copy and exact layout follow that prototype.
