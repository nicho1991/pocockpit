# Project Categories prototype (throwaway)

## Question

What should the simple Categories v1 look like in Pocockpit: a five-Category Project Overview with spawn controls, a Category-tagged Draft Session with a pre-filled default skill prompt, and a Category-grouped Sidebar with an `Other` bucket and move menu?

## Run

From the repo root (or worktree):

```bash
cd prototype/project-categories
python3 -m http.server 8791
```

Open `http://localhost:8791/`. The page is also reloadable/shareable with URL params:

- `?variant=a|b|c` (default `a`)
- `?screen=overview|spawn|empty|mainpane` (default `overview`)
- Examples: `/?variant=a&screen=overview`, `/?variant=b&screen=spawn`, `/?variant=c&screen=empty`, `/?variant=a&screen=mainpane`

The floating bottom switcher has `←`/`→` buttons, the variant label (`A — Document column + grouped ledger`, `B — Split summary + category panels`, `C — Category cards + two-column body`), a `PROTOTYPE` tag, and a scenario `<select>` (`Overview`, `Draft Session`, `Empty Project`, `Project pane`). Left/Right arrow keys cycle variants unless an input, textarea, select, or contenteditable is focused; keys pressed inside the variant iframe are forwarded to the host.

## Files

- `index.html` — host page: iframe plus floating bottom-center switcher and URL/scenario wiring.
- `variant-a.html` — **A — Document column + grouped ledger.** Centered 760px document column: identity header → `Categories` compact vertical five-row ledger → `Project TLDR` → `Project Note` → `Repositories`. Sidebar has flat Category headings with count and rows; `Other` appears at the bottom only when it has Sessions. Draft Session Category chip sits in the Draft Session header next to the title.
- `variant-b.html` — **B — Split summary + category panels.** Narrow 270px left summary column (identity, branch, directory, TLDR, Note) and wide right workspace with five stacked Category panels plus `Repositories`. Sidebar has collapsible Category group headers (chevron, all five headings always visible) and `Other` always visible with `No uncategorised Sessions` when empty. Draft Session Category chip sits in the metadata row alongside `Project` and `Working Directory`.
- `variant-c.html` — **C — Category cards + two-column body.** Full-width overview with an identity header strip, a responsive grid of five Category cards, then a two-column body (TLDR + Note left, Repositories right). Sidebar has compact pill-like Category headers with count badges, nested Sessions, and `Other` at the bottom with the muted sublabel `Uncategorised`. Draft Session Category chip sits in a composer top bar above the prompt textarea.

All variants share the same in-memory sample Project data (Project `Pocock workflow in Projects`, branch `feat/coral-oslo-lynx`, directory `/home/nicholas/workspace`), the same fixed Categories (`Explore`, `Prototype`, `Spec`, `Implement`, `Retro`), the same default skill prompts (`/skill:grill-with-docs`, `/skill:prototype`, `/skill:to-spec`, `/skill:implement-spec`, `/skill:retro`), and the same nine seed Sessions across the five Categories plus `Other`.

## Interactions

- **Overview:** shows five Categories in order with name, Session count, latest activity, derived `Current` highlight (Category of the most recently active Session; only one, none when there are zero Sessions), and a `Start <Category> Session` button. Project Note is a textarea editable in memory.
- **Spawn → Draft Session:** clicking a spawn control opens an unsent `Draft Session` full-page composer in the main pane (no session header/tab bar). Header has `Draft Session` left and `Cancel` right. Locked `Project` and `Working Directory` chips show the Project and `/home/nicholas/workspace`. A Category chip opens a `Change Category` menu of the five Categories; changing it updates the tag and updates the pre-filled prompt to `/skill:<new-skill>` only if the prompt is still the untouched default. The prompt is editable; `Send` is disabled only while the prompt is empty/whitespace. `Cancel` returns to the overview without creating a Session. `Send` creates an in-memory Session under the chosen Category (title = trimmed prompt text), focuses it, updates count/latest/`Current`, and puts it at the top of its Sidebar group. Editing the prompt to name another skill never changes the chosen Category tag.
- **Sidebar:** all five Category headings plus `Other`; empty Categories show muted `No Sessions yet` (B also collapsible, C pill headers). Each Session row shows truncated title + relative time; clicking focuses the Session (session header + `Project | Terminal | Questions | Artifacts | Sandboxes` tab bar with `Project` active). Each row has a `⋯` menu headed `Move to Category` listing `Explore`, `Prototype`, `Spec`, `Implement`, `Retro`, `Other`, with a check on the current value. Choosing moves the Session in memory and updates overview counts, latest activity, and `Current`. Menu closes on outside click or Escape; sidebar scroll/resize also closes it.
- **Identity branch copy:** `Copy` copies `feat/coral-oslo-lynx` and flashes `Copied` for ~1.2s.
- **Scenarios:** `overview` focuses the Prototype seed Session with the Project tab active; `spawn` opens Draft Session pre-filled for `Explore` (`/skill:grill-with-docs`); `empty` has zero Sessions everywhere (spawn still works and creates the first Session); `mainpane` has Project selected with no focused Session, so the overview fills the main pane without session header/tab bar.

## Known limits

- Throwaway prototype: in-memory state only; reload or changing variant/scenario resets everything.
- No real backend, no real Session creation/Sandbox start, no persistence. `Send` only adds a local Session; `Start a Sandbox now` toggles visually.
- Timestamps are static relative strings; newly sent Sessions show `Just now`.
- Titlebar window controls, rail `+`/archive icon, and non-Project tabs are decoration only.
- `Current` is derived from the five fixed Categories only; an `Other` Session is never `Current`.
- `Project Note` edits survive in-memory navigation within the current scenario but reset on reload.
- No external assets, fonts, or build step; desktop-sized layout (best around 1100px wide and up).

## Proposed interactions (for review)

Exact labels/copy used in the prototype:

- Sections/headings: `Categories`, `Project TLDR`, `Project Note`, `Repositories`, `Sessions`.
- Overview: `Start Explore Session`, `Start Prototype Session`, `Start Spec Session`, `Start Implement Session`, `Start Retro Session`; dates `35m ago`, `4h ago`, `Yesterday`, `1d ago`, `2d ago`, `3d ago`, `5d ago`, `6d ago`, `2w ago`, `Just now`; empty latest `No Sessions yet`; count copy `3 Sessions`, `1 Session`, `0 Sessions`; `Current` pill.
- Identity: branch pill `feat/coral-oslo-lynx`, `Copy` → `Copied`, directory `/home/nicholas/workspace`.
- Repositories: `pocockpit`, `Draft`, `Pull Request #149`; `workspace`, `feat/coral-oslo-lynx`, `No Pull Request`.
- Draft Session: `Draft Session`, `Cancel`, `Send`; chips `Project` / `Pocock workflow in Projects` and `Working Directory` / `/home/nicholas/workspace`; Category chip `Category` / `<Category>` / `Change`; category menu heading `Change Category`; hint `Pre-filled with the <Category> skill. Edit before sending.`; Sandbox row `Start a Sandbox now` / `Starts a Harness Sandbox immediately and links it when you send.`; placeholder `Describe what pi should do…`.
- Sidebar: `⋯` row menu headed `Move to Category` with `Explore`, `Prototype`, `Spec`, `Implement`, `Retro`, `Other`; empty Category `No Sessions yet`; B `Other` empty `No uncategorised Sessions`; C `Other` sublabel `Uncategorised`.
- Tabs: `Project`, `Terminal`, `Questions`, `Artifacts`, `Sandboxes`.

Open look questions for the human:

1. Which overview structure wins: A document column + ledger, B split summary + panels, or C Category cards + two-column body?
2. Where should the Draft Session Category tag live: header (A), metadata row (B), or composer top bar (C)?
3. Which Sidebar treatment: flat headings (A), collapsible headings (B), or pill headers with `Uncategorised` sublabel (C)?
4. `Other` placement/empty-state: hidden when empty (A), always visible with `No uncategorised Sessions` (B), or always visible with `Uncategorised` sublabel (C)? Which empty copy do you prefer?
5. Should empty Categories stay visible with `No Sessions yet` (current) or collapse to a count only (like B collapsed)?
6. Is `Current` correctly derived only from the five fixed Categories, excluding `Other`?
7. Confirm new Session title = trimmed prompt text (e.g. `/skill:prototype`) vs a friendlier derived title / `New <Category> Session`.
8. Keep the existing New Session sandbox opt-in copy (`Start a Sandbox now` / subline), or rename it for Categories v1?
9. How strong should the `Current` highlight be (A row tint + left bar, B panel tint + left bar, C accent border + tint)?
10. Should `Change` in the Category chip be a separate button or is the whole chip clickable (current: whole chip button with `Change` text)?
