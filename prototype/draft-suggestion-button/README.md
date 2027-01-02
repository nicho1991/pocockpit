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
