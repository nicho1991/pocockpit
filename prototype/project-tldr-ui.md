# Project TLDR — UI prototype verdict

Throwaway UI prototype: `prototype/project-tldr-ui.html`

**Question:** How should the Project TLDR section look and feel inside the real Pocockpit Project Overview, in all of its states?

**Verdict:** The user chose variant `banner` (inset band), with two refinements: the blue left accent line was removed so the band matches the page's surface/border language, and the `TL;DR` heading sits outside the box using the same regular section-head style as the other Project Overview sections. The user also refined the update states: first update now shows only the `TL;DR` heading plus the shared updating indicator (dot + `Updating TLDR…`) with no body text, and the failed-with-no-prior-text state was dropped because it had no visible indicator or state.

## Settled interactions

- States: Ready — last good 25–35 word paragraph (a ~40-word fit sample was also checked). Missing (no TLDR yet, no writer running) — quiet placeholder. First update (no prior text, first writer running) — `TL;DR` heading plus quiet updating indicator (dot + `Updating TLDR…`), no body text or placeholder. Updating with prior text — prior paragraph remains visible plus quiet updating indicator (dot + `Updating TLDR…`). Failed with prior text — prior paragraph remains plus quiet inline failure note (`Couldn't update TLDR`), no modal/toast. Failed with no prior text is not a distinct visible state and was removed (no indicator/state; had been `failedMissing`).
- Enums: No product enums added by the prototype. Prototype-only variant keys were `doc`, `banner`, `lede`; chosen `banner`. Prototype-only state keys were `ready`, `readyLong`, `missing`, `firstUpdate`, `updating`, `failedPrior` (`failedMissing` removed).
- Labels: Section heading `TL;DR`; updating status `Updating TLDR…`; failure status `Couldn't update TLDR`; quiet missing placeholder `No TL;DR yet.` (as shown in the prototype).
- Action × state matrix: The section is read-only in every state — no buttons, refresh control, timestamp, or persistent badge; status notes and placeholders are non-interactive. Manual refresh remains a chat request to the main agent, not a UI action. The prototype's variant/state selectors were throwaway chrome only.
- Exact copy: Heading: `TL;DR`. Updating indicator (first update and updating with prior text): `Updating TLDR…` preceded by the small dot indicator. Failure with prior text: `Couldn't update TLDR`. Missing (never written, not updating): `No TL;DR yet.` Ready text samples matched 25–35 words (32 included) with a 39-word fit sample below the 40-word hard maximum.
- Chosen variant: `banner` — quiet inset band below a standard section head. `TL;DR` heading uses the page's regular section-head/title treatment outside the box (no kicker inside the band); band uses `1px solid` border, standard surface background, and existing radius/padding with no coloured left accent. Body/status placement: paragraph in the band, quiet status note below inside the band when prior text exists; when no body text exists (first update), the updating note sits quietly directly below the section head with no empty band.
- Prototype: prototype/project-tldr-ui @ 2295d2b

## Other prototype observations (unchanged settled design)

- Placement: top of Project Overview, directly below the identity header and above Project Note. Project Overview only.
- Presentation: read-only, one plain present-tense paragraph, 25–35 words target / 40 max, no labels inside the paragraph, no timestamp, no persistent AI/stale badge, no manual refresh button.
- Audience: human catching up; not injected into Session prompts.
- Refresh semantics: unchanged from the design handoff (main agent spawns background writer subagent; material change only; retry while missing/failed; one writer per Project plus at most one queued follow-up; no-op edits and Project Note edits do not trigger).
