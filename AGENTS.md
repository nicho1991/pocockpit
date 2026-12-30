# Agent Instructions

The parent context is kept deliberately small. The parent routes, decides, and integrates; subagents do the reading, prototyping, implementation, and review.

## Delegation

- **Delegate substantive work to subagents.** Research, prototypes and visual explorations, codebase reading, implementation, and review all run in subagents (`scout`, `planner`, `implementer`, `spec-reviewer`, `standards-reviewer`). Prototypes run in a child so the parent stays free while they are built.
- **Keep the parent tiny.** The parent does not read whole files or trees; get compressed findings with file paths and line ranges from a `scout`.
- **Keep exploratory work out of the parent.** Electron probes, screenshots, test loops, and log chasing happen in a subagent; the parent receives the outcome.
- **One writer per working tree.** Run `implementer` one at a time; parallelize read-only agents freely.
- **Write self-contained briefs.** Children start cold: goal, cwd, constraints, acceptance criteria, validation, and desired output.
- **Keep prototype workers out of the source.** A prototype worker writes from its brief only and never reads repository source; one worker builds the general prototype, then refinement workers tweak the built variant.
- **Time-box every child.** Give ~20 min and require finish/report before 30 min; tell it to stop once acceptance criteria are green and to commit WIP or write a concise status file before timeout. Split large work before dispatch and avoid open-ended probing.
- **Recover before retrying.** On timeout inspect the child's report and uncommitted changes before any retry, never discard partial work, and name one recovery owner for the rest.
- **Bound parent diagnostics.** Cap direct diagnostic reads in the parent and require compressed decision briefs from scouts; do not read raw dumps into the parent context. See `../docs/agents/delegation.md`.
- **Ask for concise outputs.** Conclusions and file paths, not dumps.

## Git flow

- Before creating a branch or worktree for a ticket, run the pre-flight acceptance check against the integration branch (see `../docs/agents/issue-tracker.md`). If every acceptance criterion is already satisfied, close the ticket with commands/evidence and skip the branch and merger; treat a verified no-op as completed, not blocked.
- Never commit to or push `master` directly; local hooks block it (`npm run install-hooks` installs them from `scripts/git-hooks/`; the human may deliberately bypass with `--no-verify`). Work on a feature branch and open a pull request.
- **One feature branch and one PR per repo per piece of work**, following `../AGENTS.md` § Pull requests (canonical copy in the workspace repo; standalone clones see `nicho1991/workspace`): keep a repo's whole change on one feature branch instead of opening per-ticket PRs to `master`.
- **Several reviewed slices in this repo for one project:** cut one `feat/<project-slug>` integration branch and base each slice PR on it; open the single project PR from the integration branch to `master` when the project is complete. When the user grants permission to merge slice PRs after review, record the grant on the parent issue (which slice PRs are in scope and which integration branch they target) and merge them only into the integration branch, one reviewed PR at a time; a grant to merge slices never extends to merging into `master`.
- Before opening a pull request, run one review pass over the change via a subagent (`spec-reviewer` or `standards-reviewer`, or the `code-review` skill) and record the result in the PR body.
- Never merge a pull request or enable auto-merge unless the user explicitly asks for that specific merge. Opening the PR ends the task: report its URL and stop. This applies however small the change.

## Domain and decisions

Read `GLOSSARY.md` before naming domain concepts and `docs/adr/` before changing architecture or stack. Both are created lazily (see `../docs/agents/domain.md`); proceed silently if absent.

## Architecture

Build outputs, the dev server, desktop install, and the renderer/preload/main bridge boundary: `docs/agents/architecture.md`. Verified pi and pi-subagents runtime seams behind the Sandbox agent tools (stable `<sandbox>` prompt section, per-Session tool registration, subagent allowlist overlay, child snapshot chain, env scrubbing): `docs/agents/pi-runtime-seams.md`.

## Live desktop testing

Live GUI, input-injection, and install checks use the KDE Sandbox by default (`tools/kde-sandbox/kde-harness`). Shared rules: `../docs/agents/live-desktop-testing.md` and `docs/agents/kde-sandbox.md`. The Sandbox runs a Nested Desktop with the Plasma panel/tray, so the host desktop, host config, and host input devices are never touched. The toolset's clean Fedora 43 KDE desktop proof lives in `tools/kde-sandbox/proofs/kde-desktop.py`; the Sandbox Python unit tests are `npm run test:sandbox`. Stop every Sandbox you started when the run or task is done (`./tools/kde-sandbox/kde-harness stop --name <slug>`). Nested Sandboxes cannot run inside a Sandbox (rootless Podman and `/dev/dri/renderD128` do not nest): prove Pocockpit's own Sandbox UI and agent tools with the mock fixtures in `tools/kde-sandbox/proofs/sandbox-ui-mock/README.md`, per `docs/agents/kde-sandbox.md`.

Host desktop is fallback only: for host-specific or OS-level claims the Sandbox cannot prove (e.g. SDDM/login, logind seats, portals, systemd user services, kernel/driver), or when the Sandbox cannot run (missing rootless Podman or `/dev/dri/renderD128`). It still requires explicit user handoff and the host safety rules in `../docs/agents/live-desktop-testing.md`: before any live GUI test on the user's display that launches a visible window, moves or clicks the pointer, types, launches helper apps or extra windows, steals focus, or takes screenshots, ask the user for permission, state the commands and actions you will run, and wait for an explicit go-ahead. Until then, run only headless work: `npm run check`, `npm run build`, `npm install`, and static checks.

`npm start` and `electron-vite dev` open a real window on the user's display, and `--rendererOnly` still launches Electron in electron-vite 6. Do not assume the live display is yours to use, and do not treat headless or synthetic checks as proof of real input handling. There is still no smoke script; use the Sandbox/harness for real input and install checks where applicable, and host fallback only after handoff.

## UI verification

Automated JS/TS tests live in `tests/` and run via `npm test`, and Sandbox Python tests live in `tools/kde-sandbox/tests/` and run via `npm run test:sandbox`; both are part of `npm run check`. The JS/TS tests cover the pure modules and the desktop install/uninstall scripts, and there is still no smoke script. Window, terminal, input, bridge and desktop install/uninstall changes require real-input proof before the PR opens per `../docs/agents/proof-and-review.md`, using the KDE Sandbox by default. Apply the manual acceptance checklist in `docs/agents/verification.md` identically to `npm start` and the installed desktop entry, and show real interaction/state (for example the running terminal with typed input/response plus panel/dock/tray where relevant) with exact commands/results, a screenshot or GIF showing the interaction and environment, any manifest/transcript/limits, and known platform limits in the PR using `.github/PULL_REQUEST_TEMPLATE.md`. Weak proof (idle state, text-file wall, marker-dominated frame, or missing desktop chrome) blocks the PR; do not claim live verification without real proof. Prefer a small number of short click-through recordings that show the states changing over an image wall of per-step screenshots (`../docs/agents/proof-and-review.md`). Assert UI state as text wherever possible (app `state.json`, mock log, `sandbox_windows`, accessible text) and read a screenshot only for what text cannot show. A recording runs on wall-clock time including the seconds between your tool calls, so drive a multi-step clip from one host-side bash command that chains `./tools/kde-sandbox/kde-harness click/type/key/sleep` calls rather than one tool call per click (`docs/agents/kde-sandbox.md`); `sandbox_run` executes inside the container, where the Harness is not installed. Briefs and reviews cover every user journey from the spec, including exit/removal, and must restate the ask-first handoff rule for host-desktop fallback. If live verification cannot run (Sandbox unavailable and no host handoff), record the missing live verification as a known limit rather than claiming it passed. Pi 1.10.0 key bindings and keyboard-protocol quirks: `docs/agents/pi-terminal-notes.md`.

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
