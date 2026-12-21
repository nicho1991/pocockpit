## How to try it

<!-- Lead with a runnable demo, not a file tree. Give the shortest path from a fresh checkout to the running app:
npm install
npm start
For the installed desktop entry:
npm install
npm run install-app
Then launch Pocockpit from the KDE application launcher.
Add the exact steps and what the reviewer should see. -->

## Screenshot / GIF

<!-- For any visible UI change, attach a screenshot or short GIF of the real running app showing the change (before/after when useful). Say what it shows. Write N/A only if the change has no visible UI. -->

## Verification evidence

<!-- Commands and results, not just "gates pass". Automated tests cover the pure modules and the install/uninstall scripts (`npm test`, part of `npm run check`); live/UI acceptance is the manual checklist in docs/agents/verification.md, applied to both npm start and the installed desktop entry. Live-desktop checks take over the user's desktop and require explicit handoff/permission first; do not run them without the user's go-ahead, and list them under Known limits if no handoff was given. Example:
- `npm run check` — passed
- `npm run build` — passed
- Manual acceptance checklist (docs/agents/verification.md) — passed for: lifecycle launch/minimise/maximise/close; typed input echoed in the pane
If the user has not handed over the desktop, write that live verification is pending under Known limits instead of claiming it passed. -->

## Review

- [ ] One review pass completed via a subagent (`spec-reviewer` / `standards-reviewer` or the `code-review` skill), result noted under Details.

## Known limits

<!-- Platform/environment limits, journeys not exercised, and anything a reviewer should re-check by hand (e.g. Wayland, fractional scaling, KDE version). -->

## Details

<!-- File-by-file notes, implementation decisions, risks, and follow-ups. -->

Refs #
