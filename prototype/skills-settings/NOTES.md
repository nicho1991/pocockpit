# Skills settings prototype

**Question:** What should Pocockpit's **Settings → Skills** tab look like, and how do the two slash surfaces present **Commands** vs **Skills** and hide **disabled skills**?

## Variants

- **A · Stacked sections** — single full-width column; dense bordered skill rows (name, source chip, description, invocation count, switch) followed by a dense read-only commands table.
- **B · Master–detail** — 250px index of compact skill rows (with switches) and read-only command rows beside a detail card showing the selected skill's SKILL.md path, invocation breakdown, and full-width On/Off row, or the selected command's read-only detail.
- **C · Source cards** — summary strip then one card per skill source (`User`, `Project · workspace`, `Project · deepco`) with pill On/Off switches, followed by read-only command tiles grouped by type.

All three variants default to **Skills first, Commands second** and include a `Show first: Skills | Commands` toggle. The toggle flips the order in the Settings sections and in both slash surfaces (Draft menu group order and the flat Terminal `/` list).

## Invocation window control

All three variants also include an `Invocations: Last 30 days | All time` segmented control (in the toolbar for A, the left index for B, and the summary strip for C). It defaults to **Last 30 days** and changes which invocation count each skill row shows as primary; the other window's count stays visible as muted secondary text. Hovering a count shows the deduped breakdown and scope, e.g. `210 invocations in Pocockpit sessions in the last 30 days · 0 explicit · 210 agent-loaded · 335 all time (0 explicit · 335 agent-loaded)`.

Verified invocation-count definition:

- Counts cover **Pocockpit catalog Sessions only** (catalog `state.json` sessions whose transcript JSONL lines carry a top-level ISO-8601 UTC `timestamp`).
- **Explicit invocation**: a user message entry containing `<skill name="..." location=".../SKILL.md">`; timestamp = that entry's top-level `timestamp`.
- **Agent-loaded**: an assistant message entry with `content[].type == "toolCall"` whose `arguments.path` ends with `SKILL.md`; timestamp = that entry's top-level `timestamp`.
- A same-turn explicit invocation plus agent read of the same skill is a duplicate: counts are deduped per `(session, turn, skill)`, while the composition stays visible as `N explicit · M agent-loaded`.
- Fixture data keeps each skill's `runs`/`reads` as all-time and adds `recent: { runs, reads }` for the last 30 days. Variant B's detail card also shows a deterministic 30-bar daily sparkline for the last 30 days (fixture data only, no external libraries).

## Scenes and URL keys

- `?variant=A|B|C` — Settings layout variant (default `A`; also cycled with the `◀` / `▶` buttons or ← / → keys outside form fields).
- `&scene=settings|draft|terminal` — current scene (default `settings`; `draft` is the Draft composer slash menu, `terminal` is the pi `/` autocomplete in a running Session).
- `&order=skills|commands` — which group comes first across Settings and both slash menus (default `skills`).
- `&window=30d|all` — invocation count time window in Settings (default `30d`; values `30d` = last 30 days, `all` = all time).

Example: `?variant=B&scene=draft&window=30d`

All scenes share one in-memory state: toggling a skill in Settings immediately adds/removes it in both slash menus. No persistence.

## Serve

From `pocockpit/prototype/`:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000/skills-settings/> (or `http://localhost:8000/skills-settings/index.html?variant=A&scene=settings`).
