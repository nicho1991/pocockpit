import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  projectLegacyTranscript,
  projectLegacyTranscriptBefore,
  readLegacyTranscript,
} from '../src/main/conversation-legacy';
import type { LegacyTurn } from '../src/shared/conversation';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-conversation-legacy-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function jsonl(lines: readonly unknown[]): string {
  return `${lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n')}\n`;
}

function header(): unknown {
  return {
    type: 'session',
    version: 3,
    id: 'sess-1',
    timestamp: '2025-01-01T00:00:00.000Z',
    cwd: '/work',
  };
}

function messageEntry(id: string, message: Record<string, unknown>): unknown {
  return {
    type: 'message',
    id,
    parentId: null,
    timestamp: '2025-01-01T00:00:01.000Z',
    message: { timestamp: 1, ...message },
  };
}

function userEntry(id: string, content: unknown): unknown {
  return messageEntry(id, { role: 'user', content });
}

function assistantEntry(id: string, content: unknown, stopReason?: string): unknown {
  return messageEntry(id, {
    role: 'assistant',
    content,
    ...(stopReason !== undefined ? { stopReason } : {}),
  });
}

function text(value: string): unknown {
  return { type: 'text', text: value };
}

describe('projectLegacyTranscript', () => {
  it('projects user prompts and assistant final text across turns, skipping tool activity', () => {
    const content = jsonl([
      header(),
      userEntry('e1', 'First prompt'),
      assistantEntry(
        'e2',
        [
          text('Let me check the files.'),
          { type: 'toolCall', id: 't1', name: 'read', arguments: {} },
        ],
        'toolUse',
      ),
      messageEntry('e3', {
        role: 'toolResult',
        toolCallId: 't1',
        toolName: 'read',
        content: [text('file contents')],
        isError: false,
      }),
      assistantEntry('e4', [text('Final answer.')], 'stop'),
      userEntry('e5', [
        text('Second '),
        { type: 'image', data: 'abc', mimeType: 'image/png' },
        text('prompt'),
      ]),
      assistantEntry(
        'e6',
        [{ type: 'thinking', thinking: 'Deep thought' }, text('Second answer'), text(' continued')],
        'stop',
      ),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([
      { role: 'user', text: 'First prompt' },
      { role: 'assistant', text: 'Final answer.' },
      { role: 'user', text: 'Second prompt' },
      { role: 'assistant', text: 'Second answer continued' },
    ]);
  });

  it('skips tool calls, thinking, intermediate narration, errors and aborted turns', () => {
    const content = jsonl([
      header(),
      userEntry('e1', 'Do the thing'),
      assistantEntry('e2', [text('Narration before tool.')], 'toolUse'),
      assistantEntry('e3', [text('Tool failed narration.')], 'error'),
      assistantEntry('e4', [text('Aborted narration.')], 'aborted'),
      assistantEntry('e5', [{ type: 'thinking', thinking: 'Only thinking' }], 'stop'),
      assistantEntry('e6', [text('Length cut off.')], 'length'),
      assistantEntry('e7', [text('Done.')], 'stop'),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([
      { role: 'user', text: 'Do the thing' },
      { role: 'assistant', text: 'Done.' },
    ]);
  });

  it('uses the last stop-reason assistant message before the next user prompt', () => {
    const content = jsonl([
      header(),
      userEntry('e1', 'Prompt one'),
      assistantEntry('e2', [text('Interim.')], 'stop'),
      assistantEntry('e3', [text('Final one.')], 'stop'),
      userEntry('e4', 'Prompt two'),
      assistantEntry('e5', [text('Final two.')], 'stop'),
      assistantEntry('e6', [text('Trailing stop.')], 'stop'),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([
      { role: 'user', text: 'Prompt one' },
      { role: 'assistant', text: 'Final one.' },
      { role: 'user', text: 'Prompt two' },
      { role: 'assistant', text: 'Trailing stop.' },
    ]);
  });

  it('accepts string assistant content and trims blank prompts', () => {
    const content = jsonl([
      header(),
      userEntry('e1', '   '),
      userEntry('e2', '  Real prompt  '),
      assistantEntry('e3', '  String answer.  ', 'stop'),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([
      { role: 'user', text: 'Real prompt' },
      { role: 'assistant', text: 'String answer.' },
    ]);
  });

  it('skips assistant messages without a stop reason and empty text turns', () => {
    const content = jsonl([
      header(),
      userEntry('e1', 'Prompt'),
      assistantEntry('e2', [text('No stop reason.')]),
      assistantEntry('e3', [text('   ')], 'stop'),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([{ role: 'user', text: 'Prompt' }]);
  });

  it('tolerates malformed lines, unknown entry types and unknown content parts', () => {
    const content = jsonl([
      header(),
      '{not-json',
      '',
      '42',
      'null',
      { type: 'model_change', id: 'e1', provider: 'x', modelId: 'y' },
      { type: 'usage', id: 'e2', kind: 'turn' },
      { type: 'compaction', id: 'e3', summary: 'Compacted' },
      { type: 'custom', id: 'e4', customType: 'talk', data: { text: 'Not legacy' } },
      {
        type: 'custom_message',
        id: 'e5',
        customType: 'talk',
        content: 'Not legacy',
        display: true,
      },
      { type: 'declaration', id: 'e6' },
      { type: 'unknown_future_entry', id: 'e7', payload: {} },
      { type: 'message', id: 'e8', message: 'not-an-object' },
      messageEntry('e9', { role: 'system', content: 'System note' }),
      messageEntry('e10', { role: 'toolResult', content: [text('Result')] }),
      userEntry('e11', [text('Real prompt'), { type: 'unknownPart', value: 1 }]),
      assistantEntry(
        'e12',
        [
          { type: 'unknownPart' },
          text('Real answer'),
          { type: 'image', data: 'x', mimeType: 'image/png' },
        ],
        'stop',
      ),
    ]);

    expect(projectLegacyTranscript(content)).toEqual([
      { role: 'user', text: 'Real prompt' },
      { role: 'assistant', text: 'Real answer' },
    ]);
  });

  it('returns an empty projection for empty content', () => {
    expect(projectLegacyTranscript('')).toEqual([]);
    expect(projectLegacyTranscript('\n\n')).toEqual([]);
  });
});

describe('projectLegacyTranscriptBefore', () => {
  it('keeps only entries strictly before the cutoff and tolerates missing timestamps', () => {
    const content = jsonl([
      header(),
      {
        ...(userEntry('e1', 'Old prompt') as Record<string, unknown>),
        timestamp: '2025-01-01T00:00:01.000Z',
      },
      {
        ...(assistantEntry('e2', [text('Old answer.')], 'stop') as Record<string, unknown>),
        timestamp: '2025-01-01T00:00:02.000Z',
      },
      {
        ...(userEntry('e3', 'New prompt') as Record<string, unknown>),
        timestamp: '2025-06-01T00:00:01.000Z',
      },
      {
        ...(assistantEntry('e4', [text('New answer.')], 'stop') as Record<string, unknown>),
        timestamp: '2025-06-01T00:00:02.000Z',
      },
      {
        type: 'message',
        id: 'e5',
        parentId: null,
        message: { role: 'user', content: 'Untimestamped legacy' },
      },
    ]);

    expect(projectLegacyTranscriptBefore(content, '2025-06-01T00:00:00.000Z')).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
      { role: 'user', text: 'Untimestamped legacy' },
    ]);
    expect(projectLegacyTranscript(content)).toHaveLength(5);
  });
});

describe('projectLegacyTranscriptBefore with excludeTurn', () => {
  it('cuts at the start of the turn containing the first Conversation record', () => {
    const content = jsonl([
      header(),
      {
        ...(userEntry('e1', 'Old prompt') as Record<string, unknown>),
        timestamp: '2025-01-01T00:00:01.000Z',
      },
      {
        ...(assistantEntry('e2', [text('Old answer.')], 'stop') as Record<string, unknown>),
        timestamp: '2025-01-01T00:00:02.000Z',
      },
      {
        ...(userEntry('e3', 'New prompt') as Record<string, unknown>),
        timestamp: '2025-01-01T00:01:01.000Z',
      },
      {
        ...(assistantEntry('e4', [text('New answer.')], 'stop') as Record<string, unknown>),
        timestamp: '2025-01-01T00:01:02.000Z',
      },
    ]);

    expect(projectLegacyTranscriptBefore(content, '2025-01-01T00:01:03.000Z', true)).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);
    expect(projectLegacyTranscriptBefore(content, '2025-01-01T00:01:03.000Z')).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
      { role: 'user', text: 'New prompt' },
      { role: 'assistant', text: 'New answer.' },
    ]);
  });

  it('drops every timestamped entry when no user prompt precedes the cutoff', () => {
    const content = jsonl([
      header(),
      {
        ...(userEntry('e1', 'New prompt') as Record<string, unknown>),
        timestamp: '2025-01-01T00:01:01.000Z',
      },
      {
        ...(assistantEntry('e2', [text('New answer.')], 'stop') as Record<string, unknown>),
        timestamp: '2025-01-01T00:01:02.000Z',
      },
    ]);

    expect(projectLegacyTranscriptBefore(content, '2025-01-01T00:00:30.000Z', true)).toEqual([]);
  });
});

describe('readLegacyTranscript', () => {
  it('reads and projects a pi JSONL file', async () => {
    const directory = tempDirectory();
    const filePath = path.join(directory, 'session.jsonl');
    writeFileSync(
      filePath,
      jsonl([
        header(),
        userEntry('e1', 'Hello from disk'),
        assistantEntry('e2', [text('Hello back.')], 'stop'),
      ]),
      'utf8',
    );

    const turns: LegacyTurn[] = await readLegacyTranscript(filePath);
    expect(turns).toEqual([
      { role: 'user', text: 'Hello from disk' },
      { role: 'assistant', text: 'Hello back.' },
    ]);
  });

  it('returns an empty list for a missing file', async () => {
    const directory = tempDirectory();
    await expect(readLegacyTranscript(path.join(directory, 'missing.jsonl'))).resolves.toEqual([]);
  });

  it('applies an optional cutoff when reading from disk', async () => {
    const directory = tempDirectory();
    const filePath = path.join(directory, 'session.jsonl');
    writeFileSync(
      filePath,
      jsonl([
        header(),
        {
          ...(userEntry('e1', 'Old prompt') as Record<string, unknown>),
          timestamp: '2025-01-01T00:00:01.000Z',
        },
        {
          ...(assistantEntry('e2', [text('Old answer.')], 'stop') as Record<string, unknown>),
          timestamp: '2025-01-01T00:00:02.000Z',
        },
        {
          ...(userEntry('e3', 'New prompt') as Record<string, unknown>),
          timestamp: '2025-06-01T00:00:01.000Z',
        },
      ]),
      'utf8',
    );

    expect(await readLegacyTranscript(filePath, '2025-06-01T00:00:00.000Z')).toEqual([
      { role: 'user', text: 'Old prompt' },
      { role: 'assistant', text: 'Old answer.' },
    ]);
  });

  it('returns an empty list when the path is unreadable', async () => {
    const directory = tempDirectory();
    await expect(readLegacyTranscript(directory)).resolves.toEqual([]);
  });

  it('returns an empty list when the file has no valid turns', async () => {
    const directory = tempDirectory();
    const filePath = path.join(directory, 'empty.jsonl');
    writeFileSync(filePath, '{broken\n', 'utf8');
    await expect(readLegacyTranscript(filePath)).resolves.toEqual([]);
  });
});
