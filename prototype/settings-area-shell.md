# Settings area shell prototype

Question: What should the Pocockpit settings-area shell look like when opened from a button under the `+` in the left rail, with an empty/placeholder body ready for a later Skills section?

## Settled interactions

- States: settings closed; settings open on `General`, `Appearance`, or `Skills` placeholder section. (Draft Session interaction and persisted selection not settled by this prototype.)
- Enums: settings section = `general | appearance | skills`.
- Labels: rail entry point `Settings` (opens dialog; `Close settings` while open); dialog title `Settings`; section labels `General`, `Appearance`, `Skills`.
- Action × state matrix: click rail `Settings` → dialog opens; click close button, backdrop, or press `Escape` → dialog closes; click a section → active section and placeholder content switch. (URL/keyboard arrow switching belongs to the throwaway prototype switcher only.)
- Exact copy: `Nothing here yet. This is a placeholder for future settings content.` and for Skills: `A Skills section would live here later. It is not designed or built in this prototype.`
- Chosen variant: `B` — centred overlay dialog over the still-visible app.
- Prototype: `prototype/settings-area-shell` @ `2304095cfdb4a3a10598301c46a11e172b310a95`.
