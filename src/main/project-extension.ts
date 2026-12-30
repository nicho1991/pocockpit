import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

import type { ProjectSummary } from '../shared/project';
import {
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  projectPromptContext,
} from '../shared/project-context';
import type { ProjectStateFilter } from '../shared/project-context';

export const PROJECT_STATE_TOOL_NAME = 'project_state';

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

export interface ProjectExtensionOptions extends ProjectStateToolOptions {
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

export function createProjectExtension(options: ProjectExtensionOptions): ExtensionFactory {
  return function projectExtension(pi: ExtensionAPI): void {
    pi.registerTool(createProjectStateTool({ requestProjectState: options.requestProjectState }));
    pi.on('before_agent_start', (event) => {
      event.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME] = projectPromptContext(
        options.readProjectContext(),
      );
    });
  };
}
