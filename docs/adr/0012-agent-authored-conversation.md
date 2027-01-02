# Agent-authored Conversation

Pocockpit shows each Session's human-facing conversation in a Conversation Tab, authored by the agent through one `talk` tool with `message`, `questionnaire`, and `retro` modes, instead of projecting pi's raw transcript. The message mode returns immediately, while Questionnaire and Retro block for the human's structured answer. Ordinary assistant text, thinking, and tool activity never appear in the Conversation, so the agent has one explicit channel for talking to the human and the human reads only messages and forms. The Conversation Tab is the default landing tab for every focused Session (Project and Ungrouped) and Terminal remains as an optional last-tab fallback; turns written before this change keep a read-only deterministic fallback (human prompts and assistant final text, no tool activity). Harness instructions require a closing Conversation Message, and a turn that still ends without one gets a neutral system line so the thread never silently stays blank. The Conversation Tab header carries a main-thread token meter (context window usage plus cumulative Session tokens).

## Considered Options

- Deterministic projection of pi's structured events — rejected: still renders narration and tool noise, and gives no deliberate editorial condensation.
- Mirroring ordinary assistant text as a fallback — rejected: duplicates tool-authored messages and reintroduces the bloat the Conversation removes.
- A blocking message mode — rejected: freezes the agent on progress updates; only Questionnaire and Retro wait for a form.
