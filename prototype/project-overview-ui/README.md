# Pocockpit — Project Overview UI prototype (throwaway)

Static, dependency-free HTML prototype answering: **What should the Pocockpit Project Overview and New Project page look like — in particular how per-repo Project Branch PRs are displayed?**

Do not ship this; it is a disposable design probe with in-memory sample data only. No external assets, fonts, or build step.

## Run

```sh
cd prototype/project-overview-ui
python3 -m http.server 8000
# open http://localhost:8000/
```

Host URLs: `?variant=a|b|c&screen=overview|create|newsession|conflict|mainpane|ungrouped` (defaults: `a`, `overview`). The floating bottom-center pill switches variants (buttons or ←/→ keys) and scenarios.

## Files

- `index.html` — host page with iframe + floating variant/scenario switcher.
- `variant-a.html` — **A — Document column**: centered scrolling document column (max 760px): identity header + mono branch pill with copy, then always-visible editable Project Note, then vertically stacked per-repo PR cards. Creation is a full main-pane New Project page in the same document-column style with stacked fields, title left / Cancel right in the header, and a Create Project footer.
- `variant-b.html` — **B — Split summary + repo list**: narrow left summary column (name, large mono branch + copy, directory) and wide right workspace with editable Project Note above repo PR rows grouped Open first, merged/closed muted at the bottom. Creation is a full main-pane New Project page with the generated branch as a hero row with Reroll, title left / Cancel right in the header, and a Create Project footer.
- `variant-c.html` — **C — Branch hero + repo board**: full-width hero strip (name, directory, branch), Project Note card, then a responsive repo card grid. Creation is a full main-pane New Project page with title left / Cancel right in the header and a Create Project footer.

The prototype shell omits the app Sidebar (the session list); it keeps the titlebar, the 56px project rail (Project avatar, + New Project, archived projects), and the main pane. Sessions are not shown inside any Project Overview variant.

## Scenarios (`?screen=`)

- `overview` — Project session focused, Project tab active, normal repos.
- `create` — full-page New Project view in the main pane (New Project title left + Cancel right in the header, Create Project in the footer; no back button, modal, or sheet in any variant).
- `newsession` — existing app New Session page (`Draft Session`): full-page composer in the main pane directly under the titlebar + project rail, with no session header, tab bar, sidebar, modal or backdrop. Same content in all three variants: Draft Session header with Cancel, Project picker + clear, Working Directory chip, prompt composer with Send, and the Sandbox opt-in row.
- `conflict` — overview plus late-discovered `desktop_timer`, which already has `feat/teal-kyoto-otter`; shows a Conflict card (no PR, branch not created there).
- `mainpane` — Project selected in the rail with no focused Session; Project Overview fills the main pane with no session header or tab bar.
- `ungrouped` — Ungrouped session focused: tab bar `Terminal | Questions | Artifacts | Sandboxes` (no Project tab), Terminal placeholder active; the Project rail avatar stays visible.

## In-page interactions

- Rail project avatar → Project selected, no focused Session (`mainpane`); rail `+` is the only entry point to the full-page New Project view.
- Focused-Session, conflict, and ungrouped states are demo scenarios reached through the host scenario switcher (`?screen=`).
- Tabs are clickable: Project shows Project Overview; Terminal / Questions / Artifacts / Sandboxes show minimal placeholders.
- Creation: name validation ("Enter a Project name."), Choose Directory cycles 2 demo presets, Reroll cycles 4 generated branch names, header Cancel returns to the overview, Create Project creates in memory and returns to the overview.
- Project Note is editable in memory; branch Copy shows a "Copied" flash.
- Esc closes the full-page New Project view.
- New Session page: typing a prompt enables `Send` (empty keeps it disabled); the Project picker cycles `Payout reconciliation` ↔ `No Project` and the `×` clear button sets `No Project`. With a Project selected the Working Directory chip is locked to the Project Directory (`/home/nicholas/workspace/payout-reconciliation`) with no change affordance; with `No Project` the chip is choosable (`Choose a directory` / `Browse…`, then the path + `Change…`, cycling two demo directories). The Sandbox checkbox toggles visually; `Cancel` returns to the focused-Project overview. No backend or persistence.

## Known prototype limits

- All data is in-memory; creating a Project only applies the name and note and resets the demo repo/PR data.
- Directory presets and branch reroll are demo-only; they do not rebind repo cards or PR heads.
- Window controls, pencil/ellipsis, archived-projects, and PR link labels are shell decoration, not wired.
- Arrow-key variant cycling inside the iframe relies on same-origin `contentDocument` (works via the local HTTP server, not guaranteed on `file://`).
