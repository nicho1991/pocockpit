# A prepared Draft Session runtime is not a Session

A Draft Session occasionally needs pi's interactive capabilities before the first prompt is sent: discovering built-in slash commands, prompt templates, extension commands and skills for the composer's slash menu, and normalizing exact bare skill aliases when submitting. Those resources are loaded inside pi's interactive runtime, which needs its own worker process per [ADR 0001](0001-session-workers.md). Starting that worker eagerly when the Draft opens would spend a process for a composer that may never use a slash command and could create transcript artifacts for something that is still only a Draft under [GLOSSARY.md](../../GLOSSARY.md): a Session comes into existence when its first message is sent, not when the user begins composing it.

**Decision**

- A prepared Draft runtime is an implementation detail of the main process, not a domain Session. It never enters the Session store or catalog, has no Session summary, and must not write a transcript file before the first prompt is sent.
- The renderer requests `draft:prepare` lazily only when the Draft prompt enters slash-command context. Changing the chosen Project without a slash query cancels any previous prepared runtime and resets local command state instead of starting a new one; with a slash prompt it prepares the new directory.
- The main process keeps at most one prepared Draft runtime per chosen directory, reuses it for repeated command lookup and on send, stops it when superseded, cancelled or shutting down, and cancels it after a bounded idle timeout (5 minutes by default) when it is left unconsumed.
- Sending the Draft adopts the prepared runtime as the new Session worker when one exists for that directory, adds the Session to the store/catalog, and submits the prompt through pi's interactive editor. If no prepared runtime exists, a fresh Draft worker starts on the same path, so bare-skill alias normalization still uses the command catalog cached after pi initialization.
- Draft worker failures are reported to the requesting Draft operation but never become Session catalog errors; only errors after adoption belong to a Session.
- Cancelling or discarding a Draft stops its prepared worker and prunes terminal views for session ids that are not in the catalog, while a successful send keeps the adopted Session's view.

**Considered Options**

- Start a pi runtime as soon as the Draft opens or the Project changes: rejected because most Drafts never use a slash command, every Draft would pay worker startup cost, and abandoned Drafts would leave workers and possibly transcript state behind.
- Discover pi commands outside pi's interactive runtime: rejected because built-ins, templates, extensions and skills come from the same `InteractiveMode` catalog and must match terminal Sessions.
- Treat the prepared runtime as an unstarted Session in the catalog: rejected because the catalog represents Sessions that exist after their first prompt; showing or persisting a Draft as a Session would break the domain language in [GLOSSARY.md](../../GLOSSARY.md) and leave phantom entries when a Draft is discarded.
