import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  PROJECT_NOTES_TOOL_NAME,
  PROJECT_STATE_TOOL_NAME,
  createProjectExtension,
  createProjectNotesTool,
  createProjectStateTool,
} from '../src/main/project-extension';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_NOTES_UNGROUPED_TEXT,
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  projectPromptContext,
} from '../src/shared/project-context';
import type { ProjectSummary } from '../src/shared/project';
import { createFakeExtensionApi } from './fake-extension-api';

const toolContext = {} as unknown as ExtensionToolContext;
const EMPTY_PAYLOAD = '{"projects":[],"sessions":[]}';
const NO_NOTES_TEXT = 'Project "Acme" has no notes.';
const NOTES_TEXT = 'Project: Acme\nNotes:\nShip small PRs.\nAsk before reading notes.';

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

describe('project_notes tool', () => {
  it('exposes the exact read-only metadata and a zero-argument schema', () => {
    const tool = createProjectNotesTool({ requestProjectNotes: () => Promise.resolve('{}') });

    expect(PROJECT_NOTES_TOOL_NAME).toBe('project_notes');
    expect(tool.name).toBe('project_notes');
    expect(tool.label).toBe('Read Project Notes');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.join(' ')).toContain('project_notes');
    expect(tool.promptGuidelines?.join(' ')).toContain('never included in your prompt');
    expect(tool.description).toContain('Takes no arguments');
    expect(tool.description).toContain('never included in your prompt automatically');
    const schema = tool.parameters as unknown as {
      readonly type?: unknown;
      readonly properties?: Record<string, unknown>;
      readonly required?: readonly string[];
    };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toEqual([]);
    expect(schema.required ?? []).toEqual([]);
  });

  it('calls the requester with no arguments and returns the Project name and notes', async () => {
    const calls: number[] = [];
    const tool = createProjectNotesTool({
      requestProjectNotes: (...args: unknown[]) => {
        calls.push(args.length);
        return Promise.resolve(
          JSON.stringify({
            status: 'project',
            project: { id: 'p_acme', name: 'Acme' },
            notes: 'Ship small PRs.\nAsk before reading notes.',
          }),
        );
      },
    });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(calls).toEqual([0]);
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: NOTES_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('returns a clear no-notes message when the Project note is empty or whitespace', async () => {
    for (const notes of ['', '   ', ' \n\t ']) {
      const tool = createProjectNotesTool({
        requestProjectNotes: () =>
          Promise.resolve(
            JSON.stringify({
              status: 'project',
              project: { id: 'p_acme', name: 'Acme' },
              notes,
            }),
          ),
      });
      const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([{ type: 'text', text: NO_NOTES_TEXT }]);
      expect(result.details).toEqual({ ok: true });
    }
  });

  it('returns a clear Ungrouped message when the Session is not in a Project', async () => {
    const tool = createProjectNotesTool({
      requestProjectNotes: () => Promise.resolve('{"status":"ungrouped"}'),
    });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_NOTES_UNGROUPED_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('fails closed with no stale notes when the request rejects or the payload is malformed', async () => {
    let response: () => Promise<string> = () =>
      Promise.resolve(
        JSON.stringify({
          status: 'project',
          project: { id: 'p_acme', name: 'Acme' },
          notes: 'Ship small PRs.\nAsk before reading notes.',
        }),
      );
    const tool = createProjectNotesTool({ requestProjectNotes: () => response() });

    const first = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(first)).toBe(NOTES_TEXT);

    response = () => Promise.reject(new Error('timeout'));
    const rejected = await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(rejected.isError).toBe(true);
    expect(rejected.content).toEqual([{ type: 'text', text: PROJECT_NOTES_UNAVAILABLE_TEXT }]);
    expect(resultText(rejected)).not.toContain('Ship small PRs.');
    expect(rejected.details).toEqual({ ok: false });

    for (const payload of [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '{"status":"unknown"}',
      '{"status":"project"}',
      '{"status":"project","project":null,"notes":"x"}',
      '{"status":"project","project":{"id":"","name":"Acme"},"notes":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"  "},"notes":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"}}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"notes":7}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"notes":null}',
    ]) {
      response = () => Promise.resolve(payload);
      const malformed = await tool.execute('call-3', {}, undefined, undefined, toolContext);
      expect(malformed.isError).toBe(true);
      expect(resultText(malformed)).toBe(PROJECT_NOTES_UNAVAILABLE_TEXT);
      expect(malformed.details).toEqual({ ok: false });
    }
  });
});

describe('Project pi extension', () => {
  it('registers project_state and project_notes and injects the exact prompt section on every before_agent_start', async () => {
    let project: ProjectSummary | null = { id: 'p_acme', name: 'Acme', archived: false };
    const fake = createFakeExtensionApi();
    await createProjectExtension({
      readProjectContext: () => project,
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
      requestProjectNotes: () =>
        Promise.resolve(
          JSON.stringify({
            status: 'project',
            project: { id: 'p_acme', name: 'Acme' },
            notes: 'Ship small PRs.\nAsk before reading notes.',
          }),
        ),
    })(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual(['project_state', 'project_notes']);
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
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).not.toContain(
      'Ship small PRs.',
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
