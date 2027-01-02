import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  ALL_PROJECTS_TOOL_NAME,
  CURRENT_PROJECT_TOOL_NAME,
  PROJECT_NOTES_TOOL_NAME,
  PROJECT_TLDR_HARNESS_NOTE,
  PROJECT_TLDR_SET_INVALID_TEXT,
  PROJECT_TLDR_SET_SAVED_TEXT,
  PROJECT_TLDR_SET_UNGROUPED_TEXT,
  PROJECT_TLDR_TOOL_NAME,
  SET_PROJECT_TLDR_TOOL_NAME,
  createAllProjectsTool,
  createCurrentProjectTool,
  createProjectExtension,
  createProjectNotesTool,
  createProjectTldrTool,
  createSetProjectTldrTool,
} from '../src/main/project-extension';
import {
  CURRENT_PROJECT_UNGROUPED_TEXT,
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_NOTES_UNGROUPED_TEXT,
  PROJECT_PROMPT_SECTION_NAME,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNGROUPED_TEXT,
  projectPromptContext,
} from '../src/shared/project-context';
import type { ProjectSummary } from '../src/shared/project';
import { createFakeExtensionApi } from './fake-extension-api';

const toolContext = {} as unknown as ExtensionToolContext;
const EMPTY_PAYLOAD = '{"projects":[],"sessions":[]}';
const NO_NOTES_TEXT = 'Project "Acme" has no notes.';
const NOTES_TEXT = 'Project: Acme\nNotes:\nShip small PRs.\nAsk before reading notes.';
const TLDR_PARAGRAPH =
  'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
const TLDR_TEXT = `Project: Acme\nTL;DR:\n${TLDR_PARAGRAPH}`;
const NO_TLDR_TEXT = 'Project "Acme" has no TL;DR yet.';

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

describe('current_project tool', () => {
  const project = { id: 'p_1', name: 'Acme', archived: false };

  it('exposes the exact read-only metadata and a zero-argument schema', () => {
    const tool = createCurrentProjectTool({
      readProjectContext: () => project,
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
    });

    expect(CURRENT_PROJECT_TOOL_NAME).toBe('current_project');
    expect(tool.name).toBe('current_project');
    expect(tool.label).toBe('Read Current Project');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.join(' ')).toContain('current_project');
    expect(tool.promptGuidelines?.join(' ')).toContain('Ungrouped');
    expect(tool.description).toContain('current Pocockpit Project');
    const schema = tool.parameters as unknown as {
      readonly type?: unknown;
      readonly properties?: Record<string, unknown>;
      readonly required?: readonly string[];
    };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toEqual([]);
    expect(schema.required ?? []).toEqual([]);
  });

  it('requests the live current Project by id and returns the compact JSON payload', async () => {
    let current: ProjectSummary | null = project;
    const filters: ({ readonly projectId?: string } | undefined)[] = [];
    const payload =
      '{"projects":[{"id":"p_1","name":"Acme"}],"sessions":[{"id":"a1","title":"Alpha","projectId":"p_1","archived":false,"running":true,"focused":true,"modifiedAt":"2025-01-01T00:00:00.000Z"}]}';
    const tool = createCurrentProjectTool({
      readProjectContext: () => current,
      requestProjectState: (filter) => {
        filters.push(filter);
        return Promise.resolve(payload);
      },
    });

    const first = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(first.isError).toBeUndefined();
    expect(first.content).toEqual([{ type: 'text', text: payload }]);
    expect(first.details).toEqual({ ok: true });

    current = { id: 'p_2', name: 'Beta', archived: false };
    await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(filters).toEqual([{ projectId: 'p_1' }, { projectId: 'p_2' }]);
  });

  it('returns an Ungrouped message without requesting state when the Session is not in a Project', async () => {
    for (const current of [
      null,
      { id: '', name: 'Acme', archived: false },
      { id: 'p_1', name: '   ', archived: false },
    ]) {
      let requests = 0;
      const tool = createCurrentProjectTool({
        readProjectContext: () => current,
        requestProjectState: () => {
          requests += 1;
          return Promise.resolve(EMPTY_PAYLOAD);
        },
      });
      const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);
      expect(requests).toBe(0);
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([{ type: 'text', text: CURRENT_PROJECT_UNGROUPED_TEXT }]);
      expect(result.details).toEqual({ ok: true });
    }
  });

  it('fails closed with no cached fallback when the request rejects or is malformed', async () => {
    let mode: 'reject' | 'invalid' = 'reject';
    const tool = createCurrentProjectTool({
      readProjectContext: () => project,
      requestProjectState: () => {
        if (mode === 'reject') return Promise.reject(new Error('timeout'));
        return Promise.resolve('{}');
      },
    });

    const rejected = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(rejected.isError).toBe(true);
    expect(rejected.content).toEqual([{ type: 'text', text: PROJECT_STATE_UNAVAILABLE_TEXT }]);
    expect(rejected.details).toEqual({ ok: false });

    mode = 'invalid';
    const malformed = await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(malformed.isError).toBe(true);
    expect(resultText(malformed)).toBe(PROJECT_STATE_UNAVAILABLE_TEXT);
  });
});

describe('all_projects tool', () => {
  it('exposes the exact read-only metadata and a zero-argument schema', () => {
    const tool = createAllProjectsTool({
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
    });

    expect(ALL_PROJECTS_TOOL_NAME).toBe('all_projects');
    expect(tool.name).toBe('all_projects');
    expect(tool.label).toBe('Read All Projects');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptGuidelines?.join(' ')).toContain('all_projects');
    expect(tool.promptGuidelines?.join(' ')).toContain('current_project');
    const schema = tool.parameters as unknown as {
      readonly type?: unknown;
      readonly properties?: Record<string, unknown>;
      readonly required?: readonly string[];
    };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toEqual([]);
    expect(schema.required ?? []).toEqual([]);
  });

  it('requests all Projects with no filter and fails closed on errors', async () => {
    const filters: ({ readonly projectId?: string } | undefined)[] = [];
    let mode: 'ok' | 'reject' | 'invalid' = 'ok';
    const payload = '{"projects":[{"id":"p_1","name":"Acme"}],"sessions":[]}';
    const tool = createAllProjectsTool({
      requestProjectState: (filter) => {
        filters.push(filter);
        if (mode === 'reject') return Promise.reject(new Error('timeout'));
        if (mode === 'invalid') return Promise.resolve('{}');
        return Promise.resolve(payload);
      },
    });

    const ok = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(filters).toEqual([undefined]);
    expect(ok.isError).toBeUndefined();
    expect(ok.content).toEqual([{ type: 'text', text: payload }]);
    expect(ok.details).toEqual({ ok: true });

    mode = 'reject';
    const rejected = await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(rejected.isError).toBe(true);
    expect(resultText(rejected)).toBe(PROJECT_STATE_UNAVAILABLE_TEXT);
    expect(rejected.details).toEqual({ ok: false });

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

describe('project_tldr tool', () => {
  it('exposes the exact read-only metadata and a zero-argument schema', () => {
    const tool = createProjectTldrTool({ requestProjectTldr: () => Promise.resolve('{}') });

    expect(PROJECT_TLDR_TOOL_NAME).toBe('project_tldr');
    expect(tool.name).toBe('project_tldr');
    expect(tool.label).toBe('Read Project TLDR');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.join(' ')).toContain('project_tldr');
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

  it('calls the requester with no arguments and returns the current TLDR paragraph', async () => {
    const calls: number[] = [];
    const tool = createProjectTldrTool({
      requestProjectTldr: (...args: unknown[]) => {
        calls.push(args.length);
        return Promise.resolve(
          JSON.stringify({
            status: 'project',
            project: { id: 'p_acme', name: 'Acme' },
            paragraph: TLDR_PARAGRAPH,
          }),
        );
      },
    });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(calls).toEqual([0]);
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: TLDR_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('returns an explicit missing message when the Project has no TLDR', async () => {
    const tool = createProjectTldrTool({
      requestProjectTldr: () =>
        Promise.resolve(
          JSON.stringify({
            status: 'project',
            project: { id: 'p_acme', name: 'Acme' },
            paragraph: null,
          }),
        ),
    });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: NO_TLDR_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('returns a clear Ungrouped message when the Session is not in a Project', async () => {
    const tool = createProjectTldrTool({
      requestProjectTldr: () => Promise.resolve('{"status":"ungrouped"}'),
    });

    const result = await tool.execute('call-1', {}, undefined, undefined, toolContext);

    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_TLDR_UNGROUPED_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('fails closed with no cached TLDR when the request rejects or the payload is malformed', async () => {
    let response: () => Promise<string> = () =>
      Promise.resolve(
        JSON.stringify({
          status: 'project',
          project: { id: 'p_acme', name: 'Acme' },
          paragraph: TLDR_PARAGRAPH,
        }),
      );
    const tool = createProjectTldrTool({ requestProjectTldr: () => response() });

    const first = await tool.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(first)).toBe(TLDR_TEXT);

    response = () => Promise.reject(new Error('timeout'));
    const rejected = await tool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(rejected.isError).toBe(true);
    expect(rejected.content).toEqual([{ type: 'text', text: PROJECT_TLDR_UNAVAILABLE_TEXT }]);
    expect(resultText(rejected)).not.toContain(TLDR_PARAGRAPH);
    expect(rejected.details).toEqual({ ok: false });

    for (const payload of [
      '',
      'not json',
      '{}',
      '[]',
      'null',
      '{"status":"unknown"}',
      '{"status":"project"}',
      '{"status":"project","project":null,"paragraph":"x"}',
      '{"status":"project","project":{"id":"","name":"Acme"},"paragraph":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"  "},"paragraph":"x"}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"}}',
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"paragraph":7}',
    ]) {
      response = () => Promise.resolve(payload);
      const malformed = await tool.execute('call-3', {}, undefined, undefined, toolContext);
      expect(malformed.isError).toBe(true);
      expect(resultText(malformed)).toBe(PROJECT_TLDR_UNAVAILABLE_TEXT);
      expect(resultText(malformed)).not.toContain(TLDR_PARAGRAPH);
      expect(malformed.details).toEqual({ ok: false });
    }
  });
});

describe('set_project_tldr tool', () => {
  const project = { id: 'p_1', name: 'Acme', archived: false };

  it('exposes the exact metadata and a required paragraph schema', () => {
    const tool = createSetProjectTldrTool({
      readProjectContext: () => project,
      requestSetProjectTldr: () => Promise.resolve('{"status":"saved"}'),
    });

    expect(SET_PROJECT_TLDR_TOOL_NAME).toBe('set_project_tldr');
    expect(tool.name).toBe('set_project_tldr');
    expect(tool.label).toBe('Set Project TLDR');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.annotations).toEqual({
      readOnlyHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);
    const guidelines = tool.promptGuidelines?.join(' ') ?? '';
    expect(guidelines).toContain('set_project_tldr');
    expect(guidelines).toContain('Keep the Project TLDR current');
    expect(guidelines).toContain('as soon as the Project has no TLDR yet');
    expect(guidelines).toContain('purpose or scope');
    expect(guidelines).toContain('human asks');
    expect(guidelines).toContain('routine progress');
    expect(guidelines).not.toContain('only when');
    expect(tool.description).not.toContain('only when');
    expect(guidelines).toContain('project-tldr');
    expect(guidelines).toContain('Project Note');
    expect(guidelines).toContain('unchanged');
    expect(guidelines).toContain('synchronously');
    expect(tool.description).toContain('set_project_tldr');
    expect(tool.description).toContain('project-tldr');
    expect(tool.description).toContain('unchanged');
    expect(tool.description).toContain('synchronously');
    expect(tool.description).toContain('Ungrouped');
    const schema = tool.parameters as unknown as {
      readonly type?: unknown;
      readonly properties?: Record<string, { readonly type?: unknown }>;
      readonly required?: readonly string[];
    };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toEqual(['paragraph']);
    expect(schema.properties?.['paragraph']?.type).toBe('string');
    expect(schema.required ?? []).toEqual(['paragraph']);
  });

  it('validates and trims the paragraph before requesting a save', async () => {
    const requested: string[] = [];
    const tool = createSetProjectTldrTool({
      readProjectContext: () => project,
      requestSetProjectTldr: (paragraph) => {
        requested.push(paragraph);
        return Promise.resolve('{"status":"saved"}');
      },
    });

    const result = await tool.execute(
      'call-1',
      { paragraph: `  ${TLDR_PARAGRAPH}  ` },
      undefined,
      undefined,
      toolContext,
    );

    expect(requested).toEqual([TLDR_PARAGRAPH]);
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_TLDR_SET_SAVED_TEXT }]);
    expect(result.details).toEqual({ ok: true });
  });

  it('returns a fixable validation error without requesting a save for invalid paragraphs', async () => {
    const invalidParagraphs = [
      '',
      '   ',
      'First paragraph line.\nSecond line.',
      'TL;DR: Ships ledger sync.',
      'Project TLDR: Ships ledger sync.',
      '# Ships ledger sync',
      '- Ships ledger sync',
      Array.from({ length: 41 }, (_value, index) => `word${String(index + 1)}`).join(' '),
    ];
    for (const paragraph of invalidParagraphs) {
      let requests = 0;
      const tool = createSetProjectTldrTool({
        readProjectContext: () => project,
        requestSetProjectTldr: () => {
          requests += 1;
          return Promise.resolve('{"status":"saved"}');
        },
      });
      const result = await tool.execute('call-1', { paragraph }, undefined, undefined, toolContext);
      expect(requests).toBe(0);
      expect(result.isError).toBe(true);
      expect(result.details).toEqual({ ok: false });
      expect(resultText(result)).toBe(PROJECT_TLDR_SET_INVALID_TEXT);
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('1–40');
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('heading');
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('markdown');
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('bullets');
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('quotes');
      expect(PROJECT_TLDR_SET_INVALID_TEXT).toContain('multiple paragraphs');
    }
  });

  it('fails gracefully without requesting a save when the Session is ungrouped', async () => {
    for (const current of [
      null,
      { id: '', name: 'Acme', archived: false },
      { id: 'p_1', name: '   ', archived: false },
    ]) {
      let requests = 0;
      const tool = createSetProjectTldrTool({
        readProjectContext: () => current,
        requestSetProjectTldr: () => {
          requests += 1;
          return Promise.resolve('{"status":"saved"}');
        },
      });
      const result = await tool.execute(
        'call-1',
        { paragraph: TLDR_PARAGRAPH },
        undefined,
        undefined,
        toolContext,
      );
      expect(requests).toBe(0);
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([{ type: 'text', text: PROJECT_TLDR_SET_UNGROUPED_TEXT }]);
      expect(result.details).toEqual({ ok: true });
    }
  });

  it('returns an error when the save fails or the response is malformed or failed', async () => {
    let response: () => Promise<string> = () => Promise.reject(new Error('timeout'));
    const tool = createSetProjectTldrTool({
      readProjectContext: () => project,
      requestSetProjectTldr: () => response(),
    });

    const rejected = await tool.execute(
      'call-1',
      { paragraph: TLDR_PARAGRAPH },
      undefined,
      undefined,
      toolContext,
    );
    expect(rejected.isError).toBe(true);
    expect(rejected.details).toEqual({ ok: false });
    expect(resultText(rejected)).toBe(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);

    for (const payload of ['', 'not json', '{}', '{"status":"unknown"}', '{"status":"failed"}']) {
      response = () => Promise.resolve(payload);
      const failed = await tool.execute(
        'call-2',
        { paragraph: TLDR_PARAGRAPH },
        undefined,
        undefined,
        toolContext,
      );
      expect(failed.isError).toBe(true);
      expect(failed.details).toEqual({ ok: false });
      expect(resultText(failed)).toBe(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
    }

    response = () => Promise.resolve('{"status":"ungrouped"}');
    const ungrouped = await tool.execute(
      'call-3',
      { paragraph: TLDR_PARAGRAPH },
      undefined,
      undefined,
      toolContext,
    );
    expect(ungrouped.isError).toBeUndefined();
    expect(resultText(ungrouped)).toBe(PROJECT_TLDR_SET_UNGROUPED_TEXT);
    expect(ungrouped.details).toEqual({ ok: true });
  });

  it('includes harness prompt guidance for the positive TLDR trigger, the project-tldr subagent and manual saves', () => {
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('Keep the Project TLDR current');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('as soon as a Project has no TLDR yet');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('set_project_tldr');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('project-tldr');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('purpose or scope');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('human asks');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('routine progress');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('Project Note');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('unchanged');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('Children have no Project tools');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('synchronously');
    expect(PROJECT_TLDR_HARNESS_NOTE).toContain('Ungrouped');
    expect(PROJECT_TLDR_HARNESS_NOTE).not.toContain('only when');
  });
});

describe('Project pi extension', () => {
  it('registers current_project, all_projects, project_notes, set_project_tldr and project_tldr and injects the exact prompt section on every before_agent_start', async () => {
    let project: ProjectSummary | null = { id: 'p_acme', name: 'Acme', archived: false };
    let tldrCalls = 0;
    const setCalls: string[] = [];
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
      requestProjectTldr: () => {
        tldrCalls += 1;
        return Promise.resolve(
          JSON.stringify({
            status: 'project',
            project: { id: 'p_acme', name: 'Acme' },
            paragraph: TLDR_PARAGRAPH,
          }),
        );
      },
      requestSetProjectTldr: (paragraph) => {
        setCalls.push(paragraph);
        return Promise.resolve('{"status":"saved"}');
      },
    })(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual([
      'current_project',
      'all_projects',
      'project_notes',
      'set_project_tldr',
      'project_tldr',
    ]);
    expect(tldrCalls).toBe(0);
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
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toContain(
      'This Project has no TLDR yet',
    );
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).not.toContain(
      'Ship small PRs.',
    );
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).not.toContain(
      TLDR_PARAGRAPH,
    );
    expect('forceSystemPrompt' in first.systemPromptOptions).toBe(false);

    const setTool = fake.registered.find((tool) => tool.name === 'set_project_tldr');
    if (setTool === undefined) {
      throw new Error('set_project_tldr was not registered');
    }
    const saved = await setTool.execute(
      'call-1',
      { paragraph: TLDR_PARAGRAPH },
      undefined,
      undefined,
      toolContext,
    );
    expect(setCalls).toEqual([TLDR_PARAGRAPH]);
    expect(resultText(saved)).toBe(PROJECT_TLDR_SET_SAVED_TEXT);
    expect(fake.appended).toEqual([]);

    const tldrTool = fake.registered.find((tool) => tool.name === 'project_tldr');
    if (tldrTool === undefined) {
      throw new Error('project_tldr was not registered');
    }
    const tldrResult = await tldrTool.execute('call-2', {}, undefined, undefined, toolContext);
    expect(tldrCalls).toBe(1);
    expect(resultText(tldrResult)).toBe(TLDR_TEXT);

    project = { id: 'p_acme', name: 'Acme Labs', archived: false, hasTldr: true };
    const renamed = promptEvent();
    const secondResult = await fake.beforeAgentStartHandler?.(renamed, {});
    expect(secondResult).toBeUndefined();
    expect(renamed.systemPrompt).toBe('base prompt');
    expect(renamed.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme Labs" (id: p_acme).',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
    expect(renamed.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).not.toContain(
      'This Project has no TLDR yet',
    );

    project = null;
    const moved = promptEvent();
    await fake.beforeAgentStartHandler?.(moved, {});
    expect(moved.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      [
        'Pocockpit Projects: This Session is not in a Project (Ungrouped).',
        'No Project applies to this Session: it is not a member of any Project, and none of the Project Directory, Project Branch, or Project workflow rules apply.',
        'Call all_projects to read the current Projects and Sessions.',
      ].join('\n'),
    );
    expect(tldrCalls).toBe(1);
  });

  it('updates the no-TLDR line on each before_agent_start as the Project TLDR presence changes', async () => {
    let project: ProjectSummary | null = {
      id: 'p_acme',
      name: 'Acme',
      archived: false,
      hasTldr: false,
    };
    const fake = createFakeExtensionApi();
    await createProjectExtension({
      readProjectContext: () => project,
      requestProjectState: () => Promise.resolve(EMPTY_PAYLOAD),
      requestProjectNotes: () => Promise.resolve('{"status":"ungrouped"}'),
      requestProjectTldr: () => Promise.resolve('{"status":"ungrouped"}'),
      requestSetProjectTldr: () => Promise.resolve('{"status":"saved"}'),
    })(fake.api);

    const first = promptEvent();
    await fake.beforeAgentStartHandler?.(first, {});
    expect(first.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toContain(
      'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
    );

    project = { id: 'p_acme', name: 'Acme', archived: false, hasTldr: true };
    const second = promptEvent();
    await fake.beforeAgentStartHandler?.(second, {});
    expect(second.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toBe(
      [
        'Pocockpit Projects: This Session belongs to Project "Acme" (id: p_acme).',
        'Call current_project to read this Project and its Sessions; call all_projects only when a cross-Project overview is requested.',
        "Work happens on the Project Branch in each repo this Project touches; Slice PRs target the Project Branch; open each repo's Project Pull Request early as a Draft when the Branch is first pushed and mark it ready when the Project's work is done; do not target default branches without explicit user request.",
      ].join('\n'),
    );
    expect(second.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).not.toContain(
      'This Project has no TLDR yet',
    );

    project = { id: 'p_acme', name: 'Acme', archived: false, hasTldr: false };
    const third = promptEvent();
    await fake.beforeAgentStartHandler?.(third, {});
    expect(third.systemPromptOptions.sections[PROJECT_PROMPT_SECTION_NAME]).toContain(
      'This Project has no TLDR yet — produce one with the project-tldr subagent and save it with set_project_tldr.',
    );
  });
});
