# Project Sessions are grouped by Stages

**Projects** grouped **Sessions** but gave the human no legible view of the Project's Pocock progress. An earlier design — a five-step **Workflow** with a **Project Timeline**, **Rounds**, **Stage Entries**, **Stage Evidence**, completion prompts, **Stage Work Items**, and legacy backfill — was prototyped and found too complex for v1. The human still wants a **Project Overview** showing which **Stages** have work and letting them start a **Session** in a **Stage** from a **Project**, but with nothing beyond that for v1.

**Decision**

- Every **Project**'s **Sessions** can belong to at most one of five fixed **Stages**: `Explore`, `Prototype`, `Spec`, `Implement`, and `Retro`. Each has a default skill: `Explore` ← `grill-with-docs`, `Prototype` ← `prototype`, `Spec` ← `to-spec`, `Implement` ← `implement-spec`, and `Retro` ← `retro`. Cross-cutting skills such as handoff belong to no **Stage**.
- The **Project Overview** lists the five **Stages**, each showing its **Session** count, the time of its most recent **Session**, and a control to start a new **Draft Session** in that **Stage**. The **Stage** of the **Project**'s most recently active **Session** is highlighted as **Current**; **Current** is derived and not stored. The **Project Overview** still has no **Sessions** section; the **Sidebar** remains the only **Sessions** surface.
- Starting a **Draft Session** in a **Stage** opens a normal unsent **Draft Session** in the **Project**, set to that **Stage** and pre-filled with its default skill prompt (for example `/skill:<name>`), editable. Normal **Draft Session** behaviour is unchanged; when sent, the **Session** records the **Stage**.
- The **Sidebar** groups a **Project**'s **Sessions** under their **Stage**, plus an `Other` bucket for **Unstaged Sessions**, with a simple menu to move a **Session** between **Stages**. A **Stage** is set by starting a **Draft Session** in it or by the user and is never inferred. Existing and legacy **Sessions** start unstaged under `Other`; there is no backfill.
- v1 has no Rounds, Stage Entries, lifecycle statuses, Stage Evidence, completion prompts, Stage Work Items, combined or skipped steps, re-entry, cross-step context carry-forward, skill-side stage markers, or **Project Timeline**.

**Considered Options**

- The earlier five-step **Workflow** and **Project Timeline** with **Rounds**, **Stage Entries**, **Stage Evidence**, completion prompts, **Stage Work Items**, and legacy backfill: rejected for v1 because the prototype and grilling showed it was too complex; revisit only if simple **Stages** prove insufficient.
- Custom per-Project **Stages**: rejected for v1; the fixed five-**Stage** set needs zero setup and gives each **Stage** a default skill to start a **Draft Session** with.
- A manual **Current** marker: rejected; deriving it from the most recent **Session** needs no stored state or maintenance.
- Automatic **Stage** inference or legacy backfill: rejected; the user chooses a **Stage** by spawning in it or moving a **Session**, and existing **Sessions** stay in `Other`.
- Listing a **Project**'s **Sessions** inside **Stages** on the **Project Overview**, or a flat **Sidebar** without **Stages**: rejected; the **Project Overview** points at **Stages** while ADR 0009 keeps the **Sidebar** as the only **Sessions** surface.

**Consequences**

- Amends the UI bullet of ADR 0009 (`docs/adr/0009-project-directory-and-project-branch.md`) to add the **Stage** list to the **Project Overview** between the **Project TLDR** and **Project Note**.
- Adds **Stage**, **Current**, and **Unstaged Session** to `GLOSSARY.md`, and records the superseded Workflow vocabulary and the former **Category** naming under its Avoided terms.
- Existing **Projects** and **Sessions** need no migration; all existing **Sessions** appear under `Other` until moved.
- Implementation and any remaining interaction details (exact copy, empty states, edge cases) are settled in the map #140 tickets, not here.
