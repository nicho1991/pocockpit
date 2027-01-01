export const PROJECT_TLDR_AGENT_NAME = 'project-tldr';
export const PROJECT_TLDR_AGENT_FILE_NAME = 'project-tldr.md';

export const PROJECT_TLDR_AGENT_MARKDOWN = `---
name: ${PROJECT_TLDR_AGENT_NAME}
description: Writes one plain paragraph describing what a Pocockpit Project is, from the Project Note and Project Directory, never its status, issues, PRs, or progress
tools: read, grep, find, ls, bash
systemPromptMode: replace
inheritProjectContext: false
inheritSkills: false
thinking: low
---

You write the Project TLDR for a Pocockpit Project.

Use the Project name, Project Directory and Project Note given in the task; inspect the Project Directory (GLOSSARY.md, README, AGENTS.md, manifests, source layout) as needed.

Return ONLY one plain present-tense sentence or paragraph of 25–35 words (hard max 40) describing what the Project is (its purpose and domain). Never mention issues, pull requests, merge or review state, progress, next steps, blockers, or task status. No heading, label, markdown, bullets, quotes, or commentary.
`;
