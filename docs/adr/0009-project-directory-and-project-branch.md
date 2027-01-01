# Projects own a Project Directory and a Project Branch

**Projects** were Session groupings with no filesystem directory (the former ADR-0007, deleted), and agents were told only by prose to use one integration branch per Project per repo. Working from a workspace repo that contains every project's repos, the human wants Pocockpit to make each Project's directory and its dedicated branch explicit state, so agents reliably target every PR at the **Project Branch** and the human can find the **Project**'s PRs in one place.

**Decision**

- Every **Project** owns one required **Project Directory**, fixed at creation. Every **Session** in a **Project** has that directory as its **Working Directory**; Ungrouped **Sessions** still choose freely. Existing **Projects** start in a "set Project Directory" state, their existing **Sessions** keep their current **Working Directory** (grandfathered), and adding or moving a **Session** whose **Working Directory** differs from the **Project Directory** is refused.
- Every **Project** owns one **Project Branch** named with a generated random-word name of the form `feat/<color>-<city>-<animal>`, fixed at creation and rerollable only on the **New Project** page. Every repo the **Project** touches uses the same name, created lazily in the repo's worktree when work first starts there. Generation rerolls until the name matches no local or remote branch in any repo auto-discovered under the **Project Directory** and no other active **Project**'s **Project Branch**; a repo discovered later that already has the name is flagged as a conflict on the **Project Overview** and no branch is created there.
- Slice PRs target the **Project Branch**. Each repo's **Project Pull Request** (from the **Project Branch** to the default branch) is opened early as a Draft when the **Project Branch** is first pushed, and marked ready when the **Project**'s work is done.
- Pocockpit auto-discovers the **Project**'s repos from the **Project Directory** (the directory itself if it is a git repo, plus nested git repos one level down, skipping hidden directories, `.worktrees`, and `node_modules`) and finds PRs with head `<Project Branch>` via `gh`.
- The agent receives the **Project Directory** and **Project Branch** in its prompt and `current_project`/`all_projects` payloads.
- UI: the **New Project** page is a full main-pane page opened from the project rail `+` that picks name, **Project Directory**, generated **Project Branch** with reroll, and an optional **Project Note**; the **Project Overview** shows the identity header with name, **Project Directory**, and **Project Branch**, then the read-only **Project TLDR**, then the **Category** list (see ADR 0012), then the editable **Project Note**, then **Repositories** with per-repo **Project Pull Request** cards (open first, merged/closed muted) and conflict cards, with no **Sessions** section; the **Project TLDR** section sits directly between the identity header and the **Category** list, with its `TL;DR` heading outside a quiet inset band and no interactive controls, timestamp, badge, modal, or toast; it is the new first **Project Tab** (order `Project | Terminal | Questions | Artifacts | Sandboxes`), and the old Notes tab is retired into the **Project Overview**.

**Considered Options**

- Keep **Projects** independent of a directory (the former ADR-0007 approach): dropped, because the workspace-repo workflow is effectively 1:1 and a Project-owned directory lets the directory, the branch, and Sessions line up.
- Attach a default directory but let Sessions override it: rejected for v1; the lock keeps the branch query and agent context unambiguous.
- Derive the branch from the Project name (for example `feat/<project-slug>`) or use one branch in the workspace repo only: rejected; human names collide and multi-repo work needs a branch in each touched repo.
- Create the branch eagerly in every discovered repo at creation: rejected; projects touch only some nested repos, so creation is lazy per repo.
- Open the **Project Pull Request** only when the work is complete (the previous workspace rule): rejected; opening it as a Draft on first push makes it findable in the **Project Overview** immediately.
- Keep a separate Notes tab: rejected; the **Project Note** lives on the **Project Overview** and on the **New Project** page.

**Consequences**

- ADR-0007 is deleted; git history keeps it.
- Workspace docs (`AGENTS.md`, `docs/agents/`) use **Project Branch** / **Project Pull Request** and the early-Draft rule instead of "integration branch, opened when the project is complete".
- Legacy **Projects** need a "set Project Directory" step; existing mismatched **Sessions** stay grandfathered.
- PR discovery depends on `gh`; without it the **Project Overview** shows PRs as unavailable rather than failing.
