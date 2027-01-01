# No modals: pages and inline confirmations instead

Pocockpit had drifted into modal dialogs for Settings, Delete Project, Discard Draft, Terminate Sandbox, and quit/close confirmations, each needing its own backdrop, focus trap, and shortcut suppression. We decided the app uses no modal dialogs: full surfaces live as main-pane pages (like **Settings**, **New Project**, **Draft Session**, and the Archived Projects pages) and destructive actions confirm inline in place.

**Considered Options**

- Keep modals but standardise the shell: rejected because every modal adds focus-trap, Escape, backdrop, and terminal-shortcut gating code and hides the main pane.
- Native OS dialogs for confirms: rejected for the same reason; they leave the app surface and cannot show inline context.

**Consequences**

- **Settings** becomes a full main-pane page now; converting the existing modals (Delete Project, Discard Draft, Terminate Sandbox, quit/close confirms) follows in a separate slice.
- Confirmations use an inline two-step pattern ("Remove" → "Confirm remove" / "Cancel") with the result reported inline.
