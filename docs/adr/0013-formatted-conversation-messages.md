# Formatted Conversation Messages

Agent-authored Conversation Messages render as Formatted Conversation Messages in the Conversation Tab, using a constrained Markdown subset instead of arbitrary Markdown: paragraphs with line breaks, bullet lists, numbered lists, `**bold**`, `*italic*`, `` `inline code` ``, and semantic colour spans written `{role}text{/role}` with the five fixed roles `accent`, `success`, `warning`, `danger` and `muted`. Everything outside that subset stays literal text — raw HTML, headings, code blocks, tables, images and clickable links are never rendered, and unknown roles, unclosed or mismatched colour markers and unmatched inline delimiters render exactly as typed, with no text dropped. Human-authored Conversation Messages, legacy transcripts, resolved status lines, pending cards and silent-turn system lines stay plain.

New agent-authored Conversation Message records carry a stored format marker (`format: "formatted"`); records without the marker render plain exactly as before, with no migration or reparse of existing records. The main process stamps the marker when it stores an agent record, and the marker survives app-state persistence and the Conversation snapshot.

Semantic roles map onto existing theme tokens rather than raw colours: `accent` on `--accent`, `success` on `--green`, `warning` on `--amber`, `danger` on `--red` and `muted` on `--text-muted`, in both dark and light themes. Inline code uses a mono chip drawn from existing `--mono` and surface tokens. Messages cannot choose arbitrary colours, font sizes or backgrounds.

The parser is a pure shared module (`src/shared/formatted-conversation.ts`) that turns a marked record into structured blocks and inline spans. Rendering builds safe DOM nodes with `createElement` and `textContent` only — there is no HTML string path and no `innerHTML`. The `talk` tool description and harness note teach the subset, syntax and role names; `talk` validation is unchanged and accepts literal markers.

## Considered Options

- A general-purpose Markdown library — rejected: it would bring links, headings, code blocks, tables, images and HTML, and let messages pick arbitrary presentation.
- Markerless rendering by re-parsing every historical message — rejected: older records would change appearance and the renderer would have to guess whether to parse.
- Free-form colour codes in message text — rejected: messages could pick illegible colours and break in one of the two themes.
- Sanitising raw HTML instead of staying literal — rejected: a sanitizer is an ongoing security surface; literal text has no HTML path at all.
