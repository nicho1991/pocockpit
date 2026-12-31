# Pocockpit — Project Timeline UI prototype (throwaway)

Static, dependency-free HTML prototype answering: **What should the Project Timeline and stage-oriented Sidebar look like on the Pocockpit Project Overview?**

Do not ship this; it is a disposable design probe with in-memory sample data only. No external assets, fonts, or build step.

## Run

```sh
cd prototype/project-timeline
python3 -m http.server 8000
# open http://localhost:8000/
```

Host URLs: `?variant=a|b|c&screen=active|explore|done|reentry|launcher|mainpane` (defaults: `a`, `active`). The floating bottom-center pill switches variants (buttons or ←/→ keys) and scenarios; the URL updates so a view is shareable.

## Files

- `index.html` — host page with iframe + floating variant/scenario switcher (PROTOTYPE tag, ←/→ buttons and arrow keys, variant label, scenario `<select>`), forwarding arrow keys from inside the iframe.
- `variant-a.html` — **A — Timeline strip + document**: centered document column (max 760px): identity header, then a horizontal 5-stage timeline strip per Round with compact status / evidence / work-item counts and the selected stage expanded inline (purpose, why-next, Stage Evidence, Stage Work Items, prompt or actions), then Project Note and Repositories.
- `variant-b.html` — **B — Vertical stage ledger**: wider document (max 880px) with a vertical timeline rail down the left for each Round — status dot, connector, evidence chips, work-item progress, active row expanded inline — then a two-column Project Note + Repositories body.
- `variant-c.html` — **C — Now-first + round history**: compact Round history strip (chips per Round, skipped marked), a prominent active-stage **Now** card (purpose, why-next, Stage Evidence, Stage Work Items, prompt or next action), an on-demand detail drawer when another stage chip is clicked, then Project Note and a two-column Repositories grid.

Every variant keeps the same app shell: titlebar, 56px Project rail, 240px Sidebar (stage-grouped Sessions per Round, plus a Side sessions bucket with Uncategorised marker), and main pane with Session header + tab bar (`Project | Terminal | Questions | Artifacts | Sandboxes`) when a Session is focused. Project Overview has no Sessions list; the Sidebar is the only Sessions surface. When no Session is focused (`mainpane`), the overview fills the main pane with no header or tab bar.

## Scenarios (`?screen=`, supported by all variants)

- `active` (default) — Round 1: Explore & decide completed, Prototype active with evidence (`prototype/project-timeline` explicit, Settled interactions pending, published artifact inferred with Confirm/Change). Next-stage action and Mark done visible; Sidebar groups Explore and Prototype Sessions plus Side sessions including an Uncategorised Legacy Session.
- `explore` — Explore & decide active with a linked Wayfinder map: Stage Work Items (`2 of 7 done`, `7 Wayfinder sessions pending`), evidence (handoff pending, ADR edit, inferred grilling issue, resolved Wayfinder issue), and the Explore launcher choice: **Grill with docs** (default) vs **Wayfinder** (mode).
- `done` — Prototype active with all three signals matched: prompt **“Stage looks done — start Spec & tickets?”** with matched evidence, Draft Session preview prefilled with `/skill:to-spec …`, and Confirm / Not yet / Mark done.
- `reentry` — Round 1 is read-only history (Explore completed, Prototype **Skipped**, Spec & tickets + Implement completed by a **Combined** Stage Session, Retro completed); Round 2 is current with Implement active (regression fix) and Retro upcoming. A re-entry box starts a new Round at an earlier stage; every read-only stage shows its history and can open a new Round. Rounds are separated in Timeline and Sidebar.
- `launcher` — Draft Session stage launcher open above the timeline: prefilled `/skill:prototype read /home/nicholas/.pi/agent/handoffs/pocock-workflow.md` plus carried context, Project and Working Directory locked, Send button, Cancel. Nothing is sent yet; the Sidebar shows Prototype with no Session yet.
- `mainpane` — Project selected in the rail with no focused Session: Project Overview fills the main pane without Session header or tab bar; Sidebar remains visible.

## In-page interactions (in-memory only)

- Tabs: `Project` (overview) active; `Terminal`, `Questions`, `Artifacts`, `Sandboxes` show minimal placeholders.
- Sidebar: click a Session to focus it (header title updates); click the rail Project avatar to clear focus (`mainpane` view). Hover/`⋯` opens **Move to stage…** with every stage and **Move to Side sessions**. Uncategorised Sessions show a **Set stage** button. Inferred Sessions show **Inferred · /skill:<skill>** with **Confirm** and **Change** (Change opens the stage menu).
- Timeline: click any stage node/chip to expand or select its detail (read-only history Rounds show evidence with no forward launcher, only “Start a new Round at …”).
- Stage Sessions: completed and active stages show direct Session links on the Timeline (Variant A: compact links under each stage node; Variant B: Session chips in each ledger row; all variants: a **Stage Sessions** list in the stage detail); clicking a link focuses that Session in the Sidebar and header.
- Stage actions: **Start <next stage> →** opens the launcher and closes the current active entry as completed; **Mark done** completes the active stage and activates the next (Reopen the completed stage while no later stage started); **Reopen <stage>** is available while no later stage has started; read-only / current completed stages offer **Start a new Round at <stage>**.
- Explore choice: **Grill with docs** or **Wayfinder** opens the launcher with the matching `/skill:` prompt.
- Completion prompt: **Confirm** marks the stage completed and opens the next-stage launcher prefilled as a Draft Session; **Not yet** hides the prompt for that entry (Mark done stays available); **Mark done** completes the stage.
- Launcher: Project and Working Directory are locked; the prompt textarea is editable and Send disables when empty; **Send** creates an in-memory Session under that stage and focuses it (for a re-entry launcher it creates the new Round and makes earlier Rounds read-only); **Cancel** closes the launcher.
- Evidence: inferred Stage Evidence shows **Inferred · reason** with **Confirm** and **Change** (Change picks another evidence signal for the stage).
- Project Note is editable in memory; branch **Copy** flashes “Copied”.
- Host switcher: ←/→ buttons and arrow keys cycle variants; scenario `<select>` changes screen; URL stays in sync.

## Known prototype limits

- All data is in-memory and reset on reload; Send creates a demo Session and adds a Round, with no backend or persistence.
- Tabs other than Project, sidebar collapse, rail `+` and archived-projects, window controls, and PR links are shell decoration.
- The prototype uses sample content only (“Pocock workflow in Projects”, `feat/coral-oslo-lynx`, PR #149); evidence details and timestamps are illustrative.
- Arrow-key cycling inside the iframe relies on same-origin `contentDocument` (works via the local HTTP server, not guaranteed on `file://`).
