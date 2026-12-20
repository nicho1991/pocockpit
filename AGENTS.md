# AGENTS.md

## Agent skills

### Issue tracker

Issues and the wayfinder map live in GitHub Issues on `nicho1991/pocockpit`, managed with the `gh` CLI. See `../../../workspace/docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `../../../workspace/docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: `GLOSSARY.md` + `docs/adr/` at the repo root. See `../../../workspace/docs/agents/domain.md`.

## Workspace hygiene

- Keep everything inside the repo directory. Never create sibling directories in `$HOME`.
- Git worktrees for throwaway work (prototypes, research branches) live under `.worktrees/<name>/` inside this repo (gitignored via `.worktrees/`), never at `~/pocockpit-*`.
- One writer per working tree; keep throwaway work on its branch and never merge it unasked.
