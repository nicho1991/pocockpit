import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import type { ProjectSummary } from '../shared/project';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  parseProjectNotesPayload,
  projectNotesText,
  projectPromptContext,
} from '../shared/project-context';
import type { ProjectStateFilter } from '../shared/project-context';

export const PROJECT_STATE_TOOL_NAME = 'project_state';
export const PROJECT_NOTES_TOOL_NAME = 'project_notes';

const PROJECT_STATE_PARAMETERS = Type.Object({
  projectId: Type.Optional(
    Type.String({
      description:
        'Optional Project id to read only that Project and its Sessions; omit to read all Projects and Sessions.',
    }),
  ),
});

interface ProjectStateToolDetails {
  readonly ok: boolean;
}

export interface ProjectStateToolOptions {
  readonly requestProjectState: (filter?: ProjectStateFilter) => Promise<string>;
}

export interface ProjectNotesToolOptions {
  readonly requestProjectNotes: () => Promise<string>;
}

export interface ProjectExtensionOptions extends ProjectStateToolOptions, ProjectNotesToolOptions {
  readonly readProjectContext: () => ProjectSummary | null;
}

const PROJECT_NOTES_PARAMETERS = Type.Object({});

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

export function createProjectStateTool(
  options: ProjectStateToolOptions,
): ToolDefinition<typeof PROJECT_STATE_PARAMETERS, ProjectStateToolDetails> {
  return {
    name: PROJECT_STATE_TOOL_NAME,
    label: 'Read Project State',
    description:
      'Read the current Pocockpit Projects and Sessions as compact JSON. Call project_state for live Project membership, names, Session titles, archive, running and focus state, and modification timestamps instead of assuming them from earlier context. Pass projectId to read only that Project and its Sessions; omit it to read all Projects and Sessions.',
    promptSnippet: 'Read the current Pocockpit Projects and Sessions',
    promptGuidelines: [
      'Call project_state to read the current Projects and Sessions instead of assuming Project names, membership, or Session state.',
      'Pass projectId to project_state to read only that Project and its Sessions; omit projectId to read all Projects and Sessions.',
    ],
    executionMode: 'sequential',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    parameters: PROJECT_STATE_PARAMETERS,
    async execute(_toolCallId, params): Promise<AgentToolResult<ProjectStateToolDetails>> {
      let payload: string;
      try {
        payload = await options.requestProjectState(
          params.projectId !== undefined ? { projectId: params.projectId } : undefined,
        );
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
): ToolDefinition<typeof PROJECT_NOTES_PARAMETERS, ProjectStateToolDetails> {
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
    parameters: PROJECT_NOTES_PARAMETERS,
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

export function createProjectExtension(options: ProjectExtensionOptions): ExtensionFactory {
  return function projectExtension(pi: ExtensionAPI): void {
    pi.registerTool(createProjectStateTool({ requestProjectState: options.requestProjectState }));
    pi.registerTool(createProjectNotesTool({ requestProjectNotes: options.requestProjectNotes }));
    pi.on('before_agent_start', (event) => {
      event.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME] = projectPromptContext(
        options.readProjectContext(),
      );
    });
  };
}
