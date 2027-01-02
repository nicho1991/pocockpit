# Pocockpit

A desktop cockpit for running pi coding sessions in local Working Directories.

## Language

**Project**:
A named, user-created grouping of **Sessions**, identified by a stable id, that owns one **Project Directory** and one **Project Branch**. Its **Sessions** have the **Project Directory** as their **Working Directory**; legacy **Sessions** that predate the **Project Directory** stay grandfathered with their existing **Working Directory**. Within a **Project**, work happens on the **Project Branch** in every repo the **Project** touches, unless the user explicitly asks otherwise.
_Avoid_: workspace, repo, folder

**Project Directory**:
The single filesystem directory a **Project** owns, chosen when the **Project** is created and fixed for its lifetime. Every **Session** of the **Project** has it as its **Working Directory**, except grandfathered legacy **Sessions** that keep their earlier **Working Directory**.
_Avoid_: project root, workspace, folder

**Project Branch**:
The dedicated branch a **Project** owns, named with a generated random-word name of the form `feat/<color>-<city>-<animal>` (for example `feat/teal-kyoto-otter`). Every repo the **Project** touches uses the same **Project Branch** name; the branch is created only when work first starts in that repo. A generated name never collides with an existing local or remote branch in a repo of the **Project Directory** or with another active **Project**'s **Project Branch**; a later-discovered repo that already has the name is flagged as a conflict on the **Project Overview**.
_Avoid_: integration branch, feature branch, project slug

**Project Pull Request**:
The pull request that merges one repo's **Project Branch** into that repo's default branch. Opened early as a Draft as soon as the **Project Branch** is first pushed, and marked ready when the **Project**'s work is done.
_Avoid_: feature PR, integration PR, project PR

**Slice PR**:
A pull request for one slice of a **Project**'s work that targets the **Project Branch** instead of the repo's default branch.
_Avoid_: child PR, sub-PR, feature PR

**Project Overview**:
The main-pane view of a **Project**: an identity header showing the **Project** name, **Project Branch**, and **Project Directory**, then the read-only **Project TLDR**, then the editable **Project Note**, then **Repositories** with the **Project Pull Request** cards grouped by repo (plus conflict cards and the no-PR state). It has no **Sessions** section; the **Sidebar** is the only **Sessions** surface. Shown as the **Project Tab** while a **Session** of the **Project** is focused, and in the main pane when a **Project** is selected in the rail with no focused **Session**.
_Avoid_: project dashboard, project home

**Project Tab**:
The first main-pane tab of a **Session** in a **Project**, rendering the **Project Overview**; the settled tab order is `Project | Conversation | Feedback | Artifacts | Sandboxes | Terminal`. A **Session** with no **Project** (Ungrouped) has no **Project Tab** and keeps `Conversation | Feedback | Artifacts | Sandboxes | Terminal`.
_Avoid_: notes tab, overview tab

**Project Note**:
Free-form text written by the human against one **Project** over its lifetime, independent of its **Sessions** and not part of any **Session**'s context unless an agent asks for it. Written on the **Project Overview** or while creating the **Project** on the **New Project** page.
_Avoid_: scratchpad, memo, project description

**Project TLDR**:
A short, AI-written, read-only description of what one **Project** is — its purpose — shown at the top of its **Project Overview**. It describes the **Project** itself, never its state: no progress, next steps, blockers, issues, or pull requests. Not part of any **Session**'s context unless an agent explicitly asks for it.
_Avoid_: project status, project progress, catch-up summary

**New Project**:
The full main-pane page that creates a **Project**, opened from the project rail `+`: its name, **Project Directory** with a directory picker and repos-found hint, generated **Project Branch** with a reroll action, and an optional **Project Note**. It follows the **Draft Session** full-page design language, with `New Project` as the heading on the left and Cancel on the right.
_Avoid_: project creation dialog, new project modal, project wizard, inline project creation

**Working Directory**:
The filesystem directory a **Session**'s pi runtime runs in (`cwd`), fixed for the **Session**'s lifetime; relative **Artifact** paths resolve against it. A **Session** in a **Project** has that **Project**'s **Project Directory** as its **Working Directory**, except grandfathered legacy **Sessions** that keep their earlier **Working Directory**; an Ungrouped **Session** chooses its **Working Directory** freely.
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
A set of two or more **Questions** an agent puts to the human in one round, shown as a form in the **Feedback Tab** of the **Session**. It may carry one short optional context note from the agent, has one free-text answer field per **Question** (showing that **Question**'s optional recommendation), a **Remarks** field for the whole **Questionnaire**, and one Submit that submits every answer simultaneously. Submitted answers return to the **Session** as one message.
_Avoid_: interview form, survey, question batch

**Pending Questionnaire**:
An unanswered **Questionnaire** awaiting the human's answer, before it is submitted, explicitly closed (**Dismissed Questionnaire**), or closed without answers (**Stale Questionnaire**).
_Avoid_: open questionnaire, waiting questionnaire

**Question**:
One question on a **Questionnaire**, with its own free-text answer field and optional recommendation. Single questions asked in chat are not a **Questionnaire**.
_Avoid_: query, prompt

**Stale Questionnaire**:
An unanswered **Questionnaire** closed without answers because the **Session** aborted or ended while it was pending (for example app quit, restart, worker stop, or archive). It stays in the **Feedback Tab** history marked stale, and the agent is told it was superseded rather than receiving answers.
_Avoid_: expired questionnaire, cancelled form

**Dismissed Questionnaire**:
An unanswered **Questionnaire** the human explicitly closes via Dismiss without filling it in; the agent is told the human skipped it. It stays in the **Feedback Tab** history.
_Avoid_: cancelled questionnaire

**Remarks**:
Optional free text the human attaches to a whole **Questionnaire** or **Retro**, alongside the per-**Question** answers or per-**Retro Item** accepted fixes.
_Avoid_: additional context, notes

**Feedback Tab**:
The main-pane tab next to **Artifacts** listing a **Session**'s **Questionnaires** and **Retros** in two foldable sections with counts: unresolved ones render their form there, and resolved ones stay as history to revisit. Called `Feedback` in the UI.
_Avoid_: questions tab, reviews tab, interview tab, questions panel

**Retro**:
A structured retrospective shown as a form in the **Feedback Tab** of a **Session**: an ordered list of **Retro Items**, an optional context note from the agent, and optional **Remarks** from the human. Submit, Submit & redo, Dismiss, or the end of the **Session** while it is unresolved resolve it.
_Avoid_: retro form, retro questionnaire, retro card

**Retro Item**:
One ranked improvement suggestion on a **Retro**, with a short title, brief finding/evidence and an optional recommendation (the proposed fix). The human's editable field holds the accepted fix text; a non-empty field accepts the item, and a blank field skips it. Items stay in the agent's severity order.
_Avoid_: retro question, retro candidate, action item

**Retro Addition**:
A human-authored entry added to a **Pending Retro** for the agent to investigate on Submit & redo. It is not accepted itself and never goes into a **Retro Handoff**; the agent re-presents it as an ordinary **Retro Item** with finding and recommendation in the follow-up **Retro**. A **Pending Retro** with an unprocessed **Retro Addition** cannot be submitted.
_Avoid_: user item, custom question, added question

**Retro Handoff**:
The compact handoff document Pocockpit writes to `~/.pi/agent/handoffs/<slug>.md` when a **Retro** is submitted: a one-line resume prompt (`/implement, read <path>`), the context note, each accepted **Retro Item**'s title, finding/evidence and final fix text, the human's **Remarks**, and only a brief `/to-spec` note as an option when the accepted set spans multiple **Sessions**. Skipped **Retro Items** are excluded.
_Avoid_: retro report, retro summary, retro notes

**Pending Retro**:
An unresolved **Retro** awaiting the human's Submit, Submit & redo, or Dismiss.
_Avoid_: open retro, waiting retro

**Submitted Retro**:
A **Retro** the human submitted with at least one accepted **Retro Item**; Pocockpit writes its **Retro Handoff**, and the record stays in history with its **Retro Handoff** and an `Open fixing Draft Session` action that opens a pre-filled fixing **Draft Session**.
_Avoid_: completed retro, finished retro, answered retro

**Redone Retro**:
A **Retro** the human sent back with Submit & redo. The agent's follow-up appears as a new **Pending Retro** that re-asks all **Retro Items**, carries the human's previous answers on every item they answered, and drops only items the redo makes obsolete.
_Avoid_: cancelled retro, retried retro

**Dismissed Retro**:
An unresolved **Retro** the human explicitly closes via Dismiss without a handoff; it stays in history.
_Avoid_: cancelled retro, skipped retro

**Stale Retro**:
An unresolved **Retro** closed without a handoff because the **Session** ended while it was pending; it stays in history marked stale.
_Avoid_: expired retro, cancelled retro

**Conversation**:
The human-facing thread of a **Session**: its **Conversation Messages** plus the **Questionnaires** and **Retros** raised for it, shown as pending cards and compact resolved status lines. Ordinary assistant text, thinking, and tool activity are not part of it.
_Avoid_: transcript, chat log, terminal output

**Conversation Tab**:
The main-pane tab showing a **Session**'s **Conversation**; the default landing tab whenever a **Session** is focused, in both **Project** Sessions and **Ungrouped** Sessions. Terminal remains as an optional last tab.
_Avoid_: chat tab, transcript tab, messages tab

**Conversation Message**:
One human- or agent-authored message in a **Conversation**, written deliberately for the human rather than derived from the **Session**'s raw output. Ordinary assistant text is not a **Conversation Message**.
_Avoid_: chat message, agent reply, bot message

**Draft Session**:
An unsent new-session composer holding a prompt, a **Working Directory**, and an optional target **Project**; lives only in the main pane and becomes a **Session** when sent.
_Avoid_: new session placeholder, empty session

**Focused Session**:
The **Session** currently shown in the main pane. Focus is independent of whether the session is running.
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
A **Session** hidden from the **Sidebar**'s active list because it was archived directly or because its **Project** is an **Archived Project**; keeps its **Project** membership. Its transcript stays on disk. Direct archival is remembered independently of its **Project**'s archive state, so unarchiving the **Project** restores the previous mix of active and archived **Sessions**.
_Avoid_: deleted session, closed session

**Archived Project**:
A **Project** that has been archived; hidden from the active **Projects** in the project rail and reachable through the **Archived Projects Page**. Its **Sessions** are treated as **Archived Sessions** and any **Running Session** among them is stopped. Unarchiving restores the **Project** to its rail position and restores its previous active/archived **Session** mix.
_Avoid_: deleted project, closed project

**Archived Projects Page**:
The main-pane page opened from the project rail's icon-only Archived Projects button; lists every **Archived Project** with its **Session** count, opens each **Archived Project Page**, and shows an empty state when nothing is archived.
_Avoid_: archive view, archived projects dialog

**Archived Project Page**:
The main-pane page for one **Archived Project**, opened from the **Archived Projects Page** and shown below the fixed `Terminal` / `Feedback` / `Artifacts` / `Sandboxes` tab bar: a back link to the **Archived Projects Page**, the **Project** name, an `Archived` label, an Unarchive Project action, and a read-only list of its **Sessions**. It has no close button, does not open **Session** transcripts, and offers no delete or rename.
_Avoid_: archive view, archived project modal

**Sidebar**:
The left rail that groups **Sessions** under their **Projects** plus a virtual **Ungrouped** section and is the primary place to start, focus, or archive them.
_Avoid_: explorer, panel, nav

**Settings**:
The full main-pane page opened from the project rail gear for app-wide preferences, with its own tab bar styled like the main tabs (`General | Appearance | Skills | Speech-to-Text | Footprint`) and a Close action that returns to the previous view.
_Avoid_: settings modal, settings dialog, settings panel

**Footprint**:
The files, sandbox data, temp scratch, and git worktrees and branches that Pocockpit and its **Sessions** leave on the computer.
_Avoid_: workspace health, computer health

**Footprint Tab**:
The **Settings** tab showing the **Footprint** grouped into App data, Sandboxes, Temp & agent scratch, and Repos, with a Refresh action and cleanup actions for stale or orphan items.
_Avoid_: health tab, storage tab, cleanup tab

**Speech-to-Text Tab**:
The **Settings** tab showing the **Speech Model**'s identity, language, location and download state, with a Download action when the model is missing.
_Avoid_: voice settings, STT tab, dictation settings

**Voice Input**:
The Pocockpit capability that turns speech recorded from the microphone into a **Dictation** inserted into a composer, offered through the microphone button and the **Speech-to-Text Tab** of **Settings**.
_Avoid_: dictation feature, speech mode, microphone feature

**Dictation**:
The text produced from one recording by **Voice Input**, inserted into the composer as ordinary prompt text.
_Avoid_: transcript, transcription, voice text

**Speech Model**:
The local speech-recognition model **Voice Input** uses to produce a **Dictation**, managed in the **Speech-to-Text Tab** and reported in the **Footprint** as an App-owned item.
_Avoid_: whisper model, STT engine, engine

**Speech Transcriber**:
The bundled local executable (`assets/whisper/whisper-cli`) that **Voice Input** runs against the **Speech Model** and a recording to produce a **Dictation**.
_Avoid_: engine, STT engine, whisper binary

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
