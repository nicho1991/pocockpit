# Initial thoughts — pocock pi harness

## The idea

A launchable agent that feels like a real desktop app on my Fedora machine
(Wayland). Not a terminal I have to remember to open — an app I click, that
stays running, and that knows about my setup. It could be a genuinely good
agent harness for working this way.

## What it should do

- **Desktop app feel.** Launchable from the desktop, works like any other GUI
  app on Fedora/Wayland. Text input lives in the app.
- **Use pi as the editor.** The text input opens pi (my coding editor), which is
  also my terminal. So I'm straight into the pi harness and the poc skills out
  of the box — no extra setup step.
- **Manage my skills automatically.** Implement/install my forked skills across
  machines and keep them up to date. No manual copying, no drift.
- **Track sessions.** Keep a record of past sessions so I can find them again
  and see what happened when.
- **Work well with poc.** Whatever "poc" pulls in (skills, harness, missions),
  it should just work with it.
- **Graphs / dashboards.** Nice visuals for wayfinder shaping (the maps and
  decision tickets) and for issue tracking, retros, and related things.
- **Track prototypes.** Keep a registry of prototypes — what question each one
  was answering, and where it lives — so throwaway code is findable instead of
  lost.

## Open questions

- "bofork skills" — assume this means my forked/customised skills in
  `~/.agents/skills`. Confirm the exact set and where they should be installed.
- "py" vs "pi" — assumed pi; confirm whether there is a separate `py` tool.
- Where does state live (sessions DB, skill manifest, prototype registry) — in
  this repo, or in `~/.pi/agent`?
- Scope of v1: just the launcher + pi + session tracking, or skills sync too?

## Non-goals (for now)

- Rebuilding pi itself. This wraps pi, it doesn't replace it.
