# Project Stages prototype (throwaway)

## Question

What should the simple Stages v1 look like in Pocockpit: a five-Stage Project Overview with spawn controls, a Stage-tagged Draft Session with a Stage timeline selector and pre-filled default skill prompt, and a Stage-grouped Sidebar with an `Other` bucket and move menu?

## Run

From the repo root (or worktree):

```bash
cd prototype/project-categories
python3 -m http.server 8791
```

Open `http://localhost:8791/`. The page is also reloadable/shareable with URL params:

- `?variant=a|b|c` (default `b`, the chosen variant)
- `?screen=overview|spawn|empty|mainpane` (default `overview`)
- Examples: `/?variant=b&screen=overview`, `/?variant=b&screen=spawn`, `/?variant=b&screen=empty`, `/?variant=b&screen=mainpane`

The floating bottom switcher has `←`/`→` buttons, the variant label (`A — Document column + grouped ledger`, `B — Split summary + stage panels`, `C — Category cards + two-column body`), a `PROTOTYPE` tag, and a scenario `<select>` (`Overview`, `Draft Session`, `Empty Project`, `Project pane`). Left/Right arrow keys cycle variants unless an input, textarea, select, or contenteditable is focused; keys pressed inside the variant iframe are forwarded to the host.

## Files

- `index.html` — host page: iframe plus floating bottom-center switcher and URL/scenario wiring.
- `variant-a.html` — **A — Document column + grouped ledger** (pre-rename reference). Centered 760px document column: identity header → five-row ledger → `Project TLDR` → `Project Note` → `Repositories`. Sidebar has flat Category headings with count and rows; `Other` appears at the bottom only when it has Sessions. Draft Session Category chip sits in the Draft Session header.
- `variant-b.html` — **B — Split summary + stage panels** (chosen, refined). Narrow 270px left summary column (identity, branch, directory, TLDR, Note) and wide right workspace with five stacked Stage panels plus `Repositories`. Each panel has a compact `Start` button (arrow icon + `Start`, with `Start <Stage> Session` in `title`/`aria-label`); no skill selector on the overview. Draft Session has a compact horizontal five-Stage timeline selector (only dot nodes, connector line, and Stage names; selected node filled accent, click any node to change Stage), a `Skill` chip for the current Stage's skills in its own row above the composer on the left, and locked `Project` / `Working Directory` chips inside the composer card below the prompt actions, separated by a border. Sidebar has collapsible Stage group headers (all five headings always visible) and `Other` always visible with `No unstaged Sessions` when empty.
- `variant-c.html` — **C — Category cards + two-column body** (pre-rename reference). Full-width overview with an identity header strip, a responsive grid of five cards, a two-column body (TLDR + Note left, Repositories right). Sidebar has compact pill-like headers with count badges and `Other` at the bottom with the muted sublabel `Uncategorised`.
- `README.md` — this file.

All variants share the same in-memory sample Project data (Project `Pocock workflow in Projects`, branch `feat/coral-oslo-lynx`, directory `/home/nicholas/workspace`), the same five fixed Stages (`Explore`, `Prototype`, `Spec`, `Implement`, `Retro`), default skill prompts (`/skill:grill-with-docs`, `/skill:prototype`, `/skill:to-spec`, `/skill:implement-spec`, `/skill:retro`), and the same nine seed Sessions across the five Stages plus `Other`. A and C remain as earlier-round reference variants and still use the old `Category` wording; the settled changes below apply to B.

## Interactions

- **Overview:** shows five Stages in order with name, Session count, latest activity, derived `Current` highlight (Stage of the most recently active Session; only one, none when there are zero Sessions), and a compact `Start` button per Stage (arrow icon + `Start`; `title`/`aria-label` `Start <Stage> Session`; no skill selector on the overview). Clicking Start opens the Draft Session with the Stage's default (first) skill pre-filled; the skill is changed inside the Draft Session. Project Note is a textarea editable in memory.
- **Spawn → Draft Session:** clicking a spawn control opens an unsent `Draft Session` full-page composer in the main pane (no session header/tab bar). Header has `Draft Session` left and `Cancel` right. A compact horizontal **Stage timeline selector** shows the five Stages as dots on a connected line (`Explore · Prototype · Spec · Implement · Retro`), with only Stage names under the nodes (no header/hint or per-node skill labels), selected Stage filled accent and all nodes clickable to change Stage. A `Skill` chip sits in its own row below the timeline and above the composer card, aligned left; it opens a `Change Skill` menu of the current Stage's skills (each menu item shows its `/skill:<name>`); Stages with a single skill show a static `Skill` chip with no `Change`. Inside the composer card: prompt textarea, then the pre-fill hint and `Send`, then a bordered meta row with locked `Project` (`Pocock workflow in Projects`) and `Working Directory` (`/home/nicholas/workspace`) chips. Changing Stage resets the Skill to that Stage's default; changing the Skill, or changing Stage, updates the pre-filled prompt to `/skill:<skill>` only if the prompt is still the untouched default. The prompt is editable; `Send` is disabled only while the prompt is empty/whitespace. `Cancel` returns to the overview without creating a Session. `Send` creates an in-memory Session under the chosen Stage (title = trimmed prompt text), focuses it, updates count/latest/`Current`, and puts it at the top of its Sidebar group. Editing the prompt to name another skill never changes the chosen Stage or Skill chips.
- **Sidebar:** all five Stage headings plus `Other`; empty Stages show muted `No Sessions yet` (B also collapsible). Each Session row shows truncated title + relative time; clicking focuses the Session (session header + `Project | Terminal | Questions | Artifacts | Sandboxes` tab bar with `Project` active). Each row has a `⋯` menu headed `Move to Stage` listing `Explore`, `Prototype`, `Spec`, `Implement`, `Retro`, `Other`, with a check on the current value. Choosing moves the Session in memory and updates overview counts, latest activity, and `Current`. Menu closes on outside click or Escape; sidebar scroll/resize also closes it.
- **Identity branch copy:** `Copy` copies `feat/coral-oslo-lynx` and flashes `Copied` for ~1.2s.
- **Scenarios:** `overview` focuses the Prototype seed Session with the Project tab active; `spawn` opens Draft Session pre-filled for `Explore` (`/skill:grill-with-docs`); `empty` has zero Sessions everywhere (spawn still works and creates the first Session); `mainpane` has Project selected with no focused Session, so the overview fills the main pane without session header/tab bar.

## Known limits

- Throwaway prototype: in-memory state only; reload or changing variant/scenario resets everything.
- No real backend, no real Session creation/Sandbox start, no persistence. `Send` only adds a local Session; `Start a Sandbox now` toggles visually.
- Timestamps are static relative strings; newly sent Sessions show `Just now`.
- Titlebar window controls, rail `+`/archive icon, and non-Project tabs are decoration only.
- `Current` is derived from the five fixed Stages only; an `Other` Session is never `Current`.
- `Project Note` edits survive in-memory navigation within the current scenario but reset on reload.
- No external assets, fonts, or build step; desktop-sized layout (best around 1100px wide and up).

## Proposed interactions (for review)

Exact labels/copy used in the prototype:

- Sections/headings: `Stages`, `Project TLDR`, `Project Note`, `Repositories`, `Sessions`.
- Overview: compact button with arrow icon + `Start` on every Stage panel; its `title` and `aria-label` are `Start Explore Session`, `Start Prototype Session`, `Start Spec Session`, `Start Implement Session`, `Start Retro Session`; dates `35m ago`, `4h ago`, `Yesterday`, `1d ago`, `2d ago`, `3d ago`, `5d ago`, `6d ago`, `2w ago`, `Just now`; empty latest `No Sessions yet`; count copy `3 Sessions`, `1 Session`, `0 Sessions`; `Current` pill.
- Draft Session Stage timeline: compact track with only dot nodes, connector line, and Stage names (`Explore`, `Prototype`, `Spec`, `Implement`, `Retro`); selected node filled accent. No `Stage` header/hint text and no per-node default-skill labels.
- Proposed spawn skill options per Stage (chosen via the Draft Session `Skill` chip; first is the default):
  - `Explore`: `Grill with docs` (`/skill:grill-with-docs`), `Wayfinder` (`/skill:wayfinder`), `Research` (`/skill:research`).
  - `Prototype`: `Prototype` (`/skill:prototype`).
  - `Spec`: `To spec` (`/skill:to-spec`), `To tickets` (`/skill:to-tickets`).
  - `Implement`: `Implement spec` (`/skill:implement-spec`), `Implement` (`/skill:implement`).
  - `Retro`: `Retro` (`/skill:retro`).
  Stages with a single skill show a static `Skill` chip in the Draft Session (no `Change`). Handoff is cross-cutting (used at the end of any Session, whatever its Stage) and is intentionally not a Stage spawn option; `to-questionnaire` is also out of the v1 Stage lists.
- Identity: branch pill `feat/coral-oslo-lynx`, `Copy` → `Copied`, directory `/home/nicholas/workspace`.
- Repositories: `pocockpit`, `Draft`, `Pull Request #149`; `workspace`, `feat/coral-oslo-lynx`, `No Pull Request`.
- Draft Session layout: `Draft Session` header with `Cancel` → Stage timeline → Skill chip row (left-aligned, above the composer) → composer card (prompt, hint + `Send`, bordered meta row with `Project` / `Working Directory` chips) → Sandbox opt-in. Copy: `Draft Session`, `Cancel`, `Send`; chips `Project` / `Pocock workflow in Projects` and `Working Directory` / `/home/nicholas/workspace`; Skill chip `Skill` / `<Skill label>` / `Change`; skill menu heading `Change Skill`; hint `Pre-filled with /skill:<skill>. Edit before sending.`; Sandbox row `Start a Sandbox now` / `Starts a Harness Sandbox immediately and links it when you send.`; placeholder `Describe what pi should do…`.
- Sidebar: `⋯` row menu headed `Move to Stage` with `Explore`, `Prototype`, `Spec`, `Implement`, `Retro`, `Other`; empty Stage `No Sessions yet`; B `Other` empty `No unstaged Sessions`.
- Tabs: `Project`, `Terminal`, `Questions`, `Artifacts`, `Sandboxes`.

Open look questions for the human:

1. Stage timeline in the Draft Session: the compact dot-and-connector track now shows only Stage names (header/hint and default-skill labels removed) — does it read right, or should any hint or skill label come back?
2. Confirm the Stage skill option lists above (`Handoff` is cross-cutting, not a Retro skill).
3. `Other` empty copy: `No unstaged Sessions` vs something else?
4. Should empty Stages stay visible with `No Sessions yet` (current) or collapse to a count only?
5. Is `Current` correctly derived only from the five fixed Stages, excluding `Other`?
6. Confirm new Session title = trimmed prompt text (e.g. `/skill:prototype`) vs a friendlier derived title / `New <Stage> Session`.
7. Keep the existing New Session sandbox opt-in copy (`Start a Sandbox now` / subline), or rename it for Stages v1?
8. How strong should the `Current` highlight be (B panel tint + left bar)?
9. Should `Change` in the Skill chip be a separate button or is the whole chip clickable (current: whole chip button with `Change` text)?
10. Overview Stage panels now use a compact icon + `Start` button with the full `Start <Stage> Session` name only in `title`/`aria-label` — is that clear enough next to each Stage panel?
