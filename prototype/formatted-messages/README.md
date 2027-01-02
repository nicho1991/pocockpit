# Formatted agent messages — prototype

**Question:** What should formatted agent messages look like inside the Conversation thread, and how should the booting composer state read?

Throwaway, self-contained UI prototype. All thread content and session data are fake and held in memory; there is no backend, build step, or external asset/font/CDN.

## Open

Open `prototype/formatted-messages/index.html` directly in a browser. For example:

- `prototype/formatted-messages/index.html?variant=a` — Thread
- `prototype/formatted-messages/index.html?variant=b` — Journal
- `prototype/formatted-messages/index.html?variant=c` — Gutter ledger

No server or install is needed.

## Variants

- **a · Thread** — compact agent bubbles (`surface-2`, 1px border, 8px radius) with small uppercase `AGENT` / `YOU` labels and accent dots; right-aligned tinted human bubbles; compact prose and list spacing; semantic roles as coloured text with subtle inline tint; inline code as a small mono chip. Closest to the current Conversation tab.
- **b · Journal** — full-width document entries with no bubbles, separated by horizontal rules; uppercase role label + time + rule; 13.5px/1.64 prose; human messages as a left-accent quote block; lists with clear hanging indents; semantic roles as inline tinted highlighter; inline code as a mono chip. Editorial reading style.
- **c · Gutter ledger** — full-width rows with a fixed ~64px left gutter (role marker + timestamp) and content column; agent content in a surface card with a subtle left accent stripe; custom list markers with light separators; semantic roles as tinted inline pills with role-coloured text and border; human messages as compact flat rows. Structured, scannable info hierarchy.

All three variants render the same sample conversation — short and long agent messages, plain human messages, paragraphs, bullet and numbered lists, bold, italic, inline code, and all five semantic colour roles (accent, success, warning, danger, muted) — plus both composer states.

## URL parameters

| Parameter | Values | Default | Notes |
| --- | --- | --- | --- |
| `variant` | `a`, `b`, `c` | `a` | `a` = Thread, `b` = Journal, `c` = Gutter ledger |
| `theme` | `dark`, `light` | `dark` | Deterministic default; dock toggle updates it |
| `composer` | `ready`, `booting` | `ready` | `booting` shows the disabled `Booting Session…` composer |

The bottom dock has the prototype controls: `←` / `A · Thread` / `→` variant pill, `Theme: Dark/Light` toggle, and `Composer: Ready/Booting` toggle. Clicking the arrows or pressing `←` / `→` cycles `a → b → c` with wraparound and updates the URL via `history.replaceState`. Arrow keys are not intercepted while an `input`, `textarea`, or `[contenteditable]` element is focused.

## Notes

- Throwaway prototype with fake in-memory data; no real session or agent integration.
- Sample agent content uses only a constrained Markdown subset: paragraphs, bullet/numbered lists, `**bold**`, `*italic*`, `` `inline code` ``, and `{role}text{/role}` colour spans. No headings, code blocks, tables, images, links, or raw HTML.
- Sample content is rendered with safe DOM APIs (`createElement` / `textContent`); no raw HTML is injected. Human messages always render as plain text without formatting.

## Answer

Chosen variant: **`a` · Thread** — compact agent bubbles, tinted right-aligned human bubbles, small uppercase `AGENT` / `YOU` labels with accent dots and timestamps, semantic roles as coloured text with subtle inline tint, inline code as a mono chip. Locked by the human on 2027-01-02 and carried into the round-2 spec (#183).

Question settled: what formatted agent messages should look like inside the Conversation thread, and how the booting composer state should read.

## Settled interactions

- States: Composer `Ready` / `Booting`; message `Formatted` (new agent-authored record with format marker) / `Plain` (human-authored, legacy transcript, older agent records, resolved status lines, pending cards, silent-turn system lines); themes `Dark` / `Light` (existing).
- Enums: semantic colour roles `accent`, `success`, `warning`, `danger`, `muted`; colour-span syntax `{role}text{/role}`; unsupported or malformed constructs render literally; composer transient state `booting | ready` (startup failure replaces booting with the Session's existing error state).
- Labels: thread role labels `AGENT` / `YOU`; accessible entry labels `Agent at HH:MM` / `You at HH:MM`; composer placeholder `Booting Session…` while booting.
- Action × state matrix:
  - Restored Focused Session on window open → auto-start runtime through the same path as focusing it; only the restored Focused Session.
  - Composer `Booting` → visible, disabled, placeholder `Booting Session…`, no hint and no send/queue/steer affordances; runtime ready → normal idle composer; startup failure → Session's existing error state.
  - Draft Session Send → creates Session and records a normal `You` Conversation Message atomically; no `Legacy transcript` block for that prompt; no backfill for older Sessions.
  - New formatted agent message → constrained Markdown subset (paragraphs/line breaks, bullet/numbered lists, bold, italic, inline code, semantic colour spans); old agent message / human message / legacy block / status line / card / system line → plain as today; malformed marker or disallowed construct → literal text, never dropped, never raw HTML.
  - Tab switch → no runtime spawn; Terminal raw TUI unchanged.
- Exact copy: `Booting Session…`, `Describe what should happen next…`, `Enter sends · Shift+Enter for a new line`, `No conversation yet`, `Legacy transcript · Earlier turn · read-only`, `AGENT`, `YOU`, `Agent`, `You`; role names `accent`, `success`, `warning`, `danger`, `muted`.
- Chosen variant: `a` (Thread)
- Prototype: `prototype/formatted-messages @ e6b863f33af0f83d98b039f50b62e8622b92b12f`

Spec: https://github.com/nicho1991/pocockpit/issues/183
