# Skills settings prototype

**Question:** What should Pocockpit's **Settings → Skills** tab look like, and how do the two slash surfaces present **Commands** vs **Skills** and hide **disabled skills**?

## Variants

- **A · Stacked sections** — single full-width column; dense read-only commands table **first**, then dense bordered skill rows (name, source chip, description, invocation count, switch).
- **B · Master–detail** — 250px index with compact read-only command rows first, then compact skill rows (with switches), beside a detail card showing the selected skill's SKILL.md path, invocation breakdown, and full-width On/Off row, or the selected command's read-only detail.
- **C · Source cards** — summary strip then read-only command tiles grouped by type **first**, then one card per skill source (`User`, `Project · workspace`, `Project · deepco`) with pill On/Off switches.

## Scenes and URL keys

- `?variant=A|B|C` — Settings layout variant (default `A`; also cycled with the `◀` / `▶` buttons or ← / → keys outside form fields).
- `&scene=settings|draft|terminal` — current scene (default `settings`; `draft` is the Draft composer slash menu, `terminal` is the pi `/` autocomplete in a running Session).

Example: `?variant=B&scene=draft`

All scenes share one in-memory state: toggling a skill in Settings immediately adds/removes it in both slash menus. No persistence.

## Serve

From `pocockpit/prototype/`:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000/skills-settings/> (or `http://localhost:8000/skills-settings/index.html?variant=A&scene=settings`).
