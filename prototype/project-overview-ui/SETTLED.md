# Settled interactions — Project Overview and New Project prototype

Question: What should the Project **Overview** and the **New Project** flow look like, in particular how per-repo Project Branch PRs are displayed?

## Settled interactions

- States: Project Session focused with the **Project** tab active (Project Overview); **Project selected in the rail with no focused Session** (Project Overview in the main pane); **Ungrouped Session** (no Project tab); **New Project** full page; **Project Overview with a branch-name conflict** (repo discovered later already has the Project Branch name). The prototype shell omits the app Sidebar because it is existing UI outside this feature; the 56px project rail, titlebar and main pane are kept.
- Enums: PR statuses shown on repo-grouped cards — `Draft`, `Ready`, `Merged` (merged/closed muted), plus repo `Conflict` state. Project Session tab order — `Project | Terminal | Questions | Artifacts | Sandboxes`; Ungrouped tab order — `Terminal | Questions | Artifacts | Sandboxes`.
- Labels: Project page heading is the **Project name** alone (no uppercase `PROJECT` eyebrow); overview sections `Project Note` then `Repositories`; New Project page header `New Project` with `Cancel` on the right (no Back button), form labels `Name`, `Directory`, `Branch`, `Note (optional)`, primary action `Create Project`, branch action `↻ Reroll`, directory action `Choose Directory…`; no "replaces the old Notes tab" copy in the Project Note section; no New Project button inside the Project Overview (rail `+` is the entry point).
- Action × state matrix:
  - Project rail `+` → opens the New Project full page in the main pane everywhere.
  - Project rail avatar → Project selected, no focused Session → Project Overview in the main pane (no session header/tab bar).
  - Focused Project Session → session header + tab bar with Project first; Project tab renders the Project Overview.
  - Focused Ungrouped Session → tab bar without Project (and without Notes).
  - New Project `Cancel` → returns to the previous overview; `Create Project` with valid name → returns to the overview with the new Project name in memory; empty name shows `Enter a Project name.`.
  - `Reroll` cycles generated Project Branch names; `Choose Directory…` cycles the demo Project Directory presets and updates the repos-found hint.
  - Project Note is editable in place on the Project Overview; Repositories sit below Project Note.
  - Repository PR cards are grouped by repo, open first, merged/closed muted; a later-discovered repo with the branch name already present renders a conflict card (no branch created, no PR).
- Exact copy: `New Project`; `Create a Project from a local directory.`; `Cancel`; `Name`; `Directory`; `Choose Directory…`; `Repos found: …`; `Branch`; `↻ Reroll`; `Same name in every repo this Project touches; created in each repo when work first starts.`; `Note (optional)`; `Create Project`; `Enter a Project name.`; `Project Note`; `Editable`; `Repositories`; `Project Directory`; `Copy`; PR status badges `Draft`, `Ready`, `Merged`, `Conflict`; conflict copy `Branch feat/teal-kyoto-otter already exists in this repo.` / `The Project Branch was not created in desktop_timer and no Pull Request exists here. Rename or delete the existing branch, then retry.`; `Pull Request #<n>`; `Updated <relative time>`.
- Chosen variant: **A — Document column** (single centered document column; order: Project name + branch/directory header → Project Note → Repositories), refined with the user's feedback: Sessions removed from the overview (Sidebar is the only Sessions surface), New Project is a full main-pane page with the title left and Cancel right (New Session design language, not a modal/sheet), no PROJECT eyebrow, field labels without redundant Project prefix, no "replaces the old Notes tab" copy, Repositories moved under Project Note, and no New Project button inside the Project Overview. Bits kept from the other variants' concepts were folded into A per this feedback.
- Prototype: `prototype/project-overview-ui @ a11fa09a53124eb1f7eadbbe65347a9943d5a0fe`

Sidebar note: the prototype intentionally does not render the app Sidebar (Sessions list); Sessions remain in the app's existing Sidebar and are not part of the Project Overview.
