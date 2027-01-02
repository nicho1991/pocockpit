import type {
  AgentToolResult,
  CustomMessageEntryDraft,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { Component } from '@earendil-works/pi-tui';
import { Type } from 'typebox';
import type { Static } from 'typebox';

import { errorMessage } from './error-message';
import { isRecord } from '../shared/record';
import { questionnaireResultText } from '../shared/questionnaire';
import type { QuestionnaireInput, QuestionnaireRecord } from '../shared/questionnaire';
import { validateTalkParams } from '../shared/conversation';
import { SEMANTIC_COLOUR_ROLES } from '../shared/formatted-conversation';

export const TALK_TOOL_NAME = 'talk';

const TALK_FORMAT_TEACHING = `Message formatting: paragraphs separated by blank lines, line breaks, bullet lists ("- "), numbered lists ("1. "), **bold**, *italic*, \`inline code\`, and colour spans written {role}text{/role} with one of the roles ${SEMANTIC_COLOUR_ROLES.join(', ')}. Anything else stays literal text: headings, code blocks, tables, images, links, raw HTML, and unknown or unclosed markers.`;

export const TALK_HARNESS_NOTE = `You are running inside pocockpit. The ${TALK_TOOL_NAME} tool is the only channel for talking to the human: ordinary assistant text, tool output and thinking never appear in the Conversation, so anything the human should read must be sent with ${TALK_TOOL_NAME}. Use ${TALK_TOOL_NAME} with mode "message" for each progress update or summary; message mode returns immediately, so call it as many times as you need, in order, and send a closing Conversation Message with mode "message" before you end every turn. Use ${TALK_TOOL_NAME} with mode "questionnaire" (an optional short context note and two or more questions) to raise a blocking Questionnaire exactly like the questionnaire tool: it appears in the Session's Feedback Tab and pauses the turn until the human answers or dismisses it; only one pending Questionnaire is allowed at a time, so gather and de-duplicate questions from subagents first. Retro mode is not available yet. Only the Session's main agent has the ${TALK_TOOL_NAME} tool; subagents do not have the ${TALK_TOOL_NAME} tool, so gather their input and speak for the Session yourself. ${TALK_FORMAT_TEACHING} Never use a terminal TUI dialog.`;

const TALK_PARAMETERS = Type.Object({
  mode: Type.Union(
    [Type.Literal('message'), Type.Literal('questionnaire'), Type.Literal('retro')],
    {
      description:
        'Talk mode: "message" sends a Conversation Message immediately, "questionnaire" raises a blocking Questionnaire, "retro" is reserved',
    },
  ),
  text: Type.Optional(
    Type.String({
      description: 'Human-facing Conversation Message body; required for message mode',
    }),
  ),
  context: Type.Optional(
    Type.String({
      description: 'Optional short context note for questionnaire mode, shown above the Questions',
    }),
  ),
  questions: Type.Optional(
    Type.Array(
      Type.Object({
        prompt: Type.String({ description: 'The Question to ask the user' }),
        recommendation: Type.Optional(
          Type.String({ description: 'Optional recommended answer shown under the Question' }),
        ),
      }),
      {
        description: 'Two or more Questions to ask in one round; required for questionnaire mode',
      },
    ),
  ),
});

type TalkParams = Static<typeof TALK_PARAMETERS>;

interface ConversationExtensionOptions {
  readonly requestMessage: (text: string) => void;
  readonly requestQuestionnaire: (
    input: QuestionnaireInput,
    signal?: AbortSignal,
  ) => Promise<QuestionnaireRecord>;
  readonly onTalkDelivered?: () => void;
}

const SILENT_TURN_REMINDER_TYPE = 'conversation-silent-turn-reminder';
const SILENT_TURN_REMINDER_TEXT = `Pocockpit check before you finish: you have not used the ${TALK_TOOL_NAME} tool in this run, so the human has received nothing in the Conversation; ordinary assistant text is never mirrored there. Call ${TALK_TOOL_NAME} with mode "message" now to send the closing Conversation Message, or ${TALK_TOOL_NAME} with mode "questionnaire" if you are blocked on Questions. Do not end the turn with ordinary assistant text alone.`;

type TalkResultDetails =
  | { readonly mode: 'message'; readonly text: string }
  | { readonly mode: 'questionnaire'; readonly record: QuestionnaireRecord }
  | { readonly error: string };

const TALK_ERROR_ROW = '[talk] error';
const TALK_MESSAGE_ROW = '[talk] message';
const TALK_QUESTIONNAIRE_ROW = '[talk] questionnaire';
const TALK_MESSAGE_RESULT_TEXT = 'Conversation message sent to the human.';

class TalkTranscriptRow implements Component {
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
  return new TalkTranscriptRow(text);
}

function resultRowText(details: unknown, isError: boolean): string {
  if (isError) {
    return TALK_ERROR_ROW;
  }
  if (isRecord(details)) {
    if (details['error'] !== undefined) {
      return TALK_ERROR_ROW;
    }
    const mode = details['mode'];
    if (mode === 'message') {
      return TALK_MESSAGE_ROW;
    }
    if (mode === 'questionnaire') {
      return TALK_QUESTIONNAIRE_ROW;
    }
  }
  return TALK_ERROR_ROW;
}

export function createTalkTool(
  options: ConversationExtensionOptions,
): ToolDefinition<typeof TALK_PARAMETERS, TalkResultDetails> {
  return {
    name: TALK_TOOL_NAME,
    label: 'Talk to the human',
    description:
      `Talk to the human in the Session Conversation. mode "message" sends a human-facing Conversation Message immediately and returns without blocking; call it several times per turn, in order, and always send a closing Conversation Message before ending a turn. mode "questionnaire" raises a blocking Questionnaire in the Feedback Tab exactly like the questionnaire tool, one pending Questionnaire at a time, using an optional context note and two or more questions. mode "retro" is reserved and not available yet. Ordinary assistant text, tool output and thinking never appear in the Conversation. Only the Session main agent has this tool; subagents do not have it. ${TALK_FORMAT_TEACHING} Never use a terminal TUI dialog.`,
    promptSnippet: 'Talk to the human in the Conversation with message or questionnaire mode',
    promptGuidelines: [
      'talk is the only channel for talking to the human: ordinary assistant text, tool output and thinking never appear in the Conversation.',
      'Call talk with mode "message" for progress updates and summaries; it returns immediately, so call it as many times as needed, in order.',
      'Always send a closing Conversation Message with talk mode "message" before ending a turn.',
      'Call talk with mode "questionnaire" for two or more Questions in one round; it blocks like the questionnaire tool, only one Questionnaire can be pending at a time, and it uses an optional context note plus two or more questions.',
      'Retro mode is not available yet; do not call talk with mode "retro".',
      'Subagents do not have the talk tool; gather their input and talk for the Session yourself.',
      TALK_FORMAT_TEACHING,
      'Never use a terminal TUI dialog; call talk so messages and the Questionnaire form appear in the Conversation and Feedback Tab.',
    ],
    executionMode: 'sequential',
    parameters: TALK_PARAMETERS,
    async execute(
      _toolCallId,
      params: TalkParams,
      signal,
      _onUpdate,
      ctx,
    ): Promise<AgentToolResult<TalkResultDetails>> {
      const validated = validateTalkParams(params);
      if (!validated.ok) {
        return {
          content: [{ type: 'text', text: validated.error }],
          details: { error: validated.error },
          isError: true,
        };
      }
      if (validated.value.mode === 'message') {
        const text = validated.value.text;
        try {
          options.requestMessage(text);
        } catch (error) {
          const message = errorMessage(error);
          return {
            content: [
              { type: 'text', text: `Could not send the Conversation message: ${message}` },
            ],
            details: { error: message },
            isError: true,
          };
        }
        options.onTalkDelivered?.();
        return {
          content: [{ type: 'text', text: TALK_MESSAGE_RESULT_TEXT }],
          details: { mode: 'message', text },
          isError: false,
        };
      }
      const input: QuestionnaireInput = {
        ...(validated.value.context !== undefined ? { context: validated.value.context } : {}),
        questions: validated.value.questions,
      };
      let record: QuestionnaireRecord;
      try {
        record = await options.requestQuestionnaire(input, signal ?? ctx.signal);
      } catch (error) {
        const message = errorMessage(error);
        return {
          content: [{ type: 'text', text: `Could not ask the Questionnaire: ${message}` }],
          details: { error: message },
          isError: true,
        };
      }
      options.onTalkDelivered?.();
      return {
        content: [{ type: 'text', text: questionnaireResultText(record) }],
        details: { mode: 'questionnaire', record },
      };
    },
    renderCall(args) {
      const validated = validateTalkParams(args);
      if (!validated.ok) {
        return transcriptRow(TALK_ERROR_ROW);
      }
      return transcriptRow(
        validated.value.mode === 'message' ? TALK_MESSAGE_ROW : TALK_QUESTIONNAIRE_ROW,
      );
    },
    renderResult(result, ...renderArgs) {
      // The quiet row ignores theme and expansion; only error state and mode change the copy.
      const context = renderArgs.at(2);
      const isError =
        result.isError === true ||
        (context !== undefined && 'isError' in context && context.isError);
      return transcriptRow(resultRowText(result.details, isError));
    },
  };
}

export function createConversationExtension(
  options: ConversationExtensionOptions,
): ExtensionFactory {
  return function talkExtension(pi: ExtensionAPI): void {
    let talkDelivered = false;
    let reminded = false;
    const resetRun = (): void => {
      talkDelivered = false;
      reminded = false;
    };

    pi.registerTool(
      createTalkTool({
        ...options,
        onTalkDelivered: () => {
          options.onTalkDelivered?.();
          talkDelivered = true;
        },
      }),
    );
    pi.on('before_agent_start', () => {
      resetRun();
    });
    pi.on('agent_settled', () => {
      resetRun();
    });
    pi.on('agent_before_settle', (event) => {
      if (event.outcome !== 'completed' || talkDelivered || reminded) {
        return;
      }
      reminded = true;
      const reminder: CustomMessageEntryDraft = {
        type: 'custom_message',
        customType: SILENT_TURN_REMINDER_TYPE,
        content: SILENT_TURN_REMINDER_TEXT,
        display: false,
      };
      return { continue: true, entries: [...event.entries, reminder] };
    });
  };
}
