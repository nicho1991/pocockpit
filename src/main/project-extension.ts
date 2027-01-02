import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { Static } from 'typebox';

import type { ProjectSummary } from '../shared/project';
import {
  CURRENT_PROJECT_UNGROUPED_TEXT,
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
  parseProjectNotesPayload,
  parseProjectTldrPayload,
  parseProjectTldrSavePayload,
  projectNotesText,
  projectPromptContext,
  projectTldrText,
} from '../shared/project-context';
import type { ProjectStateFilter } from '../shared/project-context';
import { validateProjectTldrParagraph } from '../shared/project-tldr';

export const CURRENT_PROJECT_TOOL_NAME = 'current_project';
export const ALL_PROJECTS_TOOL_NAME = 'all_projects';
export const PROJECT_NOTES_TOOL_NAME = 'project_notes';
export const PROJECT_TLDR_TOOL_NAME = 'project_tldr';
export const SET_PROJECT_TLDR_TOOL_NAME = 'set_project_tldr';

export const PROJECT_TLDR_SET_UNGROUPED_TEXT =
  'This Session is not in a Project (Ungrouped); there is no Project TLDR to set.';
export const PROJECT_TLDR_SET_SAVED_TEXT = 'Project TLDR saved.';
export const PROJECT_TLDR_SET_INVALID_TEXT =
  'Project TLDR must be one plain present-tense paragraph of 1–40 words with no heading, label, markdown, bullets, quotes, or multiple paragraphs.';
export const PROJECT_TLDR_HARNESS_NOTE =
  "You are running inside pocockpit. Keep the Project TLDR current: write it as soon as a Project has no TLDR yet, update it when the Project's purpose or scope changes, and update it when the human asks, never for routine progress. To produce it, spawn the project-tldr subagent with a task prompt giving the Project name, Project Directory and Project Note (call project_notes if needed) and no PR, issue, or status material; wait for its result, then call set_project_tldr with the returned paragraph unchanged, without rewriting. Children have no Project tools, so supply the Project facts in the task prompt. set_project_tldr saves synchronously in this turn and fails gracefully when this Session is not in a Project (Ungrouped).";

const EMPTY_PARAMETERS = Type.Object({});
const SET_PROJECT_TLDR_PARAMETERS = Type.Object({
  paragraph: Type.String({
    description: 'Plain-text Project TLDR paragraph describing what the Project is',
  }),
});
type SetProjectTldrParams = Static<typeof SET_PROJECT_TLDR_PARAMETERS>;

interface ProjectStateToolDetails {
  readonly ok: boolean;
}

export interface ProjectStateToolOptions {
  readonly requestProjectState: (filter?: ProjectStateFilter) => Promise<string>;
}

export interface ProjectNotesToolOptions {
  readonly requestProjectNotes: () => Promise<string>;
}

export interface ProjectTldrToolOptions {
  readonly requestProjectTldr: () => Promise<string>;
}

export interface SetProjectTldrToolOptions {
  readonly readProjectContext: () => ProjectSummary | null;
  readonly requestSetProjectTldr: (paragraph: string) => Promise<string>;
}

export type ProjectExtensionOptions = ProjectStateToolOptions &
  ProjectNotesToolOptions &
  ProjectTldrToolOptions &
  SetProjectTldrToolOptions;

export interface CurrentProjectToolOptions extends ProjectStateToolOptions {
  readonly readProjectContext: () => ProjectSummary | null;
}

function isProjectStatePayload(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return false;
    }
    const record = parsed as { readonly projects?: unknown; readonly sessions?: unknown };
    return Array.isArray(record.projects) && Array.isArray(record.sessions);
  } catch {
    return false;
  }
}

function unavailableResult(): AgentToolResult<ProjectStateToolDetails> {
  return {
    content: [{ type: 'text', text: PROJECT_STATE_UNAVAILABLE_TEXT }],
    details: { ok: false },
    isError: true,
  };
}

function notesUnavailableResult(): AgentToolResult<ProjectStateToolDetails> {
  return {
    content: [{ type: 'text', text: PROJECT_NOTES_UNAVAILABLE_TEXT }],
    details: { ok: false },
    isError: true,
  };
}

function tldrUnavailableResult(): AgentToolResult<ProjectStateToolDetails> {
  return {
    content: [{ type: 'text', text: PROJECT_TLDR_UNAVAILABLE_TEXT }],
    details: { ok: false },
    isError: true,
  };
}

function tldrSetUnavailableResult(): AgentToolResult<ProjectStateToolDetails> {
  return {
    content: [{ type: 'text', text: PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT }],
    details: { ok: false },
    isError: true,
  };
}

function tldrSetInvalidResult(): AgentToolResult<ProjectStateToolDetails> {
  return {
    content: [{ type: 'text', text: PROJECT_TLDR_SET_INVALID_TEXT }],
    details: { ok: false },
    isError: true,
  };
}

function isActiveProject(project: ProjectSummary | null): project is ProjectSummary {
  return (
    project !== null &&
    typeof project.id === 'string' &&
    project.id.trim().length > 0 &&
    typeof project.name === 'string' &&
    project.name.trim().length > 0
  );
}

export function createCurrentProjectTool(
  options: CurrentProjectToolOptions,
): ToolDefinition<typeof EMPTY_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: CURRENT_PROJECT_TOOL_NAME,
    label: 'Read Current Project',
    description:
      "Read this Session's current Pocockpit Project and its Sessions as compact JSON. Call current_project for live Project membership, names, Session titles, archive, running and focus state, and modification timestamps instead of assuming them from earlier context. Returns an Ungrouped message when this Session is not in a Project.",
    promptSnippet: "Read this Session's current Project and its Sessions",
    promptGuidelines: [
      "Call current_project to read this Session's Project and its Sessions instead of assuming Project names, membership, or Session state.",
      'current_project takes no arguments and returns an Ungrouped message when this Session is not in a Project.',
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    parameters: EMPTY_PARAMETERS,
    async execute(): Promise<AgentToolResult<ProjectStateToolDetails>> {
      const project = options.readProjectContext();
      if (!isActiveProject(project)) {
        return {
          content: [{ type: 'text', text: CURRENT_PROJECT_UNGROUPED_TEXT }],
          details: { ok: true },
        };
      }
      let payload: string;
      try {
        payload = await options.requestProjectState({ projectId: project.id });
      } catch {
        return unavailableResult();
      }
      if (!isProjectStatePayload(payload)) {
        return unavailableResult();
      }
      return {
        content: [{ type: 'text', text: payload }],
        details: { ok: true },
      };
    },
  };
}

export function createAllProjectsTool(
  options: ProjectStateToolOptions,
): ToolDefinition<typeof EMPTY_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: ALL_PROJECTS_TOOL_NAME,
    label: 'Read All Projects',
    description:
      "Read every Pocockpit Project and Session as compact JSON. Call all_projects only when the user asks about other Projects or a cross-Project overview; use current_project for this Session's Project.",
    promptSnippet: 'Read all Pocockpit Projects and Sessions',
    promptGuidelines: [
      "Call all_projects for a cross-Project overview, when the user asks about other Projects, or when this Session is not in a Project; otherwise use current_project for this Session's Project.",
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    parameters: EMPTY_PARAMETERS,
    async execute(): Promise<AgentToolResult<ProjectStateToolDetails>> {
      let payload: string;
      try {
        payload = await options.requestProjectState();
      } catch {
        return unavailableResult();
      }
      if (!isProjectStatePayload(payload)) {
        return unavailableResult();
      }
      return {
        content: [{ type: 'text', text: payload }],
        details: { ok: true },
      };
    },
  };
}

export function createProjectNotesTool(
  options: ProjectNotesToolOptions,
): ToolDefinition<typeof EMPTY_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: PROJECT_NOTES_TOOL_NAME,
    label: 'Read Project Notes',
    description:
      "Read the current Pocockpit Project note for this Session on request. Call project_notes to read the note the human wrote for this Session's Project; Project notes are never included in your prompt automatically. Takes no arguments and returns the Project name and its note, a no-notes message when the Project note is empty, or an Ungrouped message when this Session is not in a Project.",
    promptSnippet: "Read this Session's Project note on request",
    promptGuidelines: [
      "Call project_notes only when the user or a skill asks for this Project's notes; Project notes are never included in your prompt automatically.",
      "project_notes takes no arguments and returns the calling Session's live Project name and note, a no-notes message, or an Ungrouped message.",
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    parameters: EMPTY_PARAMETERS,
    async execute(): Promise<AgentToolResult<ProjectStateToolDetails>> {
      let payload: string;
      try {
        payload = await options.requestProjectNotes();
      } catch {
        return notesUnavailableResult();
      }
      const parsed = parseProjectNotesPayload(payload);
      if (parsed === null) {
        return notesUnavailableResult();
      }
      return {
        content: [{ type: 'text', text: projectNotesText(parsed) }],
        details: { ok: true },
      };
    },
  };
}

export function createSetProjectTldrTool(
  options: SetProjectTldrToolOptions,
): ToolDefinition<typeof SET_PROJECT_TLDR_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: SET_PROJECT_TLDR_TOOL_NAME,
    label: 'Set Project TLDR',
    description:
      "Save this Project's TLDR as one plain present-tense paragraph (1–40 words) describing what the Project is, never its state. Keep it current: write it as soon as the Project has no TLDR yet, update it when the Project's purpose or scope changes, and update it when the human asks, never for routine progress. To produce the paragraph, spawn the project-tldr subagent with a task prompt giving the Project name, Project Directory and Project Note (call project_notes if needed) and no PR, issue, or status material; wait for its result, then call set_project_tldr with the returned paragraph unchanged, without rewriting. Children have no Project tools, so supply the Project facts in the task prompt. set_project_tldr saves synchronously in this turn and fails gracefully when this Session is not in a Project (Ungrouped).",
    promptSnippet: "Save this Project's TLDR paragraph describing what the Project is",
    promptGuidelines: [
      "Keep the Project TLDR current: write it as soon as the Project has no TLDR yet, update it when the Project's purpose or scope changes, and update it when the human asks; never for routine progress.",
      'To produce the TLDR, spawn the project-tldr subagent with Project name, Project Directory and Project Note (call project_notes if needed) and no PR, issue, or status material, wait for its result, and pass the returned paragraph unchanged to set_project_tldr without rewriting.',
      'Children have no Project tools, so supply the Project facts in the task prompt; set_project_tldr saves synchronously in this turn and fails gracefully when this Session is not in a Project (Ungrouped).',
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    parameters: SET_PROJECT_TLDR_PARAMETERS,
    async execute(
      _toolCallId,
      params: SetProjectTldrParams,
    ): Promise<AgentToolResult<ProjectStateToolDetails>> {
      if (!isActiveProject(options.readProjectContext())) {
        return {
          content: [{ type: 'text', text: PROJECT_TLDR_SET_UNGROUPED_TEXT }],
          details: { ok: true },
        };
      }
      const paragraph = validateProjectTldrParagraph(params.paragraph);
      if (paragraph === null) {
        return tldrSetInvalidResult();
      }
      let payload: string;
      try {
        payload = await options.requestSetProjectTldr(paragraph);
      } catch {
        return tldrSetUnavailableResult();
      }
      const status = parseProjectTldrSavePayload(payload);
      if (status === null || status === 'failed') {
        return tldrSetUnavailableResult();
      }
      if (status === 'ungrouped') {
        return {
          content: [{ type: 'text', text: PROJECT_TLDR_SET_UNGROUPED_TEXT }],
          details: { ok: true },
        };
      }
      return {
        content: [{ type: 'text', text: PROJECT_TLDR_SET_SAVED_TEXT }],
        details: { ok: true },
      };
    },
  };
}

export function createProjectTldrTool(
  options: ProjectTldrToolOptions,
): ToolDefinition<typeof EMPTY_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: PROJECT_TLDR_TOOL_NAME,
    label: 'Read Project TLDR',
    description:
      "Read the current Pocockpit Project TLDR for this Session on request. Call project_tldr to read the Project TLDR written for this Session's Project; the Project TLDR is never included in your prompt automatically. Takes no arguments and returns the Project name and its current TLDR paragraph, a no-TLDR message when no TLDR has been written, or an Ungrouped message when this Session is not in a Project.",
    promptSnippet: "Read this Session's Project TLDR on request",
    promptGuidelines: [
      "Call project_tldr only when the user or a skill explicitly asks for this Project's TLDR; the Project TLDR is never included in your prompt automatically.",
      "project_tldr takes no arguments and returns the calling Session's live Project name and current TLDR paragraph, a no-TLDR message, or an Ungrouped message.",
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    parameters: EMPTY_PARAMETERS,
    async execute(): Promise<AgentToolResult<ProjectStateToolDetails>> {
      let payload: string;
      try {
        payload = await options.requestProjectTldr();
      } catch {
        return tldrUnavailableResult();
      }
      const parsed = parseProjectTldrPayload(payload);
      if (parsed === null) {
        return tldrUnavailableResult();
      }
      return {
        content: [{ type: 'text', text: projectTldrText(parsed) }],
        details: { ok: true },
      };
    },
  };
}

export function createProjectExtension(options: ProjectExtensionOptions): ExtensionFactory {
  return function projectExtension(pi: ExtensionAPI): void {
    pi.registerTool(
      createCurrentProjectTool({
        readProjectContext: options.readProjectContext,
        requestProjectState: options.requestProjectState,
      }),
    );
    pi.registerTool(createAllProjectsTool({ requestProjectState: options.requestProjectState }));
    pi.registerTool(createProjectNotesTool({ requestProjectNotes: options.requestProjectNotes }));
    pi.registerTool(
      createSetProjectTldrTool({
        readProjectContext: options.readProjectContext,
        requestSetProjectTldr: options.requestSetProjectTldr,
      }),
    );
    pi.registerTool(createProjectTldrTool({ requestProjectTldr: options.requestProjectTldr }));
    pi.on('before_agent_start', (event) => {
      event.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME] = projectPromptContext(
        options.readProjectContext(),
      );
    });
  };
}
