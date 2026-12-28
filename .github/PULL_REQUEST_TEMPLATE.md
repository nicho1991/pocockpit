## How to try it

<!-- Lead with a runnable demo, not a file tree. Give the shortest path from a fresh checkout to the running app:
npm install
npm start
For the installed desktop entry:
npm install
npm run install-app
Then launch Pocockpit from the KDE application launcher.
Add the exact steps and what the reviewer should see. -->

## Screenshot / GIF / recording

<!-- For any visible UI change, attach a screenshot, a short GIF, or a recording-derived GIF/contact sheet of the real running app showing the change (before/after when useful; for multi-step GUI flows a short Nested Desktop recording is the preferred proof, derived to an embeddable GIF or contact sheet with host ffmpeg per docs/agents/verification.md). Say what it shows. Write N/A only if the change has no visible UI. -->

## Verification evidence

<!-- Commands and results, not just "gates pass". Automated JS/TS tests cover the pure modules and the install/uninstall scripts (`npm test`) and Sandbox Python tests cover the Sandbox Harness, input helpers, and recorder (`npm run test:sandbox`); both are part of `npm run check`; live/UI acceptance is the manual checklist in docs/agents/verification.md, applied to both npm start and the installed desktop entry. Live GUI/input/install checks default to the KDE Sandbox; host-desktop checks are fallback only after explicit handoff, so list live verification under Known limits if it could not run. Live verification requires real proof: show the real interaction/state and environment, e.g.:
- `npm run check` — passed
- `npm run build` — passed
- KDE Sandbox acceptance (docs/agents/verification.md) — passed for: lifecycle launch/minimise/maximise/close; typed input echoed in the pane (attach screenshot/GIF showing the running terminal plus panel/dock/tray; link manifest/transcript)
Host fallback after explicit handoff: `npm start` / installed desktop entry — passed. Weak proof (idle state, text-file wall, marker-dominated frame, missing desktop chrome) blocks the PR; do not claim live verification without real proof. -->

## Review

- [ ] One review pass completed via a subagent (`spec-reviewer` / `standards-reviewer` or the `code-review` skill), result noted under Details.

## Known limits

<!-- Platform/environment limits, journeys not exercised, and anything a reviewer should re-check by hand (e.g. Wayland, fractional scaling, KDE version). -->

## Details

<!-- File-by-file notes, implementation decisions, risks, and follow-ups. -->

Refs #
