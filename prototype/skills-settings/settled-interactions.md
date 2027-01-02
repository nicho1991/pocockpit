# Settled interactions — Skills settings overview and slash menus

Question: What should Pocockpit's Settings → Skills tab look like, and how do the Draft composer slash menu and the Terminal pi `/` menu present Commands vs Skills and hide disabled skills?

## Settled interactions

- States: skill on; skill off (dimmed row, switch off, hidden from new Drafts/Sessions and both slash menus); already-running Sessions keep loaded skills until restarted; command read-only; order `Skills first` (default) or `Commands first`; Draft slash menu open / filtered / no matches / dismissed; Terminal `/` autocomplete open (5 visible rows + overflow count).
- Enums: skill source (`User` / `Project · <Project Directory>`); command type (`Built-in` / `Extension` / `Prompt template`); order (`skills` / `commands`); scene (`settings` / `draft` / `terminal`); prototype variant (`A` / `B` / `C`).
- Labels: section headings `Skills` and `Commands`; order control `Show first` + `Skills` / `Commands`; `Read-only`; `On` / `Off`; source labels `User`, `Project · <name>`; command type badges `Built-in`, `Extension`, `Prompt template`; terminal autocomplete tags `Command — <description>` and `Skill — <description>`; empty states `No matching commands`, `No matching skills`, `No matching commands or skills`.
- Action × state matrix:
  - Order: **default is Skills first, Commands second** across the Settings tab sections, the Draft slash menu groups, and the flat Terminal `/` list. A `Show first: Skills | Commands` toggle in the Settings → Skills tab flips the order in Settings **and** in both slash surfaces (Draft group order and Terminal list order).
  - Settings → Skills tab: Skills and Commands are separate sections in the chosen order; Commands are read-only (no switches); filter filters both; each skill row shows name, description, source, invocation count (explicit `/skill:<name>` runs + agent reads of its `SKILL.md`, with runs/reads tooltip), and an on/off switch; toggling off applies globally by name, hides the skill from new Drafts/Sessions and both slash menus, and never confirms; commands stay read-only.
  - Draft composer slash menu: open while composer text starts with `/`; two labelled groups `Skills` and `Commands` in the chosen order (header hidden when a group has no matches); disabled skills hidden; ↑/↓ move across selectable rows skipping headers; Tab/Enter completes; Escape dismisses for that prompt text; click completes without stealing focus.
  - Terminal pi `/` menu: flat list (no headers), groups in the chosen order, each description tagged `Command — ` or `Skill — `, disabled skills hidden, 5 visible rows plus `(n/total)` overflow.
  - Invocation counts: shown only in Settings skill rows/detail, not in slash menus.
  - Turning a skill back on restores it everywhere; already-running Sessions are unaffected until restarted.
- Exact copy: intro — `Turning a skill off hides it globally by name from new Drafts and Sessions; already-running Sessions keep the skills they loaded.`; filter placeholder — `Filter skills and commands…`; order control — `Show first`, `Skills`, `Commands`; read-only cue — `Read-only`; empty states — `No matching commands`, `No matching skills`, `No matching commands or skills`; terminal tags — `Command — `, `Skill — `.
- Chosen variant: `A` (Stacked sections, dense rows), Skills section first by default, with the `Show first` order toggle. (Variants B and C remain on the prototype branch as comparison only.)
- Prototype: `prototype/skills-settings` @ `19ab133` (full variant set in `prototype/skills-settings/index.html`, switchable with `?variant=A|B|C&scene=settings|draft|terminal&order=skills|commands`).

## Previously settled decisions carried into this block

- Turning a skill off is **fully off** for new Drafts and new Sessions: hidden from slash menus and removed from the skills the agent is offered. Turning it back on restores it. Already-Running Sessions keep the skills they loaded until restarted.
- Both slash surfaces are affected: Pocockpit's **Draft composer slash menu** and the **terminal pane's pi `/` menu**.
- Only **skills** have individual on/off switches. Non-skill commands (built-in, prompt templates, extension commands) are listed separately and stay read-only.
- Settings Skills tab lists every skill Pocockpit can find (user-level plus project skills from every Project Directory), once per skill name; toggles apply by name globally and persist app-wide in Pocockpit app state.
- Terminal pi `/` menu uses pi's autocomplete-provider extension wrapper (no pi UI patching/vendoring): commands first, then skills, description tagged `Command` / `Skill`.
- Invocation counts count explicit `/skill:<name>` runs plus agent reads of the skill's `SKILL.md`, scoped to Pocockpit's known Session transcripts (catalog `state.json` sessions), backfilled and cached, then updated live; counts appear only in Settings skill rows.
