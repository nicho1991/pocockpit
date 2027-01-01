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
  isRetroStatus,
  retroDismissedTranscriptRow,
  retroPendingTranscriptRow,
  retroRedoneTranscriptRow,
  retroResultText,
  retroStaleTranscriptRow,
  retroSubmittedTranscriptRow,
  retroToolDetails,
  validateRetroParams,
} from '../shared/retro';
import type { RetroInput, RetroItem, RetroRecord, RetroToolDetails } from '../shared/retro';

export const RETRO_TOOL_NAME = 'retro';

export const RETRO_UNAVAILABLE_TEXT = 'Retros are unavailable in this Session right now.';

export const RETRO_HARNESS_NOTE =
  "You are running inside pocockpit. When a Session is wrapping up, raise a Retro with the retro tool to hand the human a structured retrospective instead of loose chat text: an optional short context note plus an ordered list of Retro Items, each with a short title, a brief finding/evidence, and an optional recommendation (the proposed fix). Retro Items stay in the order you present them: put the most important finding first so the human reviews them in your severity order. Pocockpit shows the Pending Retro in the Session's Feedback Tab where the human writes an accepted fix for each item (blank skips it), writes Remarks, adds Retro Additions to investigate, and either Dismisses it, submits it, or sends it back with Submit & redo. When the tool returns a Retro sent back for redo, raise a new Retro as the follow-up: re-ask every Retro Item, carry the prior accepted fix on each item the human answered by setting acceptedFix on that item, keep skipped items blank, drop only items the redo makes obsolete, and re-present each Retro Addition as an ordinary Retro Item with finding and recommendation. Only one Retro can be pending per Session at a time, and subagents do not have the retro tool: wait for subagent results and merge findings into the main Session's one Retro. Never use a terminal TUI form for a Retro.";

const RETRO_PARAMETERS = Type.Object({
  context: Type.Optional(
    Type.String({
      description:
        'Optional short context note shown above the Retro Items to explain why the Retro is being raised',
    }),
  ),
  items: Type.Array(
    Type.Object({
      title: Type.String({ description: 'Short title for this Retro Item' }),
      finding: Type.String({ description: 'Brief finding/evidence behind this Retro Item' }),
      recommendation: Type.Optional(
        Type.String({ description: 'Optional recommended fix shown under the Retro Item' }),
      ),
      acceptedFix: Type.Optional(
        Type.String({
          description:
            'Follow-up only: the prior accepted fix the human wrote for this Retro Item, pre-filled in the fix field; omit for skipped items',
        }),
      ),
    }),
    {
      description: 'Ordered Retro Items, most important first in your severity order',
    },
  ),
});

type RetroParams = Static<typeof RETRO_PARAMETERS>;

interface RetroErrorDetails {
  readonly error: string;
}

type RetroResultDetails = RetroToolDetails | RetroErrorDetails;

interface RetroExtensionOptions {
  readonly requestRetro: (input: RetroInput, signal?: AbortSignal) => Promise<RetroRecord>;
}

const RETRO_ERROR_ROW = '[retro] error';

class RetroTranscriptRow implements Component {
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
  return new RetroTranscriptRow(text);
}

function transcriptRecordFromDetails(details: unknown): RetroRecord | null {
  if (!isRecord(details)) {
    return null;
  }
  const status = details['status'];
  if (!isRetroStatus(status)) {
    return null;
  }
  const rawItems = details['items'];
  if (!Array.isArray(rawItems)) {
    return null;
  }
  const items: RetroItem[] = [];
  for (const entry of rawItems) {
    if (!isRecord(entry)) {
      return null;
    }
    const title = entry['title'];
    if (typeof title !== 'string') {
      return null;
    }
    const finding = entry['finding'];
    if (typeof finding !== 'string') {
      return null;
    }
    const recommendation = entry['recommendation'];
    if (recommendation !== undefined && typeof recommendation !== 'string') {
      return null;
    }
    const acceptedFix = entry['acceptedFix'];
    if (acceptedFix !== undefined && typeof acceptedFix !== 'string') {
      return null;
    }
    items.push({
      title,
      finding,
      ...(recommendation !== undefined ? { recommendation } : {}),
      ...(acceptedFix !== undefined ? { acceptedFix } : {}),
    });
  }
  const id = typeof details['id'] === 'string' ? details['id'] : '';
  const context = typeof details['context'] === 'string' ? details['context'] : undefined;
  const remarks = typeof details['remarks'] === 'string' ? details['remarks'] : undefined;
  return {
    id,
    status,
    ...(context !== undefined ? { context } : {}),
    items,
    ...(remarks !== undefined ? { remarks } : {}),
    createdAt: '',
  };
}

function resultRowText(details: unknown, isError: boolean): string {
  if (isError) {
    return RETRO_ERROR_ROW;
  }
  const record = transcriptRecordFromDetails(details);
  if (record === null) {
    return RETRO_ERROR_ROW;
  }
  if (record.status === 'Submitted') {
    return retroSubmittedTranscriptRow(record);
  }
  if (record.status === 'Redone') {
    return retroRedoneTranscriptRow(record);
  }
  if (record.status === 'Dismissed') {
    return retroDismissedTranscriptRow();
  }
  if (record.status === 'Stale') {
    return retroStaleTranscriptRow();
  }
  return retroPendingTranscriptRow(record.items.length);
}

export function createRetroTool(
  options: RetroExtensionOptions,
): ToolDefinition<typeof RETRO_PARAMETERS, RetroResultDetails> {
  return {
    name: RETRO_TOOL_NAME,
    label: 'Raise Retro',
    description:
      'Raise a Retro for the human when a Session is wrapping up: an optional short context note plus an ordered list of Retro Items (title, finding/evidence, optional recommendation). Pocockpit shows the Pending Retro in the Session Feedback Tab and waits for the human to accept, skip, dismiss, or send it back. Items stay in the order you present them, so list the most important finding first in your severity order. Only one Retro can be pending per Session, and subagents do not have this tool: wait for subagent results and merge findings into one Retro. Never use a terminal TUI form for a Retro.',
    promptSnippet: 'Raise a Retro for the human in the Session Feedback Tab at Session wrap-up',
    promptGuidelines: [
      'Raise a Retro when a Session is wrapping up instead of writing loose retrospective text in chat.',
      'Keep Retro Items in your severity order, most important first; each item needs a title, a finding/evidence, and an optional recommendation.',
      'Only one Retro can be pending per Session. When you fan out to subagents, wait for their results and merge findings into one Retro; subagents do not have this tool.',
      'Never use a terminal TUI form for a Retro; call retro so the Pending Retro appears in the Session Feedback Tab.',
      'When the human sends a Retro back with Submit & redo, raise a follow-up Retro that re-asks every item, carries prior accepted fixes on answered items through acceptedFix, keeps skipped items blank, drops only obsolete items, and re-presents Retro Additions as ordinary Retro Items with finding and recommendation.',
    ],
    executionMode: 'sequential',
    parameters: RETRO_PARAMETERS,
    async execute(
      _toolCallId,
      params: RetroParams,
      signal,
      _onUpdate,
      ctx,
    ): Promise<AgentToolResult<RetroResultDetails>> {
      const validated = validateRetroParams(params);
      if (!validated.ok) {
        return {
          content: [{ type: 'text', text: validated.error }],
          details: { error: validated.error },
          isError: true,
        };
      }
      let record: RetroRecord;
      try {
        record = await options.requestRetro(validated.value, signal ?? ctx.signal);
      } catch (error) {
        const message = errorMessage(error);
        return {
          content: [{ type: 'text', text: `Could not raise the Retro: ${message}` }],
          details: { error: message },
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: retroResultText(record) }],
        details: retroToolDetails(record),
      };
    },
    renderCall(args) {
      const validated = validateRetroParams(args);
      if (!validated.ok) {
        return transcriptRow(RETRO_ERROR_ROW);
      }
      return transcriptRow(retroPendingTranscriptRow(validated.value.items.length));
    },
    renderResult(result, ...renderArgs) {
      const context = renderArgs.at(2);
      const isError =
        result.isError === true ||
        (context !== undefined && 'isError' in context && context.isError);
      return transcriptRow(resultRowText(result.details, isError));
    },
  };
}

export function createRetroExtension(options: RetroExtensionOptions): ExtensionFactory {
  return function retroExtension(pi: ExtensionAPI): void {
    pi.registerTool(createRetroTool(options));
  };
}
