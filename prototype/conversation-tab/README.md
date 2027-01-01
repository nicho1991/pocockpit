# Conversation Tab prototype

Question: what should Pocockpit's Conversation Tab look like and how should its states feel?

Open `index.html?variant=a` (three variants `a`/`b`/`c`, five states `idle`/`working`/`questionnaire`/`retro`/`empty`, switchable in-page and in the URL). Prototype only: in-memory fake data, throwaway code, not production.

## Answer

Variant **A (Thread)** wins. One refinement from the review: while a Questionnaire or Retro is pending, the pending card in the thread is the only prompt — there is no second "paused composer" bar at the bottom repeating it, and the composer is simply absent until the form resolves.

## Settled interactions

- States: `idle` (conversation shown, composer ready), `working` (agent generating; `Working…` indicator, composer in queue/steer mode with queued tray), `questionnaire` (pending Questionnaire card in thread, composer absent, Questions tab pending), `retro` (pending Retro card in thread, composer absent, Questions tab pending), `empty` (no messages yet; quiet empty state, composer focused).
- Enums: variant `a` (Thread) chosen; Conversation content kinds: legacy read-only turn, human message, agent message, resolved Questionnaire status line, pending Questionnaire/Retro card, silent-turn system line.
- Labels: tabs `Project | Conversation | Questions | Artifacts | Sandboxes | Terminal` (master naming; `Questions` becomes `Feedback` when `feat/slate-lagos-otter` lands); agent messages labelled `Agent`, human messages `You`; legacy block `Legacy transcript · Earlier turn · read-only`; working indicator `Working…`; resolved line `Questionnaire answered · N questions · HH:MM` + `View in Questions →`; pending cards `Pending Questionnaire` / `Pending Retro`; silent-turn line `The agent ended its turn without a conversation message.`
- Action × state matrix:
  - idle: composer enabled; Enter sends, Shift+Enter newline, `/` opens slash menu.
  - working: Enter queues (queued tray with `N queued` pill and Remove), Alt+Enter steers (`Steering sent` chip); `Working…` shown.
  - questionnaire: pending card with `Answer in Questions` (opens Questions tab); composer hidden (no duplicated paused bar); Questions tab shows pending badge.
  - retro: pending card with `Open Retro in Questions` (opens Questions tab); composer hidden (no duplicated paused bar); Questions tab shows pending badge.
  - empty: quiet empty state + focused composer.
- Exact copy: composer placeholder `Describe what should happen next…`; hint `Enter sends · Shift+Enter for a new line` (idle) / `Enter queues · Alt+Enter steers` (working); questionnaire card note `I need two answers before I rename the tab and update the copy.` and button `Answer in Questions`; retro card summary `3 reflection questions · ready when you are` and button `Open Retro in Questions`; empty title `No conversation yet`; silent-turn line `The agent ended its turn without a conversation message.`; token meter `Context 38.2k / 200k · 19%` + `Session 1.24M tokens` (subagents excluded, updates at message/entry boundaries).
- Chosen variant: `a` (Thread), with the bottom paused-composer bar removed for pending Questionnaire/Retro states.
- Prototype: `prototype/conversation-tab` @ 2c3ba74 (plus this record commit)
