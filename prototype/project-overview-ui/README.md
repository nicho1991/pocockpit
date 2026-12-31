# Pocockpit — Project Overview UI prototype (throwaway)

Static, dependency-free HTML prototype answering: **What should the Pocockpit Project Overview and New Project page look like — in particular how per-repo Project Branch PRs are displayed?**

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
- `variant-a.html` — **A — Document column**: centered scrolling document column (max 760px): identity header + mono branch pill with copy, vertically stacked per-repo PR cards, always-visible editable Project Note. Creation is a full main-pane New Project page in the same document-column style with stacked fields and Cancel/Create footer.
- `variant-b.html` — **B — Split summary + repo list**: narrow left summary column (name, large mono branch + copy, directory, editable Project Note) and wide right workspace of repo PR rows grouped Open first, merged/closed muted at the bottom. Creation is a full main-pane New Project page with the generated branch as a hero row with Reroll.
- `variant-c.html` — **C — Branch hero + repo board**: full-width hero strip (name, directory, branch, actions), responsive repo card grid, Project Note card at the bottom. Creation is a full main-pane New Project page (Back/Cancel + Create Project).

Sessions are not shown in any Project Overview variant; the left session list rail is the only Sessions surface.

## Scenarios (`?screen=`)

- `overview` — Project session focused, Project tab active, normal repos.
- `create` — full-page New Project view in the main pane (Back/Cancel + New Project title; no modal or sheet in any variant).
- `conflict` — overview plus late-discovered `desktop_timer`, which already has `feat/teal-kyoto-otter`; shows a Conflict card (no PR, branch not created there).
- `mainpane` — Project selected in the rail with no focused Session; Project Overview fills the main pane with no session header or tab bar.
- `ungrouped` — Ungrouped session focused: tab bar `Terminal | Questions | Artifacts | Sandboxes` (no Project tab), Terminal placeholder active; the Project rail avatar stays visible.

## In-page interactions

- Rail project avatar → Project selected, no focused Session; rail `+` and overview "New Project" → full-page New Project view.
- Session rows in the sidebar focus that Session; Ungrouped row opens the ungrouped state.
- Tabs are clickable: Project shows Project Overview; Terminal / Questions / Artifacts / Sandboxes show minimal placeholders.
- Creation: name validation ("Enter a Project name."), Choose Directory cycles 2 demo presets, Reroll cycles 4 generated branch names, Cancel/Back returns to the previous view, Create Project creates in memory and returns to the overview.
- Project Note is editable in memory; branch Copy shows a "Copied" flash.
- Esc closes the full-page New Project view.

## Known prototype limits

- All data is in-memory; creating a Project only applies the name and note and resets the demo repo/PR data.
- Directory presets and branch reroll are demo-only; they do not rebind repo cards or PR heads.
- Window controls, pencil/ellipsis, archived-projects, and PR link labels are shell decoration, not wired.
- Arrow-key variant cycling inside the iframe relies on same-origin `contentDocument` (works via the local HTTP server, not guaranteed on `file://`).
