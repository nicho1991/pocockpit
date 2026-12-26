# Pocockpit

A desktop cockpit for running pi coding sessions across local project directories.

## Language

**Project**:
A filesystem directory that **Sessions** are bound to. Grouped in the **Sidebar** while it has at least one non-archived **Session**.
_Avoid_: workspace, repo, folder

**Session**:
One pi conversation bound to a **Project**. Comes into existence when its first message is sent, not when the user begins composing it.
_Avoid_: chat, thread, agent

**Artifact**:
A link, image, or file that the agent of a **Session** explicitly published into that **Session** for the human to open. Belongs to one **Session** only.
_Avoid_: attachment, output, deliverable, asset

**Draft Session**:
An unsent new-session composer bound to a chosen **Project** and prompt. Lives only in the main pane and becomes a **Session** when sent.
_Avoid_: new session placeholder, empty session

**Focused Session**:
The **Session** currently shown in the terminal pane. Focus is independent of whether the session is running.
_Avoid_: active session, selected chat

**Running Session**:
A **Session** whose pi runtime is alive, whether focused or in the background, and whether idle or generating a reply. Stays running until the app quits, it is archived, or it errors.
_Avoid_: busy session, background job, worker

**Queued Message**:
A message submitted to a **Running Session** while it is generating a reply; it is held and sent after the current turn finishes, in submission order, until removed or sent.
_Avoid_: follow-up, pending input

**Steering Message**:
A message submitted to a **Running Session** while it is generating a reply; it redirects the current turn immediately instead of waiting.
_Avoid_: interrupt, steer prompt

**Archived Session**:
A **Session** hidden from the **Sidebar** by archiving. Its transcript stays on disk and it can be unarchived.
_Avoid_: deleted session, closed session

**Sidebar**:
The left rail that groups **Sessions** under their **Projects** and is the primary place to start, focus, or archive them.
_Avoid_: explorer, panel, nav

**Harness**:
The KDE Sandbox host toolset that starts, stops, and inspects **Sandboxes**.
_Avoid_: kde-sandbox, session runner

**Sandbox**:
One isolated KDE desktop managed by the **Harness** that a **Session** can drive for live testing.
_Avoid_: session, environment, machine, container

**Sandbox Attachment**:
The relationship between one **Sandbox** and one **Session** or open **Draft Session**. At most one per Session or Draft, and independent of the Sandbox's live state.
_Avoid_: sandbox link, sandbox binding

**Unlinked Sandbox**:
A **Sandbox** with no **Sandbox Attachment** — started outside Pocockpit, left behind by a discarded **Draft Session**, or detached when its **Session** was archived.
_Avoid_: dangling sandbox
