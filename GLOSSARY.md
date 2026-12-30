# Pocockpit

A desktop cockpit for running pi coding sessions in local Working Directories.

## Language

**Project**:
A named, user-created grouping of **Sessions**, identified by a stable id. Not tied to a filesystem directory; may contain **Sessions** with different **Working Directories** and may exist with zero **Sessions**. Within a **Project**, work happens on one feature branch per repo for the whole **Project** and opens one PR per repo, unless the user explicitly asks otherwise.
_Avoid_: workspace, repo, folder

**Project Note**:
Free-form text written by the human against one **Project** over its lifetime, independent of its **Sessions** and not part of any **Session**'s context unless an agent asks for it.
_Avoid_: scratchpad, memo, project description

**Working Directory**:
The filesystem directory a **Session**'s pi runtime runs in (`cwd`), chosen when its **Draft Session** is sent and fixed for the **Session**'s lifetime. Independent of **Projects**; relative **Artifact** paths resolve against it.
_Avoid_: project, project root, folder

**Ungrouped**:
The state of a **Session** or **Draft Session** with no **Project**; a virtual **Sidebar** section, not a **Project** entity.
_Avoid_: default project, no-project

**Session**:
One pi conversation belonging to at most one **Project** (otherwise **Ungrouped**) and having one **Working Directory**. Comes into existence when its first message is sent, not when the user begins composing it.
_Avoid_: chat, thread, agent

**Artifact**:
A link, image, or file that the agent of a **Session** explicitly published into that **Session** for the human to open. Belongs to one **Session** only.
_Avoid_: attachment, output, deliverable, asset

**Questionnaire**:
A set of two or more **Questions** an agent puts to the human in one round, shown as a form in the **Questions Tab** of the **Session**. It may carry one short optional context note from the agent, has one free-text answer field per **Question** (showing that **Question**'s optional recommendation), a **Remarks** field for the whole **Questionnaire**, and one Submit that submits every answer simultaneously. Submitted answers return to the **Session** as one message.
_Avoid_: interview form, survey, question batch

**Question**:
One question on a **Questionnaire**, with its own free-text answer field and optional recommendation. Single questions asked in chat are not a **Questionnaire**.
_Avoid_: query, prompt

**Stale Questionnaire**:
An unanswered **Questionnaire** closed without answers because the **Session** aborted or ended while it was pending (for example app quit, restart, worker stop, or archive). It stays in the **Questions Tab** history marked stale, and the agent is told it was superseded rather than receiving answers.
_Avoid_: expired questionnaire, cancelled form

**Dismissed Questionnaire**:
An unanswered **Questionnaire** the human explicitly closes via Dismiss without filling it in; the agent is told the human skipped it. It stays in the **Questions Tab** history.
_Avoid_: cancelled questionnaire

**Remarks**:
Optional free text the human attaches to a whole **Questionnaire**, alongside the per-**Question** answers.
_Avoid_: additional context, notes

**Questions Tab**:
The main-pane tab next to **Artifacts** where a **Session**'s **Questionnaires** are listed: unanswered ones render their form there, and answered ones stay as history to revisit.
_Avoid_: interview tab, questions panel

**Draft Session**:
An unsent new-session composer holding a prompt, a **Working Directory**, and an optional target **Project**; lives only in the main pane and becomes a **Session** when sent.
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
A **Session** hidden from the **Sidebar**'s active list by archiving; keeps its **Project** membership. Its transcript stays on disk and it can be unarchived.
_Avoid_: deleted session, closed session

**Sidebar**:
The left rail that groups **Sessions** under their **Projects** plus a virtual **Ungrouped** section and is the primary place to start, focus, or archive them.
_Avoid_: explorer, panel, nav

**Settings**:
The modal area opened from the project rail for app-wide preferences. Currently a placeholder shell with General, Appearance, and Skills sections; selection lives in memory only.
_Avoid_: settings panel

**Harness**:
The KDE Sandbox host toolset (`tools/kde-sandbox/kde-harness`) that starts, stops, and inspects **Sandboxes**.
_Avoid_: kde-sandbox, session runner

**Sandbox**:
One isolated KDE desktop managed by the **Harness** that a **Session** can drive for live testing: one ephemeral, rootless Podman container with its own **Nested Desktop**, **Input Helpers**, **Repo Mount**, and **Outbox**; the unit of start and stop.
_Avoid_: session, environment, machine, container

**Sandbox Name**:
The lowercase slug identifying one **Sandbox** among concurrent **Sandboxes**.
_Avoid_: id, instance, session name

**Nested Desktop**:
The virtual Plasma desktop inside a **Sandbox** at the configured resolution (headless sway, nested KWin, and Plasma shell with bottom panel/system tray); apps render, receive input, and are captured here.
_Avoid_: virtual display, VM

**Input Helper**:
An in-sandbox process holding a virtual input device open and executing pointer or keyboard commands issued by the **Harness**.
_Avoid_: injector, bot

**Repo Mount**:
The host directory under test bound read-write into a **Sandbox** at `/work`.
_Avoid_: workspace, project

**Outbox**:
The host directory where a **Sandbox** writes artifacts to keep, bound read-write at `/out`.
_Avoid_: output folder, share

**Sandbox Attachment**:
The relationship between one **Sandbox** and one **Session** or open **Draft Session**. At most one per Session or Draft, and independent of the Sandbox's live state.
_Avoid_: sandbox link, sandbox binding
_Sanctioned exception_: the approved ticket #62 Terminate confirmation copy in `src/shared/sandbox-terminate.ts` keeps its "Sandbox link" wording verbatim ("Removes the stale Sandbox link…" and "Removes the Sandbox link from …"). Identifiers and any new copy use **Sandbox Attachment**. `npm run check:glossary` scans TypeScript identifiers and string/template literals under `src/` (comments are skipped), allows only those exact approved strings in that file, and fails on any other "sandbox link", "sandbox binding", or "dangling".

**Unlinked Sandbox**:
A **Sandbox** with no **Sandbox Attachment** — started outside Pocockpit, left behind by a discarded **Draft Session**, or detached when its **Session** was archived.
_Avoid_: dangling sandbox

## Avoided terms

- **Session** (unqualified): ambiguous between a host shell session, a **Sandbox**, a **Nested Desktop**, and a systemd user session. Name the specific concept instead.

`npm run check:glossary` machine-checks only the unambiguous `_Avoid_` subset (`sandbox link`, `sandbox binding`, `dangling`, `project root`) and verifies they stay listed above; the remaining avoided words are context-dependent and stay review judgement.
