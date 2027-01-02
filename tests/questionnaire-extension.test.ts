import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  QUESTIONNAIRE_HARNESS_NOTE,
  QUESTIONNAIRE_TOOL_NAME,
  createQuestionnaireExtension,
  createQuestionnaireTool,
} from '../src/main/questionnaire-extension';
import {
  QUESTIONNAIRE_CONTEXT_MAX_LENGTH,
  QUESTIONNAIRE_MAX_QUESTIONS,
  questionnaireDismissedTranscriptRow,
  questionnairePendingTranscriptRow,
  questionnaireResultText,
  questionnaireStaleTranscriptRow,
  questionnaireSubmittedTranscriptRow,
  questionnaireToolDetails,
} from '../src/shared/questionnaire';
import type { QuestionnaireInput, QuestionnaireRecord } from '../src/shared/questionnaire';
import { createFakeExtensionApi } from './fake-extension-api';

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

const DISMISSED_RECORD: QuestionnaireRecord = {
  id: 'q-2',
  status: 'Dismissed',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
  createdAt: CREATED_AT,
  resolvedAt: RESOLVED_AT,
};

const STALE_RECORD: QuestionnaireRecord = {
  id: 'q-3',
  status: 'Stale',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
  createdAt: CREATED_AT,
  resolvedAt: RESOLVED_AT,
};

function createToolContext(signal?: AbortSignal): ExtensionToolContext {
  return {
    signal,
    get ui(): never {
      throw new Error('questionnaire must never use ctx.ui');
    },
  } as unknown as ExtensionToolContext;
}

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

function renderCallRows(
  tool: ReturnType<typeof createQuestionnaireTool>,
  args: unknown,
): readonly string[] {
  const renderCall = tool.renderCall;
  if (renderCall === undefined) {
    throw new Error('renderCall was not defined');
  }
  const component = renderCall(args as never, {} as never, { args } as never);
  return component.render(120);
}

function renderResultRows(
  tool: ReturnType<typeof createQuestionnaireTool>,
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

function guidanceText(tool: ReturnType<typeof createQuestionnaireTool>): string {
  return [tool.description, tool.promptSnippet ?? '', ...(tool.promptGuidelines ?? [])]
    .join('\n')
    .toLowerCase();
}

describe('questionnaire tool', () => {
  it('registers with the expected name, sequential execution, schema, and guidance', () => {
    const tool = createQuestionnaireTool({
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    expect(QUESTIONNAIRE_TOOL_NAME).toBe('questionnaire');
    expect(tool.name).toBe(QUESTIONNAIRE_TOOL_NAME);
    expect(tool.label.trim().length).toBeGreaterThan(0);
    expect(tool.executionMode).toBe('sequential');
    expect(tool.promptSnippet?.trim().length).toBeGreaterThan(0);
    expect(tool.promptGuidelines?.length ?? 0).toBeGreaterThan(0);

    const schema = tool.parameters as unknown as {
      readonly type: string;
      readonly required: readonly string[];
      readonly properties: {
        readonly context: {
          readonly type: string;
          readonly description?: string;
          readonly maxLength?: number;
        };
        readonly questions: {
          readonly type: string;
          readonly description: string;
          readonly items: {
            readonly required: readonly string[];
            readonly properties: Record<string, unknown>;
          };
        };
      };
    };
    expect(schema.type).toBe('object');
    expect(schema.required).toEqual(['questions']);
    expect(schema.properties.context).toMatchObject({
      type: 'string',
      maxLength: QUESTIONNAIRE_CONTEXT_MAX_LENGTH,
    });
    expect(schema.properties.context.description).toBe(
      `Optional short context note shown above the Questions to explain why they are being asked. Maximum ${String(QUESTIONNAIRE_CONTEXT_MAX_LENGTH)} characters; longer context is rejected.`,
    );
    expect(schema.properties.questions.type).toBe('array');
    expect(schema.properties.questions.description).toContain('Two or more Questions');
    // pi validates the TypeBox schema before execute(), so min/max stay out of it for clear errors.
    expect('minItems' in schema.properties.questions).toBe(false);
    expect('maxItems' in schema.properties.questions).toBe(false);
    expect(schema.properties.questions.items.required).toEqual(['prompt']);
    expect(Object.keys(schema.properties.questions.items.properties)).toEqual([
      'prompt',
      'recommendation',
    ]);

    const guidance = guidanceText(tool);
    expect(guidance).toContain('two or more');
    expect(guidance).toContain('single question');
    expect(guidance).toContain('ordinary chat');
    expect(guidance).toContain('one questionnaire');
    expect(guidance).toContain('pending');
    expect(guidance).toContain('subagent');
    expect(guidance).toContain('wait');
    expect(guidance).toContain('de-duplicate');
    expect(guidance).toContain('recommendation');
    expect(guidance).toContain('context');
    expect(guidance).toContain('partial');
    expect(guidance).toContain('terminal tui');
  });

  it('rejects invalid parameters without calling the backend or ctx.ui', async () => {
    let calls = 0;
    const tool = createQuestionnaireTool({
      requestQuestionnaire: () => {
        calls += 1;
        return Promise.resolve(ANSWERED_RECORD);
      },
    });

    const singleQuestion = await tool.execute(
      'call-1',
      { questions: [{ prompt: 'Only one?' }] },
      undefined,
      undefined,
      createToolContext(),
    );
    const zeroQuestions = await tool.execute(
      'call-2',
      { questions: [] },
      undefined,
      undefined,
      createToolContext(),
    );
    const tooManyQuestions = await tool.execute(
      'call-2b',
      {
        questions: Array.from({ length: QUESTIONNAIRE_MAX_QUESTIONS + 1 }, (_, index) => ({
          prompt: `Question ${String(index + 1)}?`,
        })),
      },
      undefined,
      undefined,
      createToolContext(),
    );
    for (const params of [
      {},
      { questions: 'nope' },
      { questions: [{ prompt: 'First?' }, { prompt: '   ' }] },
      { questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: '' }] },
      { context: '', questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
    ]) {
      const result = await tool.execute(
        'call-3',
        params as never,
        undefined,
        undefined,
        createToolContext(),
      );
      expect(result.isError).toBe(true);
      expect(resultText(result).trim().length).toBeGreaterThan(0);
    }

    expect(calls).toBe(0);
    for (const result of [singleQuestion, zeroQuestions]) {
      expect(result.isError).toBe(true);
      expect(resultText(result)).toBe(
        'A Questionnaire needs at least two Questions; ask a single question in chat instead.',
      );
    }
    expect(tooManyQuestions.isError).toBe(true);
    expect(resultText(tooManyQuestions)).toBe('A Questionnaire can have at most 20 Questions.');
  });

  it('normalizes valid params, forwards the signal, and returns the Answered prose and details', async () => {
    let received: QuestionnaireInput | undefined;
    let receivedSignal: AbortSignal | undefined;
    const tool = createQuestionnaireTool({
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
    expect(result.details).toEqual(questionnaireToolDetails(ANSWERED_RECORD));
  });

  it('falls back to the tool context signal when execute receives no signal', async () => {
    let receivedSignal: AbortSignal | undefined;
    const tool = createQuestionnaireTool({
      requestQuestionnaire: (_input, signal) => {
        receivedSignal = signal;
        return Promise.resolve(ANSWERED_RECORD);
      },
    });
    const controller = new AbortController();

    await tool.execute(
      'call-1',
      {
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      },
      undefined,
      undefined,
      createToolContext(controller.signal),
    );

    expect(receivedSignal).toBe(controller.signal);
  });

  it('returns quiet non-error results for Dismissed and Stale records', async () => {
    for (const record of [DISMISSED_RECORD, STALE_RECORD]) {
      const tool = createQuestionnaireTool({
        requestQuestionnaire: () => Promise.resolve(record),
      });
      const result = await tool.execute(
        'call-1',
        { questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
        undefined,
        undefined,
        createToolContext(),
      );

      expect(result.isError).toBeUndefined();
      expect(resultText(result)).toBe(questionnaireResultText(record));
      expect(result.details).toEqual(questionnaireToolDetails(record));
    }
  });

  it('reports backend rejections as error results with the error message', async () => {
    const tool = createQuestionnaireTool({
      requestQuestionnaire: () =>
        Promise.reject(new Error('A Questionnaire is already pending in this Session.')),
    });

    const result = await tool.execute(
      'call-1',
      { questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('A Questionnaire is already pending in this Session.');
  });
});

describe('questionnaire transcript renderers', () => {
  const tool = createQuestionnaireTool({
    requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
  });

  it('renders the pending row for a valid call', () => {
    expect(
      renderCallRows(tool, {
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }, { prompt: 'Third?' }],
      }),
    ).toEqual([questionnairePendingTranscriptRow(3)]);
  });

  it('does not crash on partial or invalid call arguments', () => {
    for (const args of [
      undefined,
      null,
      {},
      { questions: [] },
      { questions: [{ prompt: '1?' }] },
    ]) {
      const rows = renderCallRows(tool, args);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  it('renders submitted, dismissed, and stale result rows using the shared helpers', () => {
    const partial: QuestionnaireRecord = {
      ...ANSWERED_RECORD,
      questions: [
        { prompt: 'First?', answer: 'One' },
        { prompt: 'Second?', answer: '   ' },
      ],
    };
    expect(
      renderResultRows(tool, {
        content: [{ type: 'text', text: questionnaireResultText(ANSWERED_RECORD) }],
        details: questionnaireToolDetails(ANSWERED_RECORD),
      }),
    ).toEqual([questionnaireSubmittedTranscriptRow(ANSWERED_RECORD)]);
    expect(
      renderResultRows(tool, {
        content: [],
        details: questionnaireToolDetails(partial),
      }),
    ).toEqual([questionnaireSubmittedTranscriptRow(partial)]);
    expect(
      renderResultRows(tool, {
        content: [],
        details: questionnaireToolDetails(DISMISSED_RECORD),
      }),
    ).toEqual([questionnaireDismissedTranscriptRow()]);
    expect(
      renderResultRows(tool, {
        content: [],
        details: questionnaireToolDetails(STALE_RECORD),
      }),
    ).toEqual([questionnaireStaleTranscriptRow()]);
  });

  it('renders a quiet error row for error results and unknown details', () => {
    expect(
      renderResultRows(
        tool,
        {
          content: [{ type: 'text', text: 'A Questionnaire is already pending.' }],
          details: { error: 'A Questionnaire is already pending.' },
          isError: true,
        },
        { isError: true },
      ),
    ).toEqual(['[questionnaire] error']);
    expect(
      renderResultRows(tool, {
        content: [],
        isError: true,
      }),
    ).toEqual(['[questionnaire] error']);

    for (const details of [undefined, null, {}, { status: 'Unexpected' }, { status: 'Answered' }]) {
      const rows = renderResultRows(tool, { content: [], details });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe('questionnaire pi extension', () => {
  it('registers the questionnaire tool as questionnaireExtension', async () => {
    const fake = createFakeExtensionApi();
    const factory = createQuestionnaireExtension({
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    expect(factory.name).toBe('questionnaireExtension');
    await factory(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual([QUESTIONNAIRE_TOOL_NAME]);
  });

  it('names the Feedback Tab in the harness note, tool guidance and prompt snippet', () => {
    const tool = createQuestionnaireTool({
      requestQuestionnaire: () => Promise.resolve(ANSWERED_RECORD),
    });

    expect(QUESTIONNAIRE_HARNESS_NOTE).toContain('Feedback Tab');
    expect(QUESTIONNAIRE_HARNESS_NOTE).not.toContain('Questions tab');
    expect(tool.promptSnippet).toBe(
      'Ask the user two or more Questions in one round in the Feedback Tab',
    );
    expect(guidanceText(tool)).toContain('feedback tab');
    expect(guidanceText(tool)).not.toContain('questions tab');
  });

  it('ships a harness note covering the two-Question rule, deferral, fan-out merge, and optional fields', () => {
    const note = QUESTIONNAIRE_HARNESS_NOTE.toLowerCase();
    expect(QUESTIONNAIRE_HARNESS_NOTE).toContain(QUESTIONNAIRE_TOOL_NAME);
    expect(note).toContain('two or more');
    expect(note).toContain('single questions stay in ordinary chat');
    expect(note).toContain('one questionnaire');
    expect(note).toContain('subagent');
    expect(note).toContain('wait');
    expect(note).toContain('de-duplicate');
    expect(note).toContain('recommendation');
    expect(note).toContain('context');
    expect(note).toContain('partial');
    expect(note).toContain('terminal tui');
  });
});
