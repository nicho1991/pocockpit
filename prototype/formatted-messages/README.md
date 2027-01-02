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

Pending — no decision recorded yet.

## Settled interactions

Pending — no interactions settled yet.
