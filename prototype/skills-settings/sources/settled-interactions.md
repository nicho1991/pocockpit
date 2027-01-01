# Proof — Settings → Skills

Question: What should the Skills section of the Settings dialog look like?

## Settled interactions

- States: no sources configured; add-source form; configured source up to date (with updated notice); update available; update conflict (aborted, previous skills still active); All installed skills view; selected source detail view.
- Enums: source status (`ready` / `update` / `conflict`); installed-skill origin (`managed` / `user` / `package` / `project`); demo states (`empty`, `add`, `ready`, `update`, `conflict`).
- Labels: Add source; Check for updates; Update; Remove; Open in Session; Dismiss; All installed skills; Sources; Managed; Other user skills; Package skills; Project skills; Up to date; Update available; Update blocked.
- Action × state matrix: `ready` → Check for updates, Remove, Add source; `update` → Update, Check for updates, Remove, Add source; `conflict` → Open in Session, Dismiss, Check for updates, Remove; `add` → Add source, Cancel; no sources → Add source. Push to origin is intentionally absent in every state (done outside the app with git).
- Exact copy: `No skill sources yet.`; update notice: `Updated 2 min ago — new Sessions use these skills; running Sessions need /reload.`; conflict heading: `Update stopped — 2 conflicting files`; conflict body: `Your previous skills are still active. Upstream changed files you have customized:` (followed by the conflicting file paths); conflict actions: `Open in Session`, `Dismiss`; form hint: `Pocockpit clones the repo into its app data and links its skills into ~/.agents/skills. Uses your existing git credentials; failures show git’s error message.`
- Chosen variant: B (Master–detail) — refined round 2: sources + All installed on the left, selected source or full grouped skill list on the right; Check for updates lives on the source detail; Push removed.
- Prototype: prototype/skills-settings @ 38fe2b0 (full variant set in `index.html`, switchable with `?variant=A|B|C`; review URL default was `?variant=B&state=ready`)
