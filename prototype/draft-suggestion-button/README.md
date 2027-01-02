# Draft Suggestion button — clickable prototype

Throwaway, self-contained HTML prototype exploring what a **Draft Suggestion** looks like on an agent Conversation Message in Pocockpit's Conversation Tab, and how the handoff into the pre-filled Draft Session reads.

Open `index.html` directly in a browser, or serve it locally:

```sh
python3 -m http.server 8765 --directory prototype/draft-suggestion-button
```

No build step, no external assets, no network requests. All data is fake and in memory.

## Variants

Switch with the prototype dock at the bottom (arrows or `←` / `→` keys while no input is focused), or with `?variant=a|b|c`:

| Key | Name | Structure |
| --- | --- | --- |
| `a` | A · Inline action row | Inside the message bubble: mono code strip over a single horizontal row (Copy left, `Start Draft Session` right). No card frame or header. |
| `b` | B · Attached action card | Separate card docked under the message bubble with a `DRAFT SUGGESTION` micro-label header, code strip, and Copy / `Start Draft Session` footer. Sibling of pending Questionnaire/Retro cards. |
| `c` | C · Snippet toolbar / action rail | The snippet is a standalone accent-striped mono panel whose right rail carries `Start Draft Session` and Copy. No separate action row or card header. |

All variants share the same message prose, show the exact raw snippet, offer Copy (shows `Copied` briefly), and use the button label `Start Draft Session`.

## Click-through

- Clicking `Start Draft Session` opens a stub **Draft Session** in the same shell and sidebar.
- The composer is pre-filled with the exact snippet, focused, editable, and nothing is sent until Send or Enter.
- `Enter` sends (Shift+Enter inserts a newline); the prompt appears as a sent human message and the composer clears and stays usable. `Send` is disabled only when the composer is empty.
- `← Back to conversation` returns to the source thread and clears the draft.
- The dock toggles `Theme: Dark | Light` (`data-theme` on `<html>`) and `Draft context: Project | Ungrouped`, which drives the Draft Session header sub line:
  - Project: `handoff conversation button · Project`
  - Ungrouped: `Ungrouped · Working Directory · /home/nicholas/workspace`
- URL keeps `?variant=` in sync via `history.replaceState` (unknown variant falls back to `a`); `theme` and `context` are mirrored when non-default.

## Scope

Settled behaviour is fixed; this prototype only explores visuals and click-through. It does not cover draft-collision behaviour (out of scope), and the sidebar/source composer are static mock chrome. No automated tests; syntax and static checks are run manually before committing.

## Answer

Chosen variant: **`b` · Attached action card** — the Draft Suggestion is a compact card docked under the agent message bubble, a sibling of Pocockpit's pending Questionnaire/Retro cards: a `DRAFT SUGGESTION` micro-label header, the raw prompt snippet in a mono code strip, and a footer with `Copy` and the primary `Start Draft Session` button. The card is distinct from message prose without becoming a banner, and keeps the snippet visible and copyable beside the button. The click-through handoff is settled as prototyped: the Draft Session reuses the shell and sidebar, shows `Draft Session` with the target context in its sub line, marks the source with `← Back to conversation` + `From: <session title>`, shows the quiet `Nothing has been sent yet.` draft thread, and focuses the composer pre-filled with the exact snippet (editable, nothing sent until Send/Enter).

Question settled: what should a Draft Suggestion look like on an agent Conversation Message in the Conversation Tab, and how should the handoff into the pre-filled Draft Session read?

## Settled interactions

- States: Conversation message `plain` (no Draft Suggestion, unchanged bubble) / `suggested` (agent message with the attached card); Draft Session `draft` (pre-filled composer, unsent) / `sent` (stub send); Draft context target `project` (source Session's Project) / `ungrouped` (Ungrouped Session or archived/absent Project, carrying the source Session's Working Directory); prototype dock `theme: dark | light`.
- Enums: chosen variant `b` (Attached action card); draft context `project | ungrouped`; draft session status `Draft | Sent`.
- Labels: card micro-label `DRAFT SUGGESTION`; buttons `Copy` → `Copied` (brief feedback), `Start Draft Session`; back control `← Back to conversation`; provenance `From: <session title>`; draft empty line `Nothing has been sent yet.`; Draft Session header `Draft Session` / `Draft Session · sent`; status pill `Draft` / `Sent`; context sub line `handoff conversation button · Project` (Project) / `Ungrouped · Working Directory · /home/nicholas/workspace` (Ungrouped).
- Action × state matrix:
  - Conversation message `plain` → plain agent bubble with no affordance.
  - Conversation message `suggested` → attached card under the bubble: `DRAFT SUGGESTION` label, raw snippet in a mono strip, `Copy` and `Start Draft Session` in the footer.
  - `Copy` → copies the exact snippet, label briefly reads `Copied` then returns to `Copy`.
  - `Start Draft Session` → same shell/sidebar; header `Draft Session` with target context sub line; Conversation tab active; thread shows provenance row (`← Back to conversation`, `From: <session title>`) and `Nothing has been sent yet.`; composer pre-filled with the exact snippet, focused (caret at end), editable, Send enabled; nothing sent.
  - Draft Session editing → composer editable; Send disabled only when empty/whitespace; Enter sends, Shift+Enter inserts a newline.
  - Draft Session Send/Enter → prompt appears as a human message in the draft thread, composer clears and stays usable, header/status become `Draft Session · sent` / `Sent` (stub).
  - `← Back to conversation` → returns to the source Conversation thread and clears the draft; dirty-draft discard is out of scope here.
- Exact copy: snippet `/prototype, read /home/nicholas/.pi/agent/handoffs/pocockpit-handoff-draft-suggestion.md`; `DRAFT SUGGESTION`; `Copy`; `Copied`; `Start Draft Session`; `Draft Session`; `Draft Session · sent`; `Draft`; `Sent`; `← Back to conversation`; `From: `; `Nothing has been sent yet.`; composer placeholder `Describe what should happen next…`; hint `Enter sends · Shift+Enter for a new line`; context lines `handoff conversation button · Project` and `Ungrouped · Working Directory · /home/nicholas/workspace`.
- Chosen variant: `b` (Attached action card)
- Prototype: `prototype/draft-suggestion-button` @ 5a89489 (plus this record commit)
