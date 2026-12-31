# Workflow stages live on a Project Timeline

**Projects** grouped **Sessions** but did not show the order of Pocock skills, so humans could not tell what the agent did and agents did not know the right next skill (for example the footprint-settings Session where `/tdd`, `/implement-spec`, and `/to-spec` were each proposed in turn). The **Workflow** gives each **Project** a legible five-stage path without becoming a general workflow engine.

**Decision**

- Every **Project** follows one **Workflow** of five fixed **Workflow Stages**: **Explore & decide** (`explore`), **Prototype** (`prototype`), **Spec & tickets** (`spec`), **Implement** (`implement`), and **Retro** (`retro`). Skills map to stages: **Explore & decide** ← grill-with-docs (default) or wayfinder; **Prototype** ← prototype; **Spec & tickets** ← to-spec and optionally to-tickets; **Implement** ← implement-spec; **Retro** ← retro. Cross-cutting skills such as handoff and code-review never change a stage; unlisted skills do not map to a stage.
- A **Project Timeline** on the **Project Overview** records the **Project**'s **Rounds** and **Stage Entries**. A **Round** is one forward sequence from a starting stage through the later stages; forward work and repeated runs of the same stage stay in the current **Round**, while re-entering an earlier stage after a later stage was reached, or explicitly starting fresh, opens a new **Round** and leaves earlier rounds as read-only history.
- A **Stage Entry** is one occurrence of a **Workflow Stage** in a **Round** with status upcoming, active, completed, or skipped. It can hold multiple **Stage Sessions** and **Stage Work Items** (planned units of work such as Wayfinder tickets, counted pending/active/done), and points at its **Stage Evidence** (handoff, prototype/settled capture, spec issue, pull request, retro notes) so the Timeline can show what the stage did and why a next step is suggested.
- Exactly one **Stage Entry** is active per **Project** at a time. Starting any stage — forward, out of order, or re-entry — closes the current active entry as completed or skipped first. Genuinely parallel or severable work uses **Side Sessions**, not a second active stage.
- Skipping a sub-step inside a stage (such as to-tickets) is not a skipped **Stage Entry**; an explicitly skipped stage is marked skipped on its entry. A combined **Stage Session** covers adjacent **Stage Entries** and marks them completed together with a combined marker.
- Any **Session** in a **Project** not linked to a **Stage Entry** is a **Side Session** (one-off fixes, exploration, work outside the **Workflow**, or unlisted skills). A legacy **Session** whose stage could not be inferred is an **Uncategorised Session** inside the **Sidebar**'s Side sessions bucket until the user links it to a **Stage Entry**.
- The **Project Overview** carries the **Project Timeline** but still has no **Sessions** list; the **Sidebar** groups a **Project**'s **Sessions** by **Workflow Stage** plus the Side sessions bucket.

**Considered Options**

- Flat list of stage occurrences without **Rounds**: rejected because re-entry cycles are common (re-grill after prototype, second cycle after shipping, regression fix) and earlier passes need to stay distinct history.
- Parallel stages or a DAG workflow: rejected for v1; one active stage plus **Side Sessions** covers the real work.
- One **Session** per **Stage Entry**: rejected because real stages run several **Sessions** (for example one Wayfinder Session per map ticket) and need pending/active/done counts via **Stage Work Items**.
- **Uncategorised** as a separate bucket from Side sessions: rejected for v1; one Side sessions bucket with an Uncategorised marker keeps legacy classification simple.
- Recording stage only by transcript inference: rejected; explicit stage/round records are authoritative and inference only feeds legacy backfill and completion prompts.

**Consequences**

- Amends the UI bullet of ADR 0009 (`docs/adr/0009-project-directory-and-project-branch.md`) to add the **Project Timeline** while keeping no **Sessions** list on the **Project Overview**.
- Adds the Workflow vocabulary to `GLOSSARY.md`.
- The exact placement of the **Project Timeline** on the **Project Overview**, launcher interactions, completion/backfill rules, and persistence/schema details are settled in the following map tickets, not here.
