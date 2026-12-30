import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { Component } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import type { Static } from 'typebox';

import { errorMessage } from './error-message';
import { isRecord } from '../shared/record';
import {
  QUESTIONNAIRE_MAX_QUESTIONS,
  QUESTIONNAIRE_MIN_QUESTIONS,
  questionnaireDismissedTranscriptRow,
  questionnairePendingTranscriptRow,
  questionnaireResultText,
  questionnaireStaleTranscriptRow,
  questionnaireSubmittedTranscriptRow,
  questionnaireToolDetails,
  validateQuestionnaireParams,
} from '../shared/questionnaire';
import type {
  QuestionnaireInput,
  QuestionnaireQuestion,
  QuestionnaireRecord,
  QuestionnaireToolDetails,
} from '../shared/questionnaire';

export const QUESTIONNAIRE_TOOL_NAME = 'questionnaire';

export const QUESTIONNAIRE_UNAVAILABLE_TEXT =
  'Questionnaires are unavailable in this Session right now.';

export const QUESTIONNAIRE_HARNESS_NOTE =
  "You are running inside pocockpit. When you need answers to two or more Questions from the user in one round, call the questionnaire tool instead of asking them in chat; Pocockpit shows the Questionnaire form in the Session's Questions tab and pauses terminal input until the user submits or dismisses it. Single questions stay in ordinary chat. Only one Questionnaire can be pending per round, so collect every Question first: when you fan out to subagents, wait for their results and merge and de-duplicate their Questions into one Questionnaire (subagents do not have the questionnaire tool). Add a short optional context note and an optional recommendation for each Question when it helps. Users may answer partially or leave answers blank; follow up naturally in chat when they do. Never use a terminal TUI question prompt or quiz UI.";

const QUESTIONNAIRE_PARAMETERS = Type.Object({
  context: Type.Optional(
    Type.String({
      description:
        'Optional short context note shown above the Questions to explain why they are being asked',
    }),
  ),
  questions: Type.Array(
    Type.Object({
      prompt: Type.String({ description: 'The Question to ask the user' }),
      recommendation: Type.Optional(
        Type.String({ description: 'Optional recommended answer shown under the Question' }),
      ),
    }),
    {
      minItems: QUESTIONNAIRE_MIN_QUESTIONS,
      maxItems: QUESTIONNAIRE_MAX_QUESTIONS,
      description: 'Two or more Questions to ask in one round',
    },
  ),
});

type QuestionnaireParams = Static<typeof QUESTIONNAIRE_PARAMETERS>;

interface QuestionnaireErrorDetails {
  readonly error: string;
}

type QuestionnaireResultDetails = QuestionnaireToolDetails | QuestionnaireErrorDetails;

interface QuestionnaireExtensionOptions {
  readonly requestQuestionnaire: (
    input: QuestionnaireInput,
    signal?: AbortSignal,
  ) => Promise<QuestionnaireRecord>;
}

const QUESTIONNAIRE_ERROR_ROW = '[questionnaire] error';

class QuestionnaireTranscriptRow implements Component {
  readonly #text: string;
  #cachedLines: readonly string[] | null = null;
  #cachedWidth = 0;

  constructor(text: string) {
    this.#text = text;
  }

  render(width: number): readonly string[] {
    if (this.#cachedLines !== null && this.#cachedWidth === width) {
      return this.#cachedLines;
    }
    const line =
      !Number.isFinite(width) || width <= 0 ? this.#text : this.#text.slice(0, Math.floor(width));
    this.#cachedWidth = width;
    this.#cachedLines = [line];
    return this.#cachedLines;
  }

  invalidate(): void {
    this.#cachedLines = null;
    this.#cachedWidth = 0;
  }
}

function transcriptRow(text: string): Component {
  return new QuestionnaireTranscriptRow(text);
}

function isQuestionnaireStatus(value: unknown): value is QuestionnaireRecord['status'] {
  return value === 'Pending' || value === 'Answered' || value === 'Stale' || value === 'Dismissed';
}

function transcriptRecordFromDetails(details: unknown): QuestionnaireRecord | null {
  if (!isRecord(details)) {
    return null;
  }
  const status = details['status'];
  if (!isQuestionnaireStatus(status)) {
    return null;
  }
  const rawQuestions = details['questions'];
  if (!Array.isArray(rawQuestions)) {
    return null;
  }
  const questions: QuestionnaireQuestion[] = [];
  for (const entry of rawQuestions) {
    if (!isRecord(entry)) {
      return null;
    }
    const prompt = entry['prompt'];
    if (typeof prompt !== 'string') {
      return null;
    }
    const recommendation = entry['recommendation'];
    if (recommendation !== undefined && typeof recommendation !== 'string') {
      return null;
    }
    const answer = entry['answer'];
    if (answer !== undefined && typeof answer !== 'string') {
      return null;
    }
    questions.push({
      prompt,
      ...(recommendation !== undefined ? { recommendation } : {}),
      ...(answer !== undefined ? { answer } : {}),
    });
  }
  const id = typeof details['id'] === 'string' ? details['id'] : '';
  const context = typeof details['context'] === 'string' ? details['context'] : undefined;
  const remarks = typeof details['remarks'] === 'string' ? details['remarks'] : undefined;
  return {
    id,
    status,
    ...(context !== undefined ? { context } : {}),
    questions,
    ...(remarks !== undefined ? { remarks } : {}),
    createdAt: '',
  };
}

function resultRowText(details: unknown, isError: boolean): string {
  if (isError) {
    return QUESTIONNAIRE_ERROR_ROW;
  }
  const record = transcriptRecordFromDetails(details);
  if (record === null) {
    return QUESTIONNAIRE_ERROR_ROW;
  }
  if (record.status === 'Answered') {
    return questionnaireSubmittedTranscriptRow(record);
  }
  if (record.status === 'Dismissed') {
    return questionnaireDismissedTranscriptRow();
  }
  if (record.status === 'Stale') {
    return questionnaireStaleTranscriptRow();
  }
  return questionnairePendingTranscriptRow(record.questions.length);
}

export function createQuestionnaireTool(
  options: QuestionnaireExtensionOptions,
): ToolDefinition<typeof QUESTIONNAIRE_PARAMETERS, QuestionnaireResultDetails> {
  return {
    name: QUESTIONNAIRE_TOOL_NAME,
    label: 'Ask Questionnaire',
    description:
      'Ask the user two or more Questions in one round when several answers are needed at once. The Questionnaire form appears in the Questions tab of this Session and pauses terminal input until the user submits or dismisses it. Use questionnaire only for two or more Questions; ask a single question in ordinary chat instead. Only one Questionnaire can be pending per round, so gather all Questions first: when you fan out to subagents, wait for their results and merge and de-duplicate their Questions into one Questionnaire (subagents do not have this tool). Include a short optional context note when it helps, and an optional recommendation for each Question. The user may submit partially or leave answers blank; follow up naturally in chat. Never use a terminal TUI question prompt.',
    promptSnippet: 'Ask the user two or more Questions in one round in the Questions tab',
    promptGuidelines: [
      'Call questionnaire only for two or more Questions in one round; ask a single question in ordinary chat instead.',
      'Only one Questionnaire can be pending per round. When you fan out to subagents, wait for their results, then merge and de-duplicate their Questions into one Questionnaire; subagents do not have this tool.',
      'Give every Question a prompt, add an optional recommendation per Question, and add a short optional context note when it helps.',
      'Questionnaire answers can be partial or blank; follow up naturally in chat instead of requiring every answer up front.',
      'Never use a terminal TUI question prompt; call questionnaire so the form appears in the Session Questions tab.',
    ],
    executionMode: 'sequential',
    parameters: QUESTIONNAIRE_PARAMETERS,
    async execute(
      _toolCallId,
      params: QuestionnaireParams,
      signal,
      _onUpdate,
      ctx,
    ): Promise<AgentToolResult<QuestionnaireResultDetails>> {
      const validated = validateQuestionnaireParams(params);
      if (!validated.ok) {
        return {
          content: [{ type: 'text', text: validated.error }],
          details: { error: validated.error },
          isError: true,
        };
      }
      let record: QuestionnaireRecord;
      try {
        record = await options.requestQuestionnaire(validated.value, signal ?? ctx.signal);
      } catch (error) {
        const message = errorMessage(error);
        return {
          content: [{ type: 'text', text: `Could not ask the Questionnaire: ${message}` }],
          details: { error: message },
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: questionnaireResultText(record) }],
        details: questionnaireToolDetails(record),
      };
    },
    renderCall(args) {
      const validated = validateQuestionnaireParams(args);
      if (!validated.ok) {
        return transcriptRow(QUESTIONNAIRE_ERROR_ROW);
      }
      return transcriptRow(questionnairePendingTranscriptRow(validated.value.questions.length));
    },
    renderResult(result, ...renderArgs) {
      // The quiet row ignores theme and expansion; only error state changes the copy.
      const context = renderArgs.at(2);
      const isError =
        result.isError === true ||
        (context !== undefined && 'isError' in context && context.isError);
      return transcriptRow(resultRowText(result.details, isError));
    },
  };
}

export function createQuestionnaireExtension(
  options: QuestionnaireExtensionOptions,
): ExtensionFactory {
  return function questionnaireExtension(pi: ExtensionAPI): void {
    pi.registerTool(createQuestionnaireTool(options));
  };
}
