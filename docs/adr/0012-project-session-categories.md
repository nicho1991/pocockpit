# Project Sessions are grouped by Categories

**Projects** grouped **Sessions** but gave the human no legible view of where a Project stands across the Pocock steps. An earlier design — a five-stage **Workflow** with a **Project Timeline**, **Rounds**, **Stage Entries**, **Stage Evidence**, completion prompts, **Stage Work Items**, and legacy backfill — was prototyped and found too complex for v1. The human still wants an overview of where they are, to see **Categories**, and to spawn **Sessions** in a **Category** from a **Project**, but with nothing beyond that for v1.

**Decision**

- Every **Project**'s **Sessions** can belong to at most one of five fixed **Categories**: **Explore**, **Prototype**, **Spec**, **Implement**, and **Retro**. Each has a default skill used to pre-fill a spawned **Draft Session**: **Explore** ← `grill-with-docs`, **Prototype** ← `prototype`, **Spec** ← `to-spec`, **Implement** ← `implement-spec`, and **Retro** ← `retro`. Cross-cutting skills such as handoff belong to no **Category**.
- The **Project Overview** lists the five **Categories**, each showing its **Session** count, latest activity, and a spawn control. The **Category** of the **Project**'s most recently active **Session** is highlighted as **Current**; **Current** is derived and not stored. The **Project Overview** still has no **Sessions** list; the **Sidebar** remains the only **Sessions** surface.
- Spawning in a **Category** opens a normal unsent **Draft Session** in the **Project**, tagged with that **Category** and pre-filled with its default skill prompt (for example `/skill:<name>`), editable. Normal **Draft Session** behaviour is unchanged; when sent, the **Session** records the **Category**.
- The **Sidebar** groups a **Project**'s **Sessions** under their **Category**, plus an `Other` bucket for **Uncategorised Sessions**, with a simple menu to move a **Session** between **Categories**. A **Category** is set by spawn or by the user and is never inferred. Existing and legacy **Sessions** start uncategorised under `Other`; there is no backfill.
- v1 has no Rounds, Stage Entries, lifecycle statuses, Stage Evidence, completion prompts, Stage Work Items, combined or skipped stages, re-entry, cross-stage context carry-forward, skill-side stage markers, or **Project Timeline**.

**Considered Options**

- The earlier five-stage **Workflow** and **Project Timeline** with **Rounds**, **Stage Entries**, **Stage Evidence**, completion prompts, **Stage Work Items**, and legacy backfill: rejected for v1 because the prototype and grilling showed it was too complex; revisit only if simple **Categories** prove insufficient.
- Custom per-Project categories: rejected for v1; the fixed five-step set needs zero setup and gives each **Category** a default skill to spawn with.
- A manual **Current** marker: rejected; deriving it from the most recent **Session** needs no stored state or maintenance.
- Automatic **Category** inference or legacy backfill: rejected; the user chooses a **Category** by spawning in it or moving a **Session**, and existing **Sessions** stay in `Other`.
- Listing a **Project**'s **Sessions** inside **Categories** on the **Project Overview**, or a flat **Sidebar** without **Categories**: rejected; the **Project Overview** points at **Categories** while ADR 0009 keeps the **Sidebar** as the only **Sessions** surface.

**Consequences**

- Amends the UI bullet of ADR 0009 (`docs/adr/0009-project-directory-and-project-branch.md`) to add the **Category** list to the **Project Overview** between the **Project TLDR** and **Project Note**.
- Adds **Category** and **Uncategorised Session** to `GLOSSARY.md` and retires the earlier Workflow vocabulary.
- Existing **Projects** and **Sessions** need no migration; all existing **Sessions** appear under `Other` until moved.
- Implementation and any remaining interaction details (exact copy, empty states, edge cases) are settled in the map #140 tickets, not here.
