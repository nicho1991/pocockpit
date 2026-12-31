# Pocockpit — Project Overview UI prototype (throwaway)

Static, dependency-free HTML prototype answering: **What should the Pocockpit Project Creation Dialog and Project Overview look like — in particular how per-repo Project Branch PRs are displayed?**

Do not ship this; it is a disposable design probe with in-memory sample data only. No external assets, fonts, or build step.

## Run

```sh
cd prototype/project-overview-ui
python3 -m http.server 8000
# open http://localhost:8000/
```

Host URLs: `?variant=a|b|c&screen=overview|create|conflict|mainpane|ungrouped` (defaults: `a`, `overview`). The floating bottom-center pill switches variants (buttons or ←/→ keys) and scenarios.

## Files

- `index.html` — host page with iframe + floating variant/scenario switcher.
- `variant-a.html` — **A — Document column**: centered scrolling document column (max 760px): identity header + mono branch pill with copy, compact Sessions list, vertically stacked per-repo PR cards, always-visible editable Project Note. Creation is a centered modal (~480px) with stacked fields and Cancel/Create footer.
- `variant-b.html` — **B — Split summary + sheet**: narrow left summary column (name, large mono branch + copy, directory, editable Project Note, compact Sessions nav) and wide right workspace of repo PR rows grouped Open first, merged/closed muted at the bottom. Creation is a right-side slide-over sheet (~460px) with the generated branch as a hero row with Reroll.
- `variant-c.html` — **C — Branch hero + repo board**: full-width hero strip (name, directory, branch, actions), responsive repo card grid, Sessions cards row, Project Note card at the bottom. Creation is a full-pane inline Create Project page in the main pane (Back/Cancel + Create Project).

## Scenarios (`?screen=`)

- `overview` — Project session focused, Project tab active, normal repos.
- `create` — creation UI open (modal in A, slide-over sheet in B, inline main-pane page in C).
- `conflict` — overview plus late-discovered `desktop_timer`, which already has `feat/teal-kyoto-otter`; shows a Conflict card (no PR, branch not created there).
- `mainpane` — Project selected in the rail with no focused Session; Project Overview fills the main pane with no session header or tab bar.
- `ungrouped` — Ungrouped session focused: tab bar `Terminal | Questions | Artifacts | Sandboxes` (no Project tab), Terminal placeholder active; the Project rail avatar stays visible.

## In-page interactions

- Rail project avatar → Project selected, no focused Session; rail `+` and overview "New Project" → creation UI.
- Session rows (sidebar and overview) focus that Session; Ungrouped row opens the ungrouped state.
- Tabs are clickable: Project shows Project Overview; Terminal / Questions / Artifacts / Sandboxes show minimal placeholders.
- Creation: name validation ("Enter a Project name."), Choose Directory cycles 2 demo presets, Reroll cycles 4 generated branch names, Cancel closes to the previous view, Create Project closes and renames the Project in memory.
- Project Note is editable in memory; branch Copy shows a "Copied" flash.
- Esc closes the A/B creation overlay.

## Known prototype limits

- All data is in-memory; creating a Project only applies the name and note and resets the demo repo/PR data.
- Directory presets and branch reroll are demo-only; they do not rebind repo cards or PR heads.
- Window controls, pencil/ellipsis, archived-projects, and PR link labels are shell decoration, not wired.
- Arrow-key variant cycling inside the iframe relies on same-origin `contentDocument` (works via the local HTTP server, not guaranteed on `file://`).
