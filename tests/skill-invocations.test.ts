import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  EMPTY_SKILL_INVOCATION_COUNTS,
  SKILL_INVOCATIONS_STATE_VERSION,
  aggregateInvocationCounts,
  applyTranscriptChunk,
  dedupeInvocationEvents,
  extractInvocationEventsFromJsonl,
  invocationCountsFor,
  normalizeSkillPath,
  parseInvocationTimestampMs,
  parseSkillInvocationsState,
  skillNameFromPath,
} from '../src/shared/skill-invocations';
import type {
  InvocationEventRecord,
  SessionInvocationCacheRecord,
} from '../src/shared/skill-invocations';
import { writePiTranscriptEntries } from './helpers/pi-transcript';

const NOW_MS = Date.UTC(2027, 0, 2, 8, 30, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW_ISO = '2027-01-02T08:30:00.000Z';
const PAST_ISO = '2027-01-01T15:48:38.967Z';

const KNOWN_SKILL_PATHS: ReadonlyMap<string, string> = new Map([
  ['/home/user/.agents/skills/grill-me/SKILL.md', 'grill-me'],
  ['/repo/mattpocock-skills/skills/engineering/foo/SKILL.md', 'to-spec'],
]);

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-skill-invocations-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function skillBlock(name: string, location = `/home/user/.agents/skills/${name}/SKILL.md`): string {
  return `<skill name="${name}" location="${location}">\nReferences are relative to ${location}.\n\nDo the thing.\n</skill>`;
}

function messageEntry(timestamp: string | undefined, message: unknown): Record<string, unknown> {
  return {
    type: 'message',
    ...(timestamp === undefined ? {} : { timestamp }),
    message,
  };
}

function userEntry(timestamp: string | undefined, text: string): Record<string, unknown> {
  return messageEntry(timestamp, { role: 'user', content: [{ type: 'text', text }] });
}

function userAssistantTextEntry(
  timestamp: string | undefined,
  text: string,
): Record<string, unknown> {
  return messageEntry(timestamp, { role: 'assistant', content: [{ type: 'text', text }] });
}

function readEntry(
  timestamp: string | undefined,
  readPath: string,
  toolName = 'read',
): Record<string, unknown> {
  return messageEntry(timestamp, {
    role: 'assistant',
    content: [{ type: 'toolCall', id: 'call-1', name: toolName, arguments: { path: readPath } }],
  });
}

function linesText(entries: readonly unknown[]): string {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

function extract(
  text: string,
  options: { startTurn?: number; nowMs?: number } = {},
): ReturnType<typeof extractInvocationEventsFromJsonl> {
  return extractInvocationEventsFromJsonl(text, {
    startTurn: options.startTurn ?? 0,
    knownSkillPaths: KNOWN_SKILL_PATHS,
    nowMs: options.nowMs ?? NOW_MS,
  });
}

describe('parseInvocationTimestampMs', () => {
  it('accepts ISO-8601 UTC timestamps with a Z suffix', () => {
    expect(parseInvocationTimestampMs(PAST_ISO, NOW_MS)).toBe(Date.parse(PAST_ISO));
    expect(parseInvocationTimestampMs('2027-01-02T08:30:00Z', NOW_MS)).toBe(NOW_MS);
  });

  it('rejects missing, invalid and non-UTC timestamps', () => {
    for (const value of [
      undefined,
      null,
      '',
      7,
      'not-a-date',
      '2026-13-01T00:00:00Z',
      '2026-02-30T00:00:00Z',
      '2027-01-01T15:48:38+00:00',
      '2027-01-01T15:48:38',
      '2027-01-01T15:48:38z',
    ]) {
      expect(parseInvocationTimestampMs(value, NOW_MS)).toBeNull();
    }
  });

  it('tolerates a small future skew but rejects clearly future timestamps', () => {
    const skewMs = 5 * 60 * 1000;
    expect(parseInvocationTimestampMs(new Date(NOW_MS + skewMs).toISOString(), NOW_MS)).toBe(
      NOW_MS + skewMs,
    );
    expect(
      parseInvocationTimestampMs(new Date(NOW_MS + skewMs + 1).toISOString(), NOW_MS),
    ).toBeNull();
  });
});

describe('normalizeSkillPath and skillNameFromPath', () => {
  it('normalizes separators, duplicate slashes and dot segments', () => {
    expect(normalizeSkillPath('/home/user//skills/./grill/../grill-me/SKILL.md')).toBe(
      '/home/user/skills/grill-me/SKILL.md',
    );
    expect(normalizeSkillPath('C:\\Users\\user\\.agents\\skills\\pr\\SKILL.md')).toBe(
      'C:/Users/user/.agents/skills/pr/SKILL.md',
    );
    expect(normalizeSkillPath('/home/user/skills/pr/')).toBe('/home/user/skills/pr');
  });

  it('prefers a known catalog path over the parent directory fallback', () => {
    expect(
      skillNameFromPath(
        '/repo/mattpocock-skills/skills/engineering/foo/SKILL.md',
        KNOWN_SKILL_PATHS,
      ),
    ).toBe('to-spec');
    expect(
      skillNameFromPath(
        '/repo/mattpocock-skills/skills/engineering/foo/../foo/SKILL.md',
        KNOWN_SKILL_PATHS,
      ),
    ).toBe('to-spec');
  });

  it('falls back to the parent directory name for unknown SKILL.md paths', () => {
    expect(skillNameFromPath('/home/user/.agents/skills/grilling/SKILL.md', new Map())).toBe(
      'grilling',
    );
    expect(skillNameFromPath('C:\\Users\\user\\.agents\\skills\\pr\\SKILL.md', new Map())).toBe(
      'pr',
    );
  });

  it('rejects paths that are not SKILL.md files', () => {
    for (const value of [
      '',
      '/home/user/.agents/skills/pr/README.md',
      '/home/user/.agents/skills/pr/skill.md',
      '/home/user/.agents/skills/pr/SKILL.md/',
      'SKILL.md',
    ]) {
      expect(skillNameFromPath(value, new Map())).toBeNull();
    }
  });
});

describe('extractInvocationEventsFromJsonl', () => {
  it('records anchored explicit skill blocks in user messages', () => {
    const text = linesText([
      {
        type: 'session',
        version: 3,
        id: 's1',
        timestamp: '2025-01-01T00:00:00.000Z',
        cwd: '/work',
      },
      userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nplease grill this`),
    ]);

    const result = extract(text);

    expect(result.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 },
    ]);
    expect(result.nextTurn).toBe(1);
    expect(result.consumedBytes).toBe(Buffer.byteLength(text, 'utf8'));
  });

  it('ignores unanchored skill-block text in prose, assistant text and tool results', () => {
    const text = linesText([
      userEntry(PAST_ISO, `please use ${skillBlock('grill-me')}`),
      userAssistantTextEntry(PAST_ISO, skillBlock('grill-me')),
      {
        type: 'message',
        timestamp: PAST_ISO,
        message: {
          role: 'toolResult',
          content: [{ type: 'text', text: skillBlock('grill-me') }],
        },
      },
    ]);

    expect(extract(text).events).toEqual([]);
  });

  it('records agent-loaded reads of SKILL.md from assistant read tool calls', () => {
    const text = linesText([
      userEntry(PAST_ISO, 'load the skill'),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grill-me/SKILL.md'),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/README.md'),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md', 'bash'),
      messageEntry(PAST_ISO, {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'call-2', name: 'read', arguments: { path: 7 } }],
      }),
    ]);

    expect(extract(text).events).toEqual([
      { skill: 'grilling', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 1 },
      { skill: 'grill-me', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 1 },
    ]);
  });

  it('starts a new turn on every user message and keeps events across turns', () => {
    const text = linesText([
      userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nfirst`),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grill-me/SKILL.md'),
      userEntry(NOW_ISO, 'plain follow-up'),
      readEntry(NOW_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
    ]);

    const result = extract(text);

    expect(result.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 },
      { skill: 'grill-me', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 1 },
      { skill: 'grilling', kind: 'agentLoaded', timestampMs: Date.parse(NOW_ISO), turn: 2 },
    ]);
    expect(result.nextTurn).toBe(2);
  });

  it('skips events with missing, invalid, non-UTC or far-future timestamps but still counts turns', () => {
    const futureIso = new Date(NOW_MS + 10 * 60 * 1000).toISOString();
    const text = linesText([
      userEntry(undefined, `${skillBlock('grill-me')}\n\nno timestamp`),
      userEntry(PAST_ISO.replace('Z', '+00:00'), `${skillBlock('grill-me')}\n\nnon-utc`),
      userEntry(futureIso, `${skillBlock('grill-me')}\n\nfuture`),
      userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nvalid`),
      readEntry('nope', '/home/user/.agents/skills/grilling/SKILL.md'),
    ]);

    const result = extract(text);

    expect(result.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 4 },
    ]);
    expect(result.nextTurn).toBe(4);
  });

  it('tolerates malformed and non-message lines while counting complete events', () => {
    const text = [
      JSON.stringify({ type: 'session', version: 3, id: 's1' }),
      '{not json',
      '',
      JSON.stringify({ type: 'model_change', timestamp: PAST_ISO }),
      JSON.stringify(userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`)),
      '   ',
      JSON.stringify(readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md')),
      '',
    ].join('\n');

    const result = extract(text);

    expect(
      result.events.map((event) => `${event.kind}:${event.skill}:${String(event.turn)}`),
    ).toEqual(['explicit:grill-me:1', 'agentLoaded:grilling:1']);
  });

  it('leaves a partial trailing line unconsumed for the next incremental scan', () => {
    const complete = linesText([userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`)]);
    const pending = JSON.stringify(
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
    );
    const chunk = `${complete}${pending.slice(0, 20)}`;

    const first = extract(chunk, { startTurn: 0 });

    expect(first.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 },
    ]);
    expect(first.consumedBytes).toBe(Buffer.byteLength(complete, 'utf8'));

    const second = extract(`${pending}\n`, { startTurn: first.nextTurn });
    expect(second.events).toEqual([
      { skill: 'grilling', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 1 },
    ]);
  });

  it('consumes nothing when the chunk has no complete line', () => {
    const result = extract('{"type":"message"', { startTurn: 3 });
    expect(result).toEqual({ events: [], nextTurn: 3, consumedBytes: 0 });
  });

  it('extracts events from a transcript written with the pi-transcript helper', () => {
    const directory = tempDirectory();
    const filePath = path.join(directory, 'session.jsonl');
    writePiTranscriptEntries(filePath, 'sess-1', '/work', [
      userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
    ]);

    const result = extract(readFileSync(filePath, 'utf8'));

    expect(result.events.map((event) => event.skill)).toEqual(['grill-me', 'grilling']);
  });
});

describe('dedupeInvocationEvents', () => {
  const event = (
    skill: string,
    kind: 'explicit' | 'agentLoaded',
    turn: number,
    timestampMs: number,
  ): InvocationEventRecord => ({ skill, kind, timestampMs, turn });

  it('collapses a same-turn explicit invocation and read into one explicit event', () => {
    const deduped = dedupeInvocationEvents([
      event('grill-me', 'explicit', 1, 100),
      event('grill-me', 'agentLoaded', 1, 200),
    ]);
    expect(deduped).toEqual([event('grill-me', 'explicit', 1, 100)]);
  });

  it('lets explicit win regardless of arrival order', () => {
    const deduped = dedupeInvocationEvents([
      event('grill-me', 'agentLoaded', 1, 200),
      event('grill-me', 'explicit', 1, 100),
    ]);
    expect(deduped).toEqual([event('grill-me', 'explicit', 1, 100)]);
  });

  it('counts duplicate reads in one turn once and keeps different turns separate', () => {
    const deduped = dedupeInvocationEvents([
      event('grilling', 'agentLoaded', 1, 100),
      event('grilling', 'agentLoaded', 1, 200),
      event('grilling', 'agentLoaded', 2, 300),
      event('grill-me', 'explicit', 1, 400),
    ]);
    expect(deduped).toEqual([
      event('grilling', 'agentLoaded', 1, 100),
      event('grilling', 'agentLoaded', 2, 300),
      event('grill-me', 'explicit', 1, 400),
    ]);
  });
});

describe('applyTranscriptChunk', () => {
  it('builds a session cache record from a fresh chunk', () => {
    const chunk = linesText([userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`)]);

    const record = applyTranscriptChunk(null, chunk, {
      sessionPath: '/pi/sess-1.jsonl',
      knownSkillPaths: KNOWN_SKILL_PATHS,
      nowMs: NOW_MS,
    });

    expect(record).toEqual({
      path: '/pi/sess-1.jsonl',
      processedBytes: Buffer.byteLength(chunk, 'utf8'),
      nextTurn: 1,
      events: [{ skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 }],
    });
  });

  it('dedupes a same-turn read appended in a later chunk against an existing explicit event', () => {
    const firstChunk = linesText([userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`)]);
    const existing = applyTranscriptChunk(null, firstChunk, {
      sessionPath: '/pi/sess-1.jsonl',
      knownSkillPaths: KNOWN_SKILL_PATHS,
      nowMs: NOW_MS,
    });
    const secondChunk = linesText([
      readEntry(PAST_ISO, '/home/user/.agents/skills/grill-me/SKILL.md'),
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
    ]);

    const next = applyTranscriptChunk(existing, secondChunk, {
      sessionPath: '/pi/sess-1.jsonl',
      knownSkillPaths: KNOWN_SKILL_PATHS,
      nowMs: NOW_MS,
    });

    expect(next.processedBytes).toBe(
      Buffer.byteLength(firstChunk, 'utf8') + Buffer.byteLength(secondChunk, 'utf8'),
    );
    expect(next.nextTurn).toBe(1);
    expect(next.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 },
      { skill: 'grilling', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 1 },
    ]);
  });

  it('resumes from the unconsumed partial line on the next chunk', () => {
    const complete = linesText([userEntry(PAST_ISO, `${skillBlock('grill-me')}\n\nrun`)]);
    const pending = JSON.stringify(
      readEntry(PAST_ISO, '/home/user/.agents/skills/grilling/SKILL.md'),
    );
    const splitAt = complete.length + 15;
    const first = applyTranscriptChunk(null, `${complete}${pending}`.slice(0, splitAt), {
      sessionPath: '/pi/sess-1.jsonl',
      knownSkillPaths: KNOWN_SKILL_PATHS,
      nowMs: NOW_MS,
    });

    expect(first.processedBytes).toBe(Buffer.byteLength(complete, 'utf8'));
    expect(first.events).toHaveLength(1);

    const second = applyTranscriptChunk(first, `${pending}\n`, {
      sessionPath: '/pi/sess-1.jsonl',
      knownSkillPaths: KNOWN_SKILL_PATHS,
      nowMs: NOW_MS,
    });

    expect(second.events.map((event) => `${event.kind}:${event.skill}`)).toEqual([
      'explicit:grill-me',
      'agentLoaded:grilling',
    ]);
  });
});

describe('parseSkillInvocationsState', () => {
  const validRecord: SessionInvocationCacheRecord = {
    path: '/pi/sess-1.jsonl',
    processedBytes: 512,
    nextTurn: 2,
    events: [
      { skill: 'grill-me', kind: 'explicit', timestampMs: Date.parse(PAST_ISO), turn: 1 },
      { skill: 'grilling', kind: 'agentLoaded', timestampMs: Date.parse(PAST_ISO), turn: 2 },
    ],
  };

  it('round-trips a valid cache state', () => {
    const state = { version: SKILL_INVOCATIONS_STATE_VERSION, sessions: { 'sess-1': validRecord } };
    expect(parseSkillInvocationsState(state)).toEqual(state);
  });

  it('rejects a missing, unknown or malformed section', () => {
    expect(parseSkillInvocationsState(undefined)).toBeNull();
    expect(parseSkillInvocationsState([])).toBeNull();
    expect(parseSkillInvocationsState({ version: 2, sessions: {} })).toBeNull();
    expect(parseSkillInvocationsState({ version: 1, sessions: [] })).toBeNull();
    expect(parseSkillInvocationsState({ version: 1 })).toBeNull();
  });

  it('drops malformed session records and events without touching the valid ones', () => {
    const parsed = parseSkillInvocationsState({
      version: 1,
      sessions: {
        '': validRecord,
        'bad-path': { ...validRecord, path: '' },
        'bad-offset': { ...validRecord, processedBytes: -4 },
        'sess-1': {
          ...validRecord,
          nextTurn: 'nope',
          events: [
            ...validRecord.events,
            { skill: '', kind: 'explicit', timestampMs: 1, turn: 1 },
            { skill: 'x', kind: 'sideways', timestampMs: 1, turn: 1 },
            { skill: 'x', kind: 'explicit', timestampMs: -1, turn: 1 },
            { skill: 'x', kind: 'explicit', timestampMs: 1, turn: -1 },
            null,
          ],
        },
      },
    });

    expect(parsed).toEqual({
      version: 1,
      sessions: {
        'sess-1': {
          ...validRecord,
          nextTurn: 3,
          events: validRecord.events,
        },
      },
    });
  });

  it('dedupes persisted events per turn and skill with explicit winning', () => {
    const parsed = parseSkillInvocationsState({
      version: 1,
      sessions: {
        'sess-1': {
          ...validRecord,
          events: [
            { skill: 'grill-me', kind: 'agentLoaded', timestampMs: 200, turn: 1 },
            { skill: 'grill-me', kind: 'explicit', timestampMs: 100, turn: 1 },
            { skill: 'grill-me', kind: 'agentLoaded', timestampMs: 300, turn: 2 },
          ],
        },
      },
    });

    expect(parsed?.sessions['sess-1']?.events).toEqual([
      { skill: 'grill-me', kind: 'explicit', timestampMs: 100, turn: 1 },
      { skill: 'grill-me', kind: 'agentLoaded', timestampMs: 300, turn: 2 },
    ]);
  });
});

describe('aggregateInvocationCounts', () => {
  const record = (events: readonly InvocationEventRecord[]): SessionInvocationCacheRecord => ({
    path: '/pi/session.jsonl',
    processedBytes: 0,
    nextTurn: 0,
    events,
  });

  it('aggregates last 30 days and all time per skill with an inclusive rolling cutoff', () => {
    const cutoff = NOW_MS - 30 * DAY_MS;
    const sessions = {
      'sess-1': record([
        { skill: 'grill-me', kind: 'explicit', timestampMs: cutoff, turn: 1 },
        { skill: 'grill-me', kind: 'agentLoaded', timestampMs: cutoff - 1, turn: 2 },
        { skill: 'grilling', kind: 'agentLoaded', timestampMs: NOW_MS, turn: 1 },
      ]),
      'sess-2': record([
        { skill: 'grilling', kind: 'agentLoaded', timestampMs: cutoff - 1, turn: 1 },
      ]),
    };

    const counts = aggregateInvocationCounts(sessions, NOW_MS);

    expect(counts).toEqual({
      'grill-me': {
        last30: { explicit: 1, agentLoaded: 0 },
        allTime: { explicit: 1, agentLoaded: 1 },
      },
      grilling: {
        last30: { explicit: 0, agentLoaded: 1 },
        allTime: { explicit: 0, agentLoaded: 2 },
      },
    });
  });

  it('returns zeros for a skill with no invocations', () => {
    const counts = aggregateInvocationCounts({}, NOW_MS);
    expect(counts).toEqual({});
    expect(invocationCountsFor(counts, 'grill-me')).toEqual(EMPTY_SKILL_INVOCATION_COUNTS);
    expect(invocationCountsFor(counts, 'grill-me')).toEqual({
      last30: { explicit: 0, agentLoaded: 0 },
      allTime: { explicit: 0, agentLoaded: 0 },
    });
  });
});
