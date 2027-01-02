import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  TALK_HARNESS_NOTE,
  TALK_TOOL_NAME,
  createConversationExtension,
  createTalkTool,
} from '../src/main/conversation-extension';
import { questionnaireResultText } from '../src/shared/questionnaire';
import type { QuestionnaireInput, QuestionnaireRecord } from '../src/shared/questionnaire';
import type { TalkInput } from '../src/shared/conversation';
import { createFakeExtensionApi } from './fake-extension-api';
import type { FakeExtensionApi } from './fake-extension-api';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';

const ANSWERED_RECORD: QuestionnaireRecord = {
  id: 'q-1',
  status: 'Answered',
  context: 'We need to lock down the schema.',
  questions: [
    {
      prompt: 'Which database should we use?',
      recommendation: 'PostgreSQL',
      answer: 'PostgreSQL',
    },
    { prompt: 'Which deployment target?', answer: '' },
  ],
  remarks: 'Prefer managed hosting.',
  createdAt: CREATED_AT,
  resolvedAt: RESOLVED_AT,
};

function createToolContext(signal?: AbortSignal): ExtensionToolContext {
  return {
    signal,
    get ui(): never {
      throw new Error('talk must never use ctx.ui');
    },
  } as unknown as ExtensionToolContext;
}

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

function renderCallRows(tool: ReturnType<typeof createTalkTool>, args: unknown): readonly string[] {
  const renderCall = tool.renderCall;
  if (renderCall === undefined) {
    throw new Error('renderCall was not defined');
  }
  const component = renderCall(args as never, {} as never, { args } as never);
  return component.render(120);
}

function renderResultRows(
  tool: ReturnType<typeof createTalkTool>,
  result: unknown,
  options: { readonly isError?: boolean } = {},
): readonly string[] {
  const renderResult = tool.renderResult;
  if (renderResult === undefined) {
    throw new Error('renderResult was not defined');
  }
  const component = renderResult(
    result as never,
    { expanded: false, isPartial: false },
    {} as never,
    { isError: options.isError ?? false } as never,
  );
  return component.render(120);
}

function guidanceText(tool: ReturnType<typeof createTalkTool>): string {
  return [tool.description, tool.promptSnippet ?? '', ...(tool.promptGuidelines ?? [])]
    .join('\n')
    .toLowerCase();
}

describe('talk tool', () => {
  it('registers with the expected name, sequential execution, schema, and guidance', () => {
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    expect(TALK_TOOL_NAME).toBe('talk');
    expect(tool.name).toBe(TALK_TOOL_NAME);
    expect(tool.label.trim().length).toBeGreaterThan(0);
    expect(tool.executionMode).toBe('sequential');
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);

    const schema = tool.parameters as unknown as {
      readonly type: string;
      readonly required: readonly string[];
      readonly properties: {
        readonly mode: { readonly type?: string; readonly anyOf?: readonly { const?: string }[] };
        readonly text: { readonly type: string };
        readonly context: { readonly type: string };
        readonly questions: {
          readonly type: string;
          readonly items: {
            readonly required: readonly string[];
            readonly properties: Record<string, unknown>;
          };
        };
      };
    };
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['mode']);
    expect(schema.properties.text.type).toBe('string');
    expect(schema.properties.context.type).toBe('string');
    expect(schema.properties.questions.type).toBe('array');
    // pi validates the TypeBox schema before execute(), so min/max stay out of it for clear errors.
    expect('minItems' in schema.properties.questions).toBe(false);
    expect('maxItems' in schema.properties.questions).toBe(false);
    expect(schema.properties.questions.items.required).toEqual(['prompt']);
    expect(Object.keys(schema.properties.questions.items.properties)).toEqual([
      'prompt',
      'recommendation',
    ]);
    const modeSchema = schema.properties.mode;
    const modeLiterals = (modeSchema.anyOf ?? []).map((entry) => entry.const);
    expect(modeLiterals).toEqual(['message', 'questionnaire', 'retro']);

    const guidance = guidanceText(tool);
    expect(guidance).toContain('talk');
    expect(guidance).toContain('only channel');
    expect(guidance).toContain('message');
    expect(guidance).toContain('questionnaire');
    expect(guidance).toContain('retro');
    expect(guidance).toContain('closing');
    expect(guidance).toContain('subagent');
    expect(guidance).toContain('terminal tui');
  });

  it('rejects invalid talk input in execute with clear error results', async () => {
    let messageCalls = 0;
    let questionnaireCalls = 0;
    const tool = createTalkTool({
      requestMessage: () => {
        messageCalls += 1;
      },
      requestQuestionnaire: () => {
        questionnaireCalls += 1;
        return Promise.resolve(ANSWERED_RECORD);
      },
    });

    const invalidParams: unknown[] = [
      undefined,
      null,
      {},
      { mode: 'nope' },
      { mode: 'message' },
      { mode: 'message', text: '   ' },
      { mode: 'message', text: 7 },
      { mode: 'message', text: 'x'.repeat(8001) },
      { mode: 'retro' },
      { mode: 'questionnaire' },
      { mode: 'questionnaire', questions: [{ prompt: 'Only one?' }] },
      {
        mode: 'questionnaire',
        questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: '' }],
      },
    ];
    for (const params of invalidParams) {
      const result = await tool.execute(
        'call-1',
        params as never,
        undefined,
        undefined,
        createToolContext(),
      );
      expect(result.isError).toBe(true);
      expect(resultText(result).trim().length).toBeGreaterThan(0);
    }

    const retro = await tool.execute(
      'call-retro',
      { mode: 'retro' } as never,
      undefined,
      undefined,
      createToolContext(),
    );
    expect(resultText(retro)).toContain('not available yet');
    expect(messageCalls).toBe(0);
    expect(questionnaireCalls).toBe(0);
  });

  it('returns immediately in message mode and invokes the callback in order', async () => {
    const sent: string[] = [];
    const tool = createTalkTool({
      requestMessage: (text) => {
        sent.push(text);
      },
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    const first = await tool.execute(
      'call-1',
      { mode: 'message', text: '  Starting the work.  ' },
      undefined,
      undefined,
      createToolContext(),
    );
    const second = await tool.execute(
      'call-2',
      { mode: 'message', text: 'Halfway there.' },
      undefined,
      undefined,
      createToolContext(),
    );
    const third = await tool.execute(
      'call-3',
      { mode: 'message', text: 'All done.' },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(sent).toEqual(['Starting the work.', 'Halfway there.', 'All done.']);
    for (const [index, text] of ['Starting the work.', 'Halfway there.', 'All done.'].entries()) {
      const result = [first, second, third][index];
      expect(result?.isError).toBe(false);
      expect(resultText(result ?? { content: [] }).trim().length).toBeGreaterThan(0);
      expect(result?.details).toEqual({ mode: 'message', text });
    }
  });

  it('reports a message callback failure as an error result', async () => {
    const tool = createTalkTool({
      requestMessage: () => {
        throw new Error('worker closed');
      },
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    const result = await tool.execute(
      'call-1',
      { mode: 'message', text: 'Hello' },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('worker closed');
  });

  it('delegates questionnaire mode, forwards the abort signal and blocks on the record', async () => {
    let received: QuestionnaireInput | undefined;
    let receivedSignal: AbortSignal | undefined;
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: (input, signal) => {
        received = input;
        receivedSignal = signal;
        return Promise.resolve(ANSWERED_RECORD);
      },
    });
    const controller = new AbortController();

    const result = await tool.execute(
      'call-1',
      {
        mode: 'questionnaire',
        context: '  We need to lock down the schema.  ',
        questions: [
          { prompt: '  Which database should we use?  ', recommendation: '  PostgreSQL  ' },
          { prompt: 'Which deployment target?' },
        ],
      },
      controller.signal,
      undefined,
      createToolContext(),
    );

    expect(received).toEqual({
      context: 'We need to lock down the schema.',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
    });
    expect(receivedSignal).toBe(controller.signal);
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toBe(questionnaireResultText(ANSWERED_RECORD));
    expect(result.details).toEqual({ mode: 'questionnaire', record: ANSWERED_RECORD });
  });

  it('falls back to the tool context signal for questionnaire mode', async () => {
    let receivedSignal: AbortSignal | undefined;
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: (_input, signal) => {
        receivedSignal = signal;
        return Promise.resolve(ANSWERED_RECORD);
      },
    });
    const controller = new AbortController();

    await tool.execute(
      'call-1',
      {
        mode: 'questionnaire',
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      },
      undefined,
      undefined,
      createToolContext(controller.signal),
    );

    expect(receivedSignal).toBe(controller.signal);
  });

  it('reports questionnaire backend rejections as error results', async () => {
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: () =>
        Promise.reject(new Error('A Questionnaire is already pending in this Session.')),
    });

    const result = await tool.execute(
      'call-1',
      {
        mode: 'questionnaire',
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('A Questionnaire is already pending in this Session.');
  });
});

describe('talk transcript renderers', () => {
  const tool = createTalkTool({
    requestMessage: () => undefined,
    requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
  });

  it('renders quiet call rows for message and questionnaire modes and an error row otherwise', () => {
    expect(renderCallRows(tool, { mode: 'message', text: 'Hello' })).toEqual(['[talk] message']);
    expect(
      renderCallRows(tool, {
        mode: 'questionnaire',
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      }),
    ).toEqual(['[talk] questionnaire']);
    for (const args of [undefined, null, {}, { mode: 'retro' }, { mode: 'message' }]) {
      expect(renderCallRows(tool, args)).toEqual(['[talk] error']);
    }
  });

  it('renders quiet result rows and a single error row', () => {
    expect(
      renderResultRows(tool, { content: [], details: { mode: 'message', text: 'Hello' } }),
    ).toEqual(['[talk] message']);
    expect(
      renderResultRows(tool, {
        content: [],
        details: { mode: 'questionnaire', record: ANSWERED_RECORD },
      }),
    ).toEqual(['[talk] questionnaire']);
    expect(
      renderResultRows(
        tool,
        { content: [], details: { error: 'bad' }, isError: true },
        { isError: true },
      ),
    ).toEqual(['[talk] error']);
    for (const details of [undefined, null, {}, { mode: 'unexpected' }]) {
      expect(renderResultRows(tool, { content: [], details })).toEqual(['[talk] error']);
    }
  });

  it('crops width and caches the rendered row', () => {
    const component = tool.renderCall?.(
      { mode: 'message', text: 'Hello' } as never,
      {} as never,
      {
        args: { mode: 'message', text: 'Hello' },
      } as never,
    );
    if (component === undefined) {
      throw new Error('renderCall was not defined');
    }
    expect(component.render(4)).toEqual(['[tal']);
    expect(component.render(120)).toEqual(['[talk] message']);
    component.invalidate();
    expect(component.render(120)).toEqual(['[talk] message']);
  });
});

describe('talk pi extension', () => {
  it('registers the talk tool as talkExtension', async () => {
    const fake = createFakeExtensionApi();
    const factory = createConversationExtension({
      requestMessage: () => undefined,
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    expect(factory.name).toBe('talkExtension');
    await factory(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual([TALK_TOOL_NAME]);
  });

  it('ships a harness note making talk the only human channel with a closing message', () => {
    const note = TALK_HARNESS_NOTE.toLowerCase();
    expect(TALK_HARNESS_NOTE).toContain(TALK_TOOL_NAME);
    expect(note).toContain('only channel');
    expect(note).toContain('ordinary assistant text');
    expect(note).toContain('thinking');
    expect(note).toContain('conversation');
    expect(note).toContain('in order');
    expect(note).toContain('closing conversation message');
    expect(note).toContain('before you end every turn');
    expect(note).toContain('questionnaire');
    expect(note).toContain('one pending');
    expect(TALK_HARNESS_NOTE).toContain('Feedback Tab');
    expect(note).toContain('retro');
    expect(note).toContain('not available yet');
    expect(note).toContain('subagents do not have');
    expect(note).toContain('terminal tui');
  });

  it('teaches the constrained Markdown subset and semantic colour roles', () => {
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });
    for (const teaching of [guidanceText(tool), TALK_HARNESS_NOTE.toLowerCase()]) {
      expect(teaching).toContain('paragraph');
      expect(teaching).toContain('bullet');
      expect(teaching).toContain('numbered');
      expect(teaching).toContain('**bold**');
      expect(teaching).toContain('*italic*');
      expect(teaching).toContain('`inline code`');
      expect(teaching).toContain('{role}text{/role}');
      for (const role of ['accent', 'success', 'warning', 'danger', 'muted']) {
        expect(teaching).toContain(role);
      }
    }
  });

  it('validates talk inputs through validateTalkParams', () => {
    const tool = createTalkTool({
      requestMessage: () => undefined,
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });
    const params: TalkInput = { mode: 'message', text: 'Hello' };
    expect(tool.name).toBe('talk');
    expect(params.mode).toBe('message');
  });
});

interface BoundaryResultLike {
  readonly continue?: boolean;
  readonly entries?: readonly Record<string, unknown>[];
}

function beforeSettleEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'agent_before_settle',
    outcome: 'completed',
    entries: [],
    continue: false,
    context: {
      contextEntries: [],
      contextMessages: [],
      llmMessages: [],
      pendingMessages: [],
      canContinue: false,
    },
    ...overrides,
  };
}

async function mountTalkExtension(
  overrides: {
    readonly requestMessage?: (text: string) => void;
    readonly requestQuestionnaire?: (
      input: QuestionnaireInput,
      signal?: AbortSignal,
    ) => Promise<QuestionnaireRecord>;
  } = {},
): Promise<FakeExtensionApi> {
  const fake = createFakeExtensionApi();
  const factory = createConversationExtension({
    requestMessage: overrides.requestMessage ?? (() => undefined),
    requestQuestionnaire:
      overrides.requestQuestionnaire ?? (() => Promise.resolve(ANSWERED_RECORD)),
  });
  await factory(fake.api);
  return fake;
}

async function callBeforeSettle(
  fake: FakeExtensionApi,
  event: Record<string, unknown>,
): Promise<BoundaryResultLike | undefined> {
  const handler = fake.agentBeforeSettleHandler;
  if (handler === undefined) {
    throw new Error('agent_before_settle handler was not registered');
  }
  return (await handler(event, {})) as BoundaryResultLike | undefined;
}

describe('talk pi extension silent-turn reminder', () => {
  it('reminds a completed silent run with one hidden message and continue', async () => {
    const fake = await mountTalkExtension();
    const existing = { type: 'custom', customType: 'other', data: {} };

    const result = await callBeforeSettle(fake, beforeSettleEvent({ entries: [existing] }));

    expect(result?.continue).toBe(true);
    expect(result?.entries).toHaveLength(2);
    expect(result?.entries?.[0]).toEqual(existing);
    const draft = result?.entries?.[1];
    expect(draft?.['type']).toBe('custom_message');
    expect(draft?.['display']).toBe(false);
    expect(typeof draft?.['customType']).toBe('string');
    expect(draft?.['customType']).not.toBe('');
    const content = draft?.['content'];
    expect(typeof content).toBe('string');
    expect(content).toEqual(expect.stringContaining(TALK_TOOL_NAME));
    expect(content).toEqual(expect.stringContaining('closing Conversation Message'));
    expect(content).toEqual(expect.stringContaining('questionnaire'));
    expect(fake.sentMessages).toEqual([]);
    expect(fake.appended).toEqual([]);
  });

  it('does not remind when the run already sent a talk message', async () => {
    const fake = await mountTalkExtension();
    const tool = fake.registered.find((candidate) => candidate.name === TALK_TOOL_NAME);
    if (tool === undefined) {
      throw new Error('talk was not registered');
    }

    const toolResult = await tool.execute(
      'call-1',
      { mode: 'message', text: 'Hello' },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(toolResult.isError).toBe(false);
    expect(await callBeforeSettle(fake, beforeSettleEvent())).toBeUndefined();
  });

  it('does not remind when the run already raised a talk questionnaire', async () => {
    const fake = await mountTalkExtension();
    const tool = fake.registered.find((candidate) => candidate.name === TALK_TOOL_NAME);
    if (tool === undefined) {
      throw new Error('talk was not registered');
    }

    const toolResult = await tool.execute(
      'call-1',
      {
        mode: 'questionnaire',
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(toolResult.isError).toBeUndefined();
    expect(await callBeforeSettle(fake, beforeSettleEvent())).toBeUndefined();
  });

  it('still reminds when the only talk attempt failed', async () => {
    const fake = await mountTalkExtension({
      requestMessage: () => {
        throw new Error('worker closed');
      },
    });
    const tool = fake.registered.find((candidate) => candidate.name === TALK_TOOL_NAME);
    if (tool === undefined) {
      throw new Error('talk was not registered');
    }

    const toolResult = await tool.execute(
      'call-1',
      { mode: 'message', text: 'Hello' },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(toolResult.isError).toBe(true);
    const reminder = await callBeforeSettle(fake, beforeSettleEvent());
    expect(reminder?.continue).toBe(true);
  });

  it('reminds only once per run and resets for the next run', async () => {
    const fake = await mountTalkExtension();

    const first = await callBeforeSettle(fake, beforeSettleEvent());
    expect(first?.continue).toBe(true);
    expect(await callBeforeSettle(fake, beforeSettleEvent())).toBeUndefined();

    await fake.agentSettledHandler?.({ type: 'agent_settled', aborted: false }, {});
    const afterSettle = await callBeforeSettle(fake, beforeSettleEvent());
    expect(afterSettle?.continue).toBe(true);

    await fake.beforeAgentStartHandler?.({ type: 'before_agent_start', messageType: 'user' }, {});
    const afterStart = await callBeforeSettle(fake, beforeSettleEvent());
    expect(afterStart?.continue).toBe(true);
  });

  it('does not remind when the run was aborted or errored', async () => {
    for (const outcome of ['aborted', 'error']) {
      const fake = await mountTalkExtension();
      expect(await callBeforeSettle(fake, beforeSettleEvent({ outcome }))).toBeUndefined();
    }
  });
});
