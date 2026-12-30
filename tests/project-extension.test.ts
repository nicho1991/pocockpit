import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  PROJECT_STATE_TOOL_NAME,
  createProjectExtension,
  createProjectStateTool,
} from '../src/main/project-extension';
import {
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  projectPromptContext,
} from '../src/shared/project-context';
import type { ProjectSummary } from '../src/shared/project';
import { createFakeExtensionApi } from './fake-extension-api';

const toolContext = {} as unknown as ExtensionToolContext;
const EMPTY_PAYLOAD = '{"projects":[],"sessions":[]}';

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

function promptEvent(): {
  type: string;
  systemPrompt: string;
  systemPromptOptions: { sections: Record<string, string> };
} {
  return {
    type: 'before_agent_start',
    systemPrompt: 'base prompt',
    systemPromptOptions: { sections: {} },
  };
}

describe('project_state tool', () => {
  it('exposes the exact read-only metadata and an optional projectId parameter', () => {
    const tool = createProjectStateTool({
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
    });

    expect(PROJECT_STATE_TOOL_NAME).toBe('project_state');
    expect(tool.name).toBe('project_state');
    expect(tool.label).toBe('Read Project State');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.join(' ')).toContain('current Projects and Sessions');
    expect(tool.promptGuidelines?.join(' ')).toContain('instead of assuming');
    expect(tool.promptGuidelines?.join(' ')).toContain('projectId');
    expect(tool.description).toContain('projectId');
    const schema = tool.parameters as unknown as {
      readonly type?: unknown;
      readonly properties?: Record<
        string,
        {
          readonly type?: unknown;
          readonly description?: unknown;
        }
      >;
      readonly required?: readonly string[];
    };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toEqual(['projectId']);
    expect(schema.properties?.['projectId']?.type).toBe('string');
    expect(schema.required ?? []).toEqual([]);
  });

  it('forwards an optional projectId filter and omits it when absent', async () => {
    const filters: ({ readonly projectId?: string } | undefined)[] = [];
    const tool = createProjectStateTool({
      requestProjectState: (filter) => {
        filters.push(filter);
        return Promise.resolve(EMPTY_PAYLOAD);
      },
    });

    await tool.execute('call-1', {}, undefined, undefined, toolContext);
    await tool.execute('call-2', { projectId: 'p_1' }, undefined, undefined, toolContext);

    expect(filters).toEqual([undefined, { projectId: 'p_1' }]);
  });

  it('returns exactly one text block with the main-supplied compact JSON payload', async () => {
    const payload =
      '{"projects":[{"id":"p_1","name":"Acme"}],"sessions":[{"id":"a1","title":"Alpha","projectId":"p_1","archived":false,"running":true,"focused":true,"modifiedAt":"2025-01-01T00:00:00.000Z"}]}';
    const tool = createProjectStateTool({ requestProjectState: () => Promise.resolve(payload) });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: payload }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('returns an isError result with no cached fallback when the request fails, times out or is malformed', async () => {
    let mode: 'ok' | 'reject' | 'invalid' = 'ok';
    const tool = createProjectStateTool({
      requestProjectState: () => {
        if (mode === 'reject') {
          return Promise.reject(new Error('timeout'));
        }
        if (mode === 'invalid') {
          return Promise.resolve('{}');
        }
        return Promise.resolve(EMPTY_PAYLOAD);
      },
    });

    const first = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(first.isError).toBeUndefined();
    expect(resultText(first)).toBe(EMPTY_PAYLOAD);

    mode = 'reject';
    const failed = await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(failed.isError).toBe(true);
    expect(failed.content).toEqual([{ type: 'text', text: PROJECT_STATE_UNAVAILABLE_TEXT }]);
    expect(resultText(failed)).not.toContain(EMPTY_PAYLOAD);
    expect(failed.details).toEqual({ ok: false });

    mode = 'invalid';
    const malformed = await tool.execute('call-3', {}, undefined, undefined, toolContext);
    expect(malformed.isError).toBe(true);
    expect(resultText(malformed)).toBe(PROJECT_STATE_UNAVAILABLE_TEXT);
  });
});

describe('Project pi extension', () => {
  it('registers project_state and injects the exact prompt section on every before_agent_start', async () => {
    let project: ProjectSummary | null = { id: 'p_acme', name: 'Acme', archived: false };
    const fake = createFakeExtensionApi();
    await createProjectExtension({
      readProjectContext: () => project,
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
    })(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual(['project_state']);
    expect(fake.beforeAgentStartHandler).toBeDefined();
    expect(fake.appended).toEqual([]);
    expect(fake.sentMessages).toEqual([]);

    const first = promptEvent();
    const firstResult = await fake.beforeAgentStartHandler?.(first, {});
    expect(firstResult).toBeUndefined();
    expect(first.systemPrompt).toBe('base prompt');
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      projectPromptContext({ id: 'p_acme', name: 'Acme', archived: false }),
    );
    expect('forceSystemPrompt' in first.systemPromptOptions).toBe(false);

    project = { id: 'p_acme', name: 'Acme Labs', archived: false };
    const renamed = promptEvent();
    const secondResult = await fake.beforeAgentStartHandler?.(renamed, {});
    expect(secondResult).toBeUndefined();
    expect(renamed.systemPrompt).toBe('base prompt');
    expect(renamed.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme Labs" (id: p_acme).',
        'A Project is a user-defined grouping of Sessions, independent of the Working Directory.',
        'Call project_state with projectId "p_acme" to read this Project and its Sessions, or without arguments for all Projects.',
        'Work on one feature branch per repo for the whole Project and open one PR per repo; do not commit to master or open per-ticket PRs to master unless the user explicitly asks.',
      ].join('\n'),
    );

    project = null;
    const moved = promptEvent();
    await fake.beforeAgentStartHandler?.(moved, {});
    expect(moved.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      [
        'Pocockpit Projects: This Session is not in a Project (Ungrouped).',
        'A Project is a user-defined grouping of Sessions, independent of the Working Directory.',
        'Call project_state to read the current Projects and Sessions.',
      ].join('\n'),
    );
  });
});
