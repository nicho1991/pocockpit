# Archiving a Project masks its Sessions instead of rewriting them

Archiving was only available per **Session**, so finished **Projects** accumulated in the project rail with no way to clear them. We archive a **Project** with its own persisted archived flag and treat every **Session** belonging to an **Archived Project** as an **Archived Session**: **Running Sessions** are stopped, their **Sandboxes** are detached, unread/error state is cleared, and transcripts stay on disk.

**Decision**

- A **Project** carries its own `archived` flag; archiving does not write the archived flag onto its **Sessions**.
- While the **Project** is archived, its **Sessions** are hidden and unfocusable, and the **Project** is listed in a rail `Archived (N)` section instead of the active list. Clicking it opens an **Archived Project Page** in the main pane, which lists its **Sessions** read-only and offers `Unarchive Project`; transcripts remain unreachable until unarchived.
- Unarchiving the **Project** clears only the **Project** flag, restoring the exact pre-archive mix of active and directly archived **Sessions**.
- **Archived Projects** are excluded as targets for **Draft Sessions** and Session moves; an open **Draft** targeting a just-archived **Project** keeps its prompt and **Working Directory** and falls back to **Ungrouped**.
- `Archive Project` (reversible cleanup) and `Delete Project` (sessions become **Ungrouped**) stay distinct, and deleting an **Archived Project** leaves each **Session**'s own archived flag untouched.

**Considered Options**

- Cascade the archive by setting each **Session**'s archived flag: rejected because it destroys the pre-archive active/archived distinction, so unarchiving could not restore the previous mix without a second snapshot field.
- Treat an **Archived Project** as a delete or as a hidden sidebar group: rejected because the rail is what needs freeing, and archived **Sessions** stay readable only after restoring the **Project**.

**Consequences**

- App state schema carries the **Project** archived flag; rail projection, Draft target selection, and `Move to project` options filter archived **Projects** out of active lists.
- Archiving a **Project** reuses the **Session** archive teardown (stop runtime, detach **Sandbox**, clear unread/error), and the confirmation appears only when one of its **Sessions** is still generating.
- UI copy and the `Archived Project Page` layout are settled in a prototype before implementation.
