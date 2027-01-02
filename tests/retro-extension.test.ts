import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';

import {
  RETRO_HARNESS_NOTE,
  RETRO_TOOL_NAME,
  createRetroExtension,
  createRetroTool,
} from '../src/main/retro-extension';
import {
  RETRO_CONTEXT_MAX_LENGTH,
  RETRO_FIX_MAX_LENGTH,
  RETRO_MAX_ITEMS,
  retroDismissedTranscriptRow,
  retroPendingTranscriptRow,
  retroRedoneTranscriptRow,
  retroResultText,
  retroStaleTranscriptRow,
  retroToolDetails,
} from '../src/shared/retro';
import type { RetroInput, RetroRecord } from '../src/shared/retro';
import { createFakeExtensionApi } from './fake-extension-api';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';

const DISMISSED_RECORD: RetroRecord = {
  id: 'r-1',
  status: 'Dismissed',
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
  createdAt: CREATED_AT,
  resolvedAt: RESOLVED_AT,
};

const STALE_RECORD: RetroRecord = {
  ...DISMISSED_RECORD,
  id: 'r-2',
  status: 'Stale',
};

const INPUT = {
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
};

function fallbackFixItem(
  title: string,
  finding: string,
  acceptedFix: string,
): { readonly title: string; readonly finding: string; readonly acceptedFix: string } {
  return { title, finding, acceptedFix };
}

function createToolContext(signal?: AbortSignal): ExtensionToolContext {
  return {
    signal,
    get ui(): never {
      throw new Error('retro must never use ctx.ui');
    },
  } as unknown as ExtensionToolContext;
}

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

function renderCallRows(
  tool: ReturnType<typeof createRetroTool>,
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
  tool: ReturnType<typeof createRetroTool>,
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

function guidanceText(tool: ReturnType<typeof createRetroTool>): string {
  return [tool.description, tool.promptSnippet ?? '', ...(tool.promptGuidelines ?? [])]
    .join('\n')
    .toLowerCase();
}

describe('retro tool', () => {
  it('registers with the expected name, sequential execution, schema, and guidance', () => {
    const tool = createRetroTool({ requestRetro: () => Promise.resolve(DISMISSED_RECORD) });

    expect(RETRO_TOOL_NAME).toBe('retro');
    expect(tool.name).toBe(RETRO_TOOL_NAME);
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
        readonly items: {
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
    expect(schema.required).toEqual(['items']);
    expect(schema.properties.context).toMatchObject({
      type: 'string',
      maxLength: RETRO_CONTEXT_MAX_LENGTH,
    });
    expect(schema.properties.context.description).toBe(
      `Optional short context note shown above the Retro Items to explain why the Retro is being raised. Maximum ${String(RETRO_CONTEXT_MAX_LENGTH)} characters; longer context is rejected.`,
    );
    expect(schema.properties.items.type).toBe('array');
    expect(schema.properties.items.description).toContain('severity order');
    expect(schema.properties.items.items.required).toEqual(['title', 'finding']);
    expect(Object.keys(schema.properties.items.items.properties)).toEqual([
      'title',
      'finding',
      'recommendation',
      'acceptedFix',
    ]);
    expect(schema.properties.items.items.properties['acceptedFix']).toMatchObject({
      maxLength: RETRO_FIX_MAX_LENGTH,
    });

    const guidance = guidanceText(tool);
    expect(guidance).toContain('retro');
    expect(guidance).toContain('severity order');
    expect(guidance).toContain('recommendation');
    expect(guidance).toContain('subagent');
    expect(guidance).toContain('terminal tui');
    expect(guidance).toContain('submit & redo');
    expect(guidance).toContain('acceptedfix');
  });

  it('rejects invalid parameters without calling the backend or ctx.ui', async () => {
    let calls = 0;
    const tool = createRetroTool({
      requestRetro: () => {
        calls += 1;
        return Promise.resolve(DISMISSED_RECORD);
      },
    });

    const zeroItems = await tool.execute(
      'call-1',
      { items: [] },
      undefined,
      undefined,
      createToolContext(),
    );
    const tooMany = await tool.execute(
      'call-2',
      {
        items: Array.from({ length: RETRO_MAX_ITEMS + 1 }, (_, index) => ({
          title: `Item ${String(index + 1)}`,
          finding: 'Evidence',
        })),
      },
      undefined,
      undefined,
      createToolContext(),
    );
    for (const params of [
      {},
      { items: 'nope' },
      { items: [{ title: '', finding: 'f' }] },
      { items: [{ title: 't', finding: '  ' }] },
      { items: [{ title: 't', finding: 'f', recommendation: '' }] },
      { context: '', items: [{ title: 't', finding: 'f' }] },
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
    expect(zeroItems.isError).toBe(true);
    expect(resultText(zeroItems)).toBe('A Retro needs at least one Retro Item.');
    expect(tooMany.isError).toBe(true);
    expect(resultText(tooMany)).toBe('A Retro can have at most 20 Retro Items.');
  });

  it('rejects an over-limit carried acceptedFix without calling the backend', async () => {
    let calls = 0;
    const tool = createRetroTool({
      requestRetro: () => {
        calls += 1;
        return Promise.resolve(DISMISSED_RECORD);
      },
    });

    const result = await tool.execute(
      'call-1',
      {
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Follow-up evidence.',
            acceptedFix: 'x'.repeat(RETRO_FIX_MAX_LENGTH + 1),
          },
        ],
      },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain(`at most ${String(RETRO_FIX_MAX_LENGTH)} characters`);
    expect(calls).toBe(0);
  });

  it('accepts a carried acceptedFix per item for a follow-up Retro', async () => {
    let received: RetroInput | undefined;
    const tool = createRetroTool({
      requestRetro: (input) => {
        received = input;
        return Promise.resolve(DISMISSED_RECORD);
      },
    });

    const result = await tool.execute(
      'call-1',
      {
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Follow-up evidence.',
            acceptedFix: '  Ship the seam  ',
          },
          { title: 'Drop dead copy', finding: 'Obsolete label.' },
        ],
      },
      undefined,
      undefined,
      createToolContext(),
    );

    expect(result.isError).toBeUndefined();
    expect(received).toEqual({
      items: [
        fallbackFixItem('Tighten the seam', 'Follow-up evidence.', 'Ship the seam'),
        { title: 'Drop dead copy', finding: 'Obsolete label.' },
      ],
    });
  });

  it('returns the redo prose and a quiet redo transcript row for a Redone record', async () => {
    const redone: RetroRecord = {
      id: 'r-redone',
      status: 'Redone',
      items: [
        { title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' },
        { title: 'Drop dead copy', finding: 'Evidence.' },
      ],
      additions: [{ id: 'addition-1', description: 'Check the rail' }],
      remarks: 'Please redo',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const tool = createRetroTool({ requestRetro: () => Promise.resolve(redone) });

    const result = await tool.execute('call-1', INPUT, undefined, undefined, createToolContext());

    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toBe(retroResultText(redone));
    expect(resultText(result)).toContain('Check the rail');
    expect(renderResultRows(tool, { content: [], details: retroToolDetails(redone) })).toEqual([
      retroRedoneTranscriptRow(redone),
    ]);
  });

  it('normalizes params, forwards the signal, and returns the outcome prose and details', async () => {
    let received: RetroInput | undefined;
    let receivedSignal: AbortSignal | undefined;
    const tool = createRetroTool({
      requestRetro: (input, signal) => {
        received = input;
        receivedSignal = signal;
        return Promise.resolve(DISMISSED_RECORD);
      },
    });
    const controller = new AbortController();

    const result = await tool.execute(
      'call-1',
      {
        context: '  Wrap-up findings  ',
        items: [
          { title: '  Tighten the seam  ', finding: '  Evidence  ', recommendation: '  Fix  ' },
          { title: 'Drop dead copy', finding: 'Obsolete label' },
        ],
      },
      controller.signal,
      undefined,
      createToolContext(),
    );

    expect(received).toEqual({
      context: 'Wrap-up findings',
      items: [
        { title: 'Tighten the seam', finding: 'Evidence', recommendation: 'Fix' },
        { title: 'Drop dead copy', finding: 'Obsolete label' },
      ],
    });
    expect(receivedSignal).toBe(controller.signal);
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toBe(retroResultText(DISMISSED_RECORD));
    expect(result.details).toEqual(retroToolDetails(DISMISSED_RECORD));
  });

  it('falls back to the tool context signal when execute receives no signal', async () => {
    let receivedSignal: AbortSignal | undefined;
    const tool = createRetroTool({
      requestRetro: (_input, signal) => {
        receivedSignal = signal;
        return Promise.resolve(DISMISSED_RECORD);
      },
    });
    const controller = new AbortController();

    await tool.execute('call-1', INPUT, undefined, undefined, createToolContext(controller.signal));

    expect(receivedSignal).toBe(controller.signal);
  });

  it('returns quiet non-error results for Dismissed and Stale records', async () => {
    for (const record of [DISMISSED_RECORD, STALE_RECORD]) {
      const tool = createRetroTool({ requestRetro: () => Promise.resolve(record) });
      const result = await tool.execute('call-1', INPUT, undefined, undefined, createToolContext());

      expect(result.isError).toBeUndefined();
      expect(resultText(result)).toBe(retroResultText(record));
      expect(result.details).toEqual(retroToolDetails(record));
    }
  });

  it('reports backend rejections as error results, including a second concurrent Retro', async () => {
    const tool = createRetroTool({
      requestRetro: () => Promise.reject(new Error('A Retro is already pending in this Session.')),
    });

    const result = await tool.execute('call-1', INPUT, undefined, undefined, createToolContext());

    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('A Retro is already pending in this Session.');
  });

  it('awaits the human resolution before returning', async () => {
    let settle: ((record: RetroRecord) => void) | undefined;
    const tool = createRetroTool({
      requestRetro: () =>
        new Promise<RetroRecord>((resolve) => {
          settle = resolve;
        }),
    });

    const pending = tool.execute('call-1', INPUT, undefined, undefined, createToolContext());
    await Promise.resolve();
    settle?.(DISMISSED_RECORD);

    await expect(pending).resolves.toMatchObject({
      details: retroToolDetails(DISMISSED_RECORD),
    });
  });
});

describe('retro transcript renderers', () => {
  const tool = createRetroTool({ requestRetro: () => Promise.resolve(DISMISSED_RECORD) });

  it('renders the pending row for a valid call', () => {
    expect(renderCallRows(tool, INPUT)).toEqual([retroPendingTranscriptRow(2)]);
  });

  it('does not crash on partial or invalid call arguments', () => {
    for (const args of [undefined, null, {}, { items: [] }, { items: [{ title: 't' }] }]) {
      const rows = renderCallRows(tool, args);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  it('renders dismissed and stale result rows using the shared helpers', () => {
    expect(
      renderResultRows(tool, {
        content: [{ type: 'text', text: retroResultText(DISMISSED_RECORD) }],
        details: retroToolDetails(DISMISSED_RECORD),
      }),
    ).toEqual([retroDismissedTranscriptRow()]);
    expect(
      renderResultRows(tool, {
        content: [],
        details: retroToolDetails(STALE_RECORD),
      }),
    ).toEqual([retroStaleTranscriptRow()]);
  });

  it('renders a quiet error row for error results and unknown details', () => {
    expect(
      renderResultRows(
        tool,
        {
          content: [{ type: 'text', text: 'A Retro is already pending.' }],
          details: { error: 'A Retro is already pending.' },
          isError: true,
        },
        { isError: true },
      ),
    ).toEqual(['[retro] error']);
    for (const details of [
      undefined,
      null,
      {},
      { status: 'Unexpected' },
      { status: 'Dismissed' },
    ]) {
      const rows = renderResultRows(tool, { content: [], details });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe('retro pi extension', () => {
  it('registers only the retro tool as retroExtension', async () => {
    const fake = createFakeExtensionApi();
    const factory = createRetroExtension({
      requestRetro: () => Promise.resolve(DISMISSED_RECORD),
    });

    expect(factory.name).toBe('retroExtension');
    await factory(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual([RETRO_TOOL_NAME]);
  });

  it('ships a harness note covering the tool, severity order, fan-out merge, and optional fields', () => {
    const note = RETRO_HARNESS_NOTE.toLowerCase();
    expect(RETRO_HARNESS_NOTE).toContain(RETRO_TOOL_NAME);
    expect(note).toContain('retro items stay in the order you present them');
    expect(note).toContain('severity order');
    expect(note).toContain('one retro');
    expect(note).toContain('subagent');
    expect(note).toContain('wait');
    expect(note).toContain('recommendation');
    expect(note).toContain('context');
    expect(note).toContain('feedback tab');
    expect(note).toContain('terminal tui');
    expect(note).toContain('submit & redo');
    expect(note).toContain('re-ask every retro item');
    expect(note).toContain('acceptedfix');
    expect(note).toContain('keep skipped items blank');
    expect(note).toContain('drop only items the redo makes obsolete');
    expect(note).toContain('re-present each retro addition as an ordinary retro item');
  });

  it('keeps the retro tool out of sandbox child extensions and subagent tool overrides', () => {
    const root = path.resolve(__dirname, '..');
    const childSource = readFileSync(
      path.join(root, 'src/main/sandbox-child-extension.ts'),
      'utf8',
    );
    const registrationSource = readFileSync(
      path.join(root, 'src/main/sandbox-child-registration.ts'),
      'utf8',
    );
    const sandboxAgentDirSource = readFileSync(
      path.join(root, 'src/main/sandbox-agent-dir.ts'),
      'utf8',
    );
    expect(childSource).not.toContain('retro');
    expect(registrationSource).not.toContain('retro');
    expect(sandboxAgentDirSource).not.toContain('retro');
  });
});
