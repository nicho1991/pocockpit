# Skill invocation counts for a time window — data feasibility

Research snapshot: `2027-01-02T08:30Z` on this machine (host clock UTC; local TZ `Europe/Copenhagen`, CET).
Scope: Pocockpit catalog Sessions only (`~/.config/pocockpit/state.json` → `catalog.sessions[].path`, 151 entries), pi `1.10.0`
(`~/.pi/agent/install/releases/1.10.0/node_modules/@earendil-works/pi-coding-agent`), and the Pocockpit repo at
`origin/master` (`f471b8e`). Throwaway analysis scripts lived in `/tmp` and are not in the repo.

## 1. Bottom line

**Yes — per-skill invocation counts for a rolling 30-day window are computable accurately from the catalog transcripts**
for the signals the settled rule uses (explicit `/skill:<name>` blocks + agent `read` of `.../SKILL.md`), with two caveats:
the dataset so far spans only ~16 days, so "all time" currently equals "last 30 days"; and summing explicit runs + all
reads double-counts 22 same-turn reloads unless deduplicated per `(session, user turn, skill)`.

| Question | Answer |
|---|---|
| Timestamps on explicit skill invocations and read calls? | Yes: every JSONL line has top-level `timestamp` in ISO-8601 UTC (`Z`, ms). Both the expanded user message and the assistant tool-call message carry it; the `read` result entry also has one. |
| Valid timestamp coverage? | 150/151 catalog files exist; all 150 parse cleanly; 19,753/19,753 lines have valid `Z` timestamps at snapshot; **0** missing/invalid/future timestamps. |
| Date range? | `2026-12-18T08:53:11.759Z` … `2027-01-02T08:30:20.091Z` (16 days). All 150 sessions and all 298 raw skill events fall inside a rolling 30-day window (cutoff `2026-12-03T08:30Z`). |
| Double counting? | Yes: **22** reads happen in the same user turn as an explicit `/skill:<name>` of the same skill (e.g. `/skill:grill-me` followed immediately by a `read` of `grill-me/SKILL.md`). Raw sum = 298; per-turn deduped = **276**. |
| Scan cost? | One-pass Python scan of all catalog transcripts (~211 MB) = **1.03 s** (total process 1.06 s); 0 parse errors. |

## 2. Data sources and catalog shape

- App state: `src/main/app-state.ts:23` (`APP_STATE_FILENAME = 'state.json'`), `:31` (`RememberedSession { id, path, archived, projectId? }`),
  stored under Electron userData (`src/main/index.ts:55-58,123`); on this machine `~/.config/pocockpit/state.json`.
- Catalog has **151** session entries, **151 unique session ids**. 137 paths live under `~/.pi/agent/sessions/...`;
  **14** live under `/tmp/pocockpit-agent-*/sessions/...` (Pocockpit temp agent dirs).
- **150 files exist**, 1 is missing:
  `/tmp/pocockpit-agent-17LS2H/sessions/--home-nicholas-workspace--/2027-01-01T15-43-57-474Z_b6e93a63-27d1-4ed3-bc5e-49ad37ee37e8.jsonl`
  (no copy exists elsewhere on disk). The 13 other `/tmp` catalog paths also have copies in `~/.pi/agent/sessions/`.
- All 150 session ids found in `~/.pi/agent/sessions` or `/tmp/pocockpit-agent-*` are in the catalog (no existing
  on-disk session is currently missing from the catalog). However `/home/nicholas/.pi/agent/sessions` is ~997 MB because
  the 14 temp agent dirs contain copies of up to **150 session files each** (up to 14 copies of one session id); scan
  **catalog paths only** (or dedupe by session id) or counts multiply.
- Catalog-backed files total **~211 MB** at snapshot (largest ~31.6 MB).

## 3. Transcript format and exact timestamp fields

All 150 catalog files are session format **version 3** (`{"type":"session","version":3,...}`); oldest file is
2026-12-18, so no older format is present to compare. Every line is a JSON object with top-level `type`, and every
line has `timestamp` as an ISO-8601 UTC string with milliseconds and `Z`. Message entries also carry
`message.timestamp` as integer epoch milliseconds. Sample (real catalog file
`.../2027-01-01T15-44-22-524Z_b5007313-b614-4783-8019-156c3ea68d69.jsonl`, lines 24-26, content trimmed):

Explicit invocation (user message entry, line 24):
```json
{
  "type": "message", "id": "42a74cec", "parentId": "50f00f86",
  "timestamp": "2027-01-01T15:48:38.967Z",
  "message": {
    "role": "user",
    "content": [{
      "type": "text",
      "text": "<skill name=\"grill-me\" location=\"/home/nicholas/.agents/skills/grill-me/SKILL.md\">\nReferences are relative to /home/nicholas/.agents/skills/grill-me.\n\nCall the Skill tool with \"grilling\".\n</skill>\n\ni need to get started on deepco again..."
    }],
    "timestamp": 1798818518959
  }
}
```

Agent `read` of a `SKILL.md` (assistant tool-call entry, line 25; timestamp is on the enclosing message entry):
```json
{
  "type": "message", "id": "c37022e6", "parentId": "42a74cec",
  "timestamp": "2027-01-01T15:48:41.159Z",
  "message": {
    "role": "assistant",
    "content": [
      {"type": "thinking", "thinking": "The user invoked /grill-me skill. Need to read the skill file..."},
      {"type": "toolCall", "id": "call_00_5ZhgQbJwlG8vx9Dh2vLd8301", "name": "read",
       "arguments": {"path": "/home/nicholas/.agents/skills/grill-me/SKILL.md", "offset": null, "limit": 200}}
    ],
    "timestamp": 1798818518971
  }
}
```
Matching result (line 26): `{"type":"message","id":"1b4458bc","parentId":"c37022e6","timestamp":"2027-01-01T15:48:41.169Z","message":{"role":"toolResult","toolCallId":"call_00_5ZhgQbJwlG8vx9Dh2vLd8301","toolName":"read","content":[{"type":"text","text":"---\nname: grill-me..."}],"isError":false,"durationMs":8,"timestamp":1798818521169}}`.

- **Read path is only on the assistant `toolCall` `arguments.path`**, not on the `toolResult` (no `details` on read results);
  join result ↔ call by `toolCallId` if needed. Use the assistant message entry's top-level `timestamp`
  (`15:48:41.159Z`; result at `15:48:41.169Z`).
- **Top-level `timestamp` vs `message.timestamp`:** top-level is the persisted-entry time (ISO UTC). `message.timestamp`
  is epoch ms and is slightly earlier (e.g. assistant message top-level `15:48:41.159Z` vs `message.timestamp`
  `15:48:38.971Z`, matching `durationMs: 2187`). Across all entries the lag is up to 10,525 s; for skill events it is
  at most 31.8 s. **Use top-level `timestamp`**; it is the uniform, always-present, UTC field.
- All 19,753 entries had a top-level timestamp; **0** missing, **0** non-`Z` (no offsets/local timestamps), **0** invalid.

## 4. Coverage, date range, and time windows

- Catalog files existing: **150 / 151**. All 150 have entries inside the rolling 30-day window (all sessions started
  inside it). Entry timestamps range **2026-12-18T08:53:11.759Z → 2027-01-02T08:30:20.091Z** (snapshot `08:30:21Z`).
- **Future-dated timestamps: 0** (max timestamp was 1.7 s before scan; host clock and session data agree in 2027).
- Because the oldest event is 2026-12-18 and the 30-day cutoff is 2026-12-03T08:30Z, **all-time counts equal last-30-day
  counts for every skill today**. A 7-day window (`cutoff 2026-12-26T08:30Z`) does differ (203 raw events; 95 sessions),
  which demonstrates the dates can distinguish windows.

Per-day counts from `~/.config/pocockpit/state.json` catalog (snapshot; active sessions keep appending, so totals grew
from 19,704 to 19,753 lines during research):

| UTC day | entries | user msgs | explicit | reads | sessions started |
|---|---:|---:|---:|---:|---:|
| 2026-12-18 | 205 | 21 | 0 | 0 | 13 |
| 2026-12-19 | 693 | 64 | 9 | 19 | 10 |
| 2026-12-20 | 1325 | 86 | 5 | 20 | 13 |
| 2026-12-21 | 1848 | 96 | 15 | 27 | 18 |
| 2026-12-22 | 51 | 5 | 0 | 0 | 1 |
| 2026-12-26 | 292 | 26 | 2 | 6 | 4 |
| 2026-12-27 | 1763 | 82 | 7 | 5 | 8 |
| 2026-12-28 | 1820 | 93 | 14 | 14 | 10 |
| 2026-12-29 | 1524 | 60 | 5 | 5 | 8 |
| 2026-12-30 | 3328 | 101 | 8 | 8 | 15 |
| 2026-12-31 | 2423 | 84 | 23 | 38 | 25 |
| 2027-01-01 | 2331 | 88 | 23 | 44 | 24 |
| 2027-01-02 | 234 | 9 | 0 | 1 | 1 |

(No entries on 2026-12-23/24/25; no sessions on other days.)

**Reliability notes:** transcripts are appended live while running; the max timestamp moved from `08:27:57Z` to
`08:30:20Z` between scans. A live scanner must tolerate a partial last line and re-read appended bytes. One catalog
path is already gone because its `/tmp/pocockpit-agent-*` directory vanished; a fallback by session id under
`~/.pi/agent/sessions/*/` would recover 13 of 14 temp-path sessions if their temp dirs disappear later.

## 5. Match semantics, pi code, and double counting

### How pi produces the markers (primary source)

- `/skill:name args` expansion: `dist/core/agent-session.js:1871-1888` `_expandSkillCommand(text)`. It only runs when
  text starts with `/skill:`; splits the skill name on the **first space** (`spaceIndex = text.indexOf(" ")`); looks up
  the skill by exact name; reads the skill's `filePath`; strips frontmatter; and builds
  `` `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>` ``
  (plus `\n\n${args}` if arguments). Called from `_preparePrompt` (`:1804`) and `_queueUserInput` (`:1903`).
- Canonical parser: `parseSkillBlock` (`dist/core/agent-session.js:63-77`, also duplicated in
  `dist/core/export-html/template.js:393-396`) expects the block to start the text (`^<skill name="..." location="...">\n...\n</skill>`
  optionally followed by `\n\n<user message>`). The user prompt is persisted **already expanded**; the raw `/skill:name`
  is not in the transcript for successful expansions.
- `docs/skills.md:45` states the model normally reads `SKILL.md` itself, and `/skill:name` is the forcing mechanism;
  `:53` documents `disable-model-invocation` (hidden from model choice, explicit command still works).
- A `disable-model-invocation: true` skill can still be explicitly invoked; e.g. `grill-me/SKILL.md` frontmatter has
  it, and the transcript shows `/skill:grill-me` followed by a read of the same file.

### Signals and counts in the catalog snapshot

- **Explicit invocations** (user `message.content[].type == "text"` whose text matches the anchored skill-block regex):
  **111** events, 13 distinct skills, all in user messages. Names: `handoff` 44, `grill-with-docs` 19, `retro` 9,
  `implement-spec` 8, `to-tickets` 7, `to-spec` 7, `wayfinder` 5, `prototype` 3, `improve-codebase-architecture` 3,
  `grill-me` 2, `research` 2, `implement` 1, `tdd` 1. All 13 locations are under `/home/nicholas/.agents/skills/<name>/SKILL.md`.
- **Agent reads** (assistant `toolCall.name == "read"` with normalized `arguments.path` ending `/SKILL.md`):
  **187** events, 22 distinct skills (names derived from parent directory; 23 distinct `SKILL.md` paths, mostly
  `~/.agents/skills/<name>/SKILL.md`, plus one source-repo copy `.../mattpocock-skills/skills/engineering/to-spec/SKILL.md`
  and `pi-subagents` under `.pi/agent/npm/...`). Read-only skills include `grilling` 36, `domain-modeling` 30,
  `writing-for-agents` 10, `pr` 5, `code-review` 4, `ask-matt`, `codebase-design`, `find-skills`,
  `setup-matt-pocock-skills`, `pi-subagents`. `improve-codebase-architecture` is explicit-only.
- **Do not substring-scan for `<skill name=`:** there are 60 occurrences inside tool results (e.g. subagent/rg output),
  10 inside assistant `toolCall` arguments, 11 in assistant thinking, 1 in assistant text, and 2 raw entries — only the
  anchored user-message `text` block (111) is an explicit invocation.

### Double counting: explicit + read is not additive

Real example above (`b5007313`, lines 24-27): user `/skill:grill-me` (expanded block), then the assistant's next message
has a `read` tool call for `/home/nicholas/.agents/skills/grill-me/SKILL.md` (thinking: "Need to read the skill file and
follow it"), and also reads `grilling/SKILL.md` referenced by the skill. Summing explicit + reads would count `grill-me`
twice.

Quantified across the 150 catalog files:

- **22 explicit invocations** have a `read` of the **same skill in the same user turn** (between the explicit user
  message and the next user message) — 22 overlapping read events. Largest overlaps: `grill-with-docs` 10,
  `implement-spec` 3, `retro` 3, `handoff` 2, `wayfinder` 1, `to-spec` 1. Raw sum 298 vs deduped per turn **276**.
- **26 explicit invocations** have a same-skill read anywhere in the same session: the 22 same-turn pairs, plus 2
  reads in an earlier turn before an explicit invocation (`ff2bef36...` read `handoff` line 71 before explicit line 81;
  `75293a10...` read `to-tickets` line 96 before explicit line 99), plus 2 reads in a later turn of sessions that also
  re-invoked `grill-with-docs` explicitly.
- **24 read events** have a same-(session, skill) explicit invocation (the 22 same-turn + 2 before-explicit).
- **Duplicate reads within a turn: 0.** Across turns in one session, only 4 `(session, skill)` pairs were read twice
  (all in `01a28d6f...` on 2026-12-19: `grilling`, `domain-modeling`, `pi-subagents`, `writing-for-agents`).
- Repeated explicit invocation of the same skill in one session: 2 (`grill-with-docs`, in `01a28f46...` and `01a28d6f...`).

### Other edge cases found

- **Raw `/skill:` strings that never expanded:** 7 user messages begin with `/skill:<name>, ...` — a comma directly
  after the skill name makes pi's `indexOf(" ")` name `wayfinder,`/`prototype,`, which is not found, so the text is
  passed through unexpanded (e.g. `a8fcda88...` line 5: `/skill:wayfinder, read /home/nicholas/.pi/agent/handoffs/...`).
  These are 7 real attempted invocations on Dec 31/Jan 1 (5 wayfinder, 2 prototype).
  In 6 of 7 sessions the agent then read the same `SKILL.md` via the `read` tool (counted as a read), and 1
  (`b925fa25...`) had no read, so it would be missed entirely by the settled rule. One further message (`0c1e18cc...`)
  mentions `/skill:setup-matt-pocock-skills` in prose (not an invocation).
- **User typing the skill name/markdown:** no structured marker; if the agent chooses to read `SKILL.md`, it looks
  identical to an agent-initiated read. Cannot be separated from (i) explicit or (ii) agent-chosen loads except by
  reading the preceding user text heuristically.
- **Bash-based reads are not captured by the `read`-tool rule:** roughly **105** bash tool calls in **46** sessions
  directly `cat`/`head` a `SKILL.md` path (e.g. `c56867f0...` line 9 `cat ~/.agents/skills/implement/SKILL.md`;
  `dced3551...` line 6 cats three skill files). Some are inspection/research rather than loading, but the rule misses
  agent loads done through bash — a real undercount source.
- Agent-initiated reads are not all "use this skill for a task": 36 `grilling` + 30 `domain-modeling` reads mostly come
  from other skills instructing the model to read them (e.g. `grill-me` tells it to call/read `grilling`), and prompts
  also ask agents to inspect skill files. Treating every read as a skill invocation is an approximation.

### Most defensible definition for a window

Count **one invocation per `(session, user turn, skill)`** where the turn contains either an anchored explicit
`<skill name="...">` user message or a `read` of that skill's `SKILL.md`; explicit wins if both occur in the same turn
(and optionally count unexpanded user messages beginning with `/skill:<name>` as explicit attempts). In this dataset
that yields **276** invocations (111 explicit + 165 non-duplicate reads; 22 reads collapsed). Keep the kind split
(`explicit` vs `read`) alongside the total so the UI can explain composition. Do not sum explicit + raw reads without
turn dedupe; that overcounts by 22 raw events — 298 vs 276, ~8% above the deduped count.

## 6. Windowed calculation, timing, and top skills

Throwaway script `/tmp/skill_window_counts.py` (Python 3.14.10, stdlib only) read `state.json` catalog paths and scanned
each file line by line once at `2027-01-02T08:30:21Z`:

```bash
time python3 /tmp/skill_window_counts.py
# real 0m1.064s | scan_seconds 1.026 | 150 files / 19,753 entries / ~211 MB
# parse_errors 0, ts_missing 0, non_z 0, future_ts 0
# now 2027-01-02T08:30:21.839357+00:00; 30d cutoff 2026-12-03T08:30:21.839357+00:00
# sessions_in_30d 150, sessions_in_7d 95
# raw all/30d:         explicit 111, read 187, total 298
# deduped all/30d:     explicit 111, read 165, total 276 (22 duplicates collapsed)
# raw 7d:              explicit 82, read 121, total 203
# deduped 7d:          explicit 82, read 110, total 192
```

A fuller multi-pass diagnostic took ~4.0 s (including per-day, branch, and overlap passes); the one-pass counting scan is
~1.0 s warm. No skipped/parse-error lines. The data distinguishes explicit vs read with timestamps for every event:
30d explicit = 111, 30d read = 187 raw / 165 deduped.

Top skills (all-time = last 30d in this dataset; `exp/read/total` raw unless deduped column shown):

| skill | all-time exp/read/total | 30d raw total | 30d deduped | 7d raw total |
|---|---:|---:|---:|---:|
| handoff | 44/8/52 | 52 | 50 | 52 |
| grilling | 0/36/36 | 36 | 36 | 24 |
| domain-modeling | 0/30/30 | 30 | 30 | 19 |
| grill-with-docs | 19/11/30 | 30 | 20 | 16 |
| prototype | 3/19/22 | 22 | 22 | 19 |
| wayfinder | 5/11/16 | 16 | 15 | 12 |
| implement-spec | 8/7/15 | 15 | 12 | 7 |
| to-spec | 7/8/15 | 15 | 14 | 8 |
| retro | 9/5/14 | 14 | 11 | 9 |
| to-tickets | 7/5/12 | 12 | 12 | 9 |
| writing-for-agents | 0/10/10 | 10 | 10 | 6 |
| research | 2/7/9 | 9 | 9 | 5 |
| implement | 1/4/5 | 5 | 5 | 4 |
| pr | 0/5/5 | 5 | 5 | 3 |
| code-review | 0/4/4 | 4 | 4 | 0 |

Top-10 raw total: 242 all-time and 30d, 175 in 7d. 23 distinct skills have at least one event; 13 have explicit
invocations, 22 have reads.

## 7. Timezone / boundary and caching implications

- **Rolling 30 days is directly computable** from stored timestamps: all are UTC `Z`; use event timestamp `>= now - 30*24h`
  (inclusive). Use UTC buckets if showing per-day counts, because the local timezone is CET and local-day bucketing would
  shift boundaries.
- **Use event timestamps, not session dates:** 24 of 150 sessions span more than one UTC day; the longest spans 144.9 h
  (2026-12-21T16:33Z → 2026-12-27T17:24Z). A session can contribute events to different days/windows.
- **Boundary observability today is limited:** no events exist before 2026-12-18, so the 30-day cutoff (`2026-12-03`)
  currently excludes nothing; every skill's 30d = all-time. The 7-day window proves filtering works (95 sessions, 203 raw
  events). Once transcripts older than 30 days accumulate, the same per-event logic will drop them correctly.
- **Future timestamps:** 0 observed; max entry was at snapshot time. Still clamp/ignore `ts > now + skew` defensively in
  case of clock skew, and prefer top-level `timestamp` over `message.timestamp` (which can lag by minutes/hours and is
  epoch ms, not ISO).
- **Caching:** a single total is insufficient for a rolling window; retain **per-day (UTC) × per-skill × kind**
  buckets (or per-event records with timestamps). To keep the per-turn dedupe, either store deduped turn-level events
  with the turn's first timestamp, or cache per-session extracted events and recompute aggregates. Live updates can
  read appended bytes per catalog path; full re-scan is cheap (~1 s for 150 files/211 MB), so a backfill + incremental
  rescan or on-demand scan is viable. Skip missing paths; consider resolving a missing path by session id under
  `~/.pi/agent/sessions/*/`. Never scan all temp agent dirs blindly — they hold up to 14 duplicate copies per session id.
- **Freshness:** files are appended while sessions run; tolerate partial/truncated trailing lines, and note that counts
  change between snapshots (observed 19,704 → 19,753 entries during the research).

## 8. Recommendation for Settings UI

Show a **windowed invocation count with a window control and a small activity sparkline**, grounded in the deduped
definition above:

- Default to `Last 30 days` with a toggle `30d / All time` (optionally `7d`); show e.g. `276 invocations · last 30 days`
  with `All time: 276` in secondary text (today they are equal because all transcripts are ~16 days old; once older data
  exists they will diverge). A per-day sparkline from the per-day buckets (13 active days so far) is cheap and more
  informative than only a total.
- Keep the composition visible on hover/detail: `111 explicit / 165 agent-loaded` (deduped), because explicit vs read
  differ in trustworthiness: explicit is a direct user action, reads include skill chains and inspection.
- Word it as **"invocations in Pocockpit sessions"**, not all pi usage: only catalog sessions are counted.

Accuracy caveats to surface (tooltip/help):
1. Counts cover Pocockpit catalog Session transcripts only (currently all 150 existing on-disk session files are in the
   catalog, but 1 of 151 catalog paths is missing and 14 paths are ephemeral `/tmp` paths; terminal pi sessions outside
   the catalog would not count).
2. Explicit `/skill:<name>` + same-turn agent read are deduplicated; without dedupe the raw load count is ~8% higher.
3. Agent-initiated reads are noisy: they include related-skill loads triggered by another skill and inspection reads;
   105 rough `bash cat/head SKILL.md` loads and 7 unexpanded `/skill:<name>,` attempts are outside the primary signals
   (6 still counted via read; 1 missed). User typing a skill name/markdown without a marker is not distinguishable.
4. Only transcripts dated 2026-12-18 onward exist, so 30-day and all-time counts are currently identical; future-dated
   timestamps were not observed. Counts may update as active sessions append.
5. If a skill's `SKILL.md` lives in a repo checkout or npm package rather than `~/.agents/skills/`, derive its name from
   the path/frontmatter rather than assuming one root.

## 9. Reproduction

- Catalog: `python3 -c "import json; d=json.load(open('/home/nicholas/.config/pocockpit/state.json')); print(len(d['catalog']['sessions']))"`
  → 151 (150 existing paths).
- Analysis: `/tmp/shape_scan.py` (format/timestamp/occurrence audit), `/tmp/analyze_skills.py` (overlap/branch/day
  audit), `/tmp/dedupe_check.py` (turn dedupe, slash-literal, bash loads), `/tmp/skill_window_counts.py`
  (`time python3 /tmp/skill_window_counts.py`, results above), `/tmp/ids_check.py` (catalog id coverage/duplicates).
- Pi code: `dist/core/agent-session.js:63-77` (`parseSkillBlock`), `:1804-1805`, `:1871-1888`
  (`_expandSkillCommand`), `:1903-1904`; `docs/skills.md:45-53`.
