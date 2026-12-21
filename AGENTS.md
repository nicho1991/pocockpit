# Agent Instructions

The parent context is kept deliberately small. The parent routes, decides, and integrates; subagents do the reading, prototyping, implementation, and review.

## Delegation

- **Delegate substantive work to subagents.** Research, prototypes and visual explorations, codebase reading, implementation, and review all run in subagents (`scout`, `planner`, `implementer`, `spec-reviewer`, `standards-reviewer`). Prototypes run in a child so the parent stays free while they are built.
- **Keep the parent tiny.** The parent does not read whole files or trees; get compressed findings with file paths and line ranges from a `scout`.
- **Keep exploratory work out of the parent.** Electron probes, screenshots, test loops, and log chasing happen in a subagent; the parent receives the outcome.
- **One writer per working tree.** Run `implementer` one at a time; parallelize read-only agents freely.
- **Write self-contained briefs.** Children start cold: goal, cwd, constraints, acceptance criteria, validation, and desired output.
- **Time-box every child.** Give ~20 min and require finish/report before 30 min; tell it to stop once acceptance criteria are green and to commit WIP or write a concise status file before timeout. Split large work before dispatch and avoid open-ended probing.
- **Recover before retrying.** On timeout inspect the child's report and uncommitted changes before any retry, never discard partial work, and name one recovery owner for the rest.
- **Bound parent diagnostics.** Cap direct diagnostic reads in the parent and require compressed decision briefs from scouts; do not read raw dumps into the parent context. See `../docs/agents/delegation.md`.
- **Ask for concise outputs.** Conclusions and file paths, not dumps.

## Git flow

- Before creating a branch or worktree for a ticket, run the pre-flight acceptance check against the integration branch (see `../docs/agents/issue-tracker.md`). If every acceptance criterion is already satisfied, close the ticket with commands/evidence and skip the branch and merger; treat a verified no-op as completed, not blocked.
- Never commit to or push `master` directly; local hooks block it (`npm run install-hooks` installs them from `scripts/git-hooks/`; the human may deliberately bypass with `--no-verify`). Work on a feature branch and open a pull request.
- Before opening a pull request, run one review pass over the change via a subagent (`spec-reviewer` or `standards-reviewer`, or the `code-review` skill) and record the result in the PR body.
- Never merge a pull request or enable auto-merge unless the user explicitly tells you to merge it. Opening the PR ends the task: report its URL and stop. This applies however small the change.
- Merge only when the user asks for that specific merge.

## Domain and decisions

Read `GLOSSARY.md` before naming domain concepts and `docs/adr/` before changing architecture or stack. Both are created lazily (see `../docs/agents/domain.md`); proceed silently if absent.

## Architecture

Build outputs, the dev server, desktop install, and the renderer/preload/main bridge boundary: `docs/agents/architecture.md`.

## Live desktop handoff

Never take over the user's live desktop without explicit handoff. Before any live GUI test on the user's display that launches a visible window, moves or clicks the pointer, types, launches helper apps or extra windows, steals focus, or takes screenshots, ask the user for permission, state the commands and actions you will run, and wait for an explicit go-ahead. Until then, run only headless work: `npm run check`, `npm run build`, `npm install`, and static checks.

`npm start` and `electron-vite dev` open a real window on the user's display, and `--rendererOnly` still launches Electron in electron-vite 6. Do not assume the live display is yours to use, and do not treat headless or synthetic checks as proof of real input handling. Isolated-display testing (Xvfb/nested display) is only an optional future spike, out of scope here.

## UI verification

Automated tests live in `tests/` and run via `npm test`, which is part of `npm run check`; they cover the pure modules and the desktop install/uninstall scripts, and there is still no smoke script. Window, terminal, input, bridge and desktop install/uninstall changes also require the manual acceptance checklist in `docs/agents/verification.md` before the PR opens, once the user has explicitly handed over the desktop; apply it identically to `npm start` and the installed desktop entry. Put commands/results, a screenshot or GIF for visible UI, and known platform limits in the PR using `.github/PULL_REQUEST_TEMPLATE.md`. If the user has not handed over the desktop, do not run live checks: ask for handoff and record the missing live verification as a known limit rather than claiming it passed. Pi 1.10.0 key bindings and keyboard-protocol quirks: `docs/agents/pi-terminal-notes.md`.

## Code comments

- Default to self-explanatory code: convey intent through names, types, and structure, not narration.
- Reserve comments for genuinely non-obvious constraints (platform, Wayland, Electron, or security), as at most one-line notes.
- Reviewers must flag narrative, code-restating, or compensating comments as findings.

## Agent skills

### Issue tracker

Issues and the wayfinder map live in GitHub Issues on `nicho1991/pocockpit`, managed with the `gh` CLI. See `../docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `../docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `../docs/agents/domain.md`.

## Workspace hygiene

- Keep everything inside the repo directory. Never create sibling directories in `$HOME`.
- Git worktrees for throwaway work (prototypes, research branches) live under `.worktrees/<name>/` inside this repo (gitignored via `.worktrees/`), never at `~/pocockpit-*`.
- One writer per working tree; keep throwaway work on its branch and never merge it unasked.
