import { describe, expect, it } from 'vitest';

import {
  CONVERSATION_COPY,
  CONVERSATIONS_STATE_VERSION,
  CONVERSATION_SILENT_TURN_TEXT,
  EMPTY_CONVERSATION_SNAPSHOT,
  TALK_MESSAGE_MAX_LENGTH,
  buildConversationEntries,
  formatClockTime,
  formatCompactTokens,
  formatConversationMeter,
  formatPendingRetroSummary,
  formatResolvedQuestionnaireLine,
  metersEqual,
  questionCountLabel,
  parseConversationMeter,
  parseConversationRecord,
  parseConversationSnapshot,
  parseConversationsState,
  parsePendingRetro,
  serializeConversationsState,
  toResolvedQuestionnaireEntry,
  validateTalkParams,
} from '../src/shared/conversation';
import type {
  ConversationMeter,
  ConversationRecord,
  ConversationSnapshot,
  LegacyTurn,
  ResolvedQuestionnaireEntry,
} from '../src/shared/conversation';
import { IDLE_HINT, QUEUE_HINT } from '../src/shared/queue';
import type { PendingQuestionnaire, QuestionnaireRecord } from '../src/shared/questionnaire';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const LATER_AT = '2026-12-30T10:10:00.000Z';
const resolvedAtLocal = (hours: number, minutes: number): string =>
  new Date(2026, 11, 30, hours, minutes).toISOString();

function humanMessage(id: string, text: string, createdAt = CREATED_AT): ConversationRecord {
  return { id, kind: 'humanMessage', text, createdAt };
}

function agentMessage(id: string, text: string, createdAt = LATER_AT): ConversationRecord {
  return { id, kind: 'agentMessage', text, createdAt };
}

function resolvedEntry(
  id: string,
  status: ResolvedQuestionnaireEntry['status'],
  questionCount: number,
  resolvedAt: string,
): ResolvedQuestionnaireEntry {
  return { id, kind: 'resolvedQuestionnaire', status, questionCount, resolvedAt };
}

function answeredQuestionnaire(id: string, resolvedAt: string): QuestionnaireRecord {
  return {
    id,
    status: 'Answered',
    questions: [
      { prompt: 'Which database?', recommendation: 'PostgreSQL', answer: 'PostgreSQL' },
      { prompt: 'Which deployment?', answer: '' },
    ],
    createdAt: CREATED_AT,
    resolvedAt,
  };
}

const pendingQuestionnaire: PendingQuestionnaire = {
  id: 'q-pending',
  context: 'Need two answers.',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?', recommendation: 'Yes' }],
  createdAt: CREATED_AT,
};

describe('conversation constants and copy', () => {
  it('exposes the settled state version, limits and silent-turn line', () => {
    expect(CONVERSATIONS_STATE_VERSION).toBe(1);
    expect(TALK_MESSAGE_MAX_LENGTH).toBe(8000);
    expect(CONVERSATION_SILENT_TURN_TEXT).toBe(
      'The agent ended its turn without a conversation message.',
    );
    expect(CONVERSATION_COPY.silentTurn).toBe(CONVERSATION_SILENT_TURN_TEXT);
  });

  it('pins the settled Conversation Tab copy verbatim', () => {
    expect(CONVERSATION_COPY.humanLabel).toBe('You');
    expect(CONVERSATION_COPY.agentLabel).toBe('Agent');
    expect(CONVERSATION_COPY.legacyLabel).toBe('Legacy transcript · Earlier turn · read-only');
    expect(CONVERSATION_COPY.working).toBe('Working…');
    expect(CONVERSATION_COPY.empty).toBe('No conversation yet');
    expect(CONVERSATION_COPY.emptyBody).toBe(
      'Messages you and the agent write will show up here. The agent\u2019s work still runs in Terminal.',
    );
    expect(CONVERSATION_COPY.composerPlaceholder).toBe('Describe what should happen next…');
    expect(CONVERSATION_COPY.pendingQuestionnaireHeader).toBe('Pending Questionnaire');
    expect(CONVERSATION_COPY.pendingRetroHeader).toBe('Pending Retro');
    expect(CONVERSATION_COPY.answerInFeedback).toBe('Answer in Feedback');
    expect(CONVERSATION_COPY.openRetroInFeedback).toBe('Open Retro in Feedback');
    expect(CONVERSATION_COPY.retroSummary).toBe('3 reflection questions · ready when you are');
    expect(CONVERSATION_COPY.viewInFeedback).toBe('View in Feedback →');
    expect(CONVERSATION_COPY.contextUnavailable).toBe('Context unavailable');
    expect(CONVERSATION_COPY.idleHint).toBe(IDLE_HINT);
    expect(CONVERSATION_COPY.queueHint).toBe(QUEUE_HINT);
  });

  it('shares the question count label and meter comparison helpers', () => {
    expect(questionCountLabel(1)).toBe('1 question');
    expect(questionCountLabel(2)).toBe('2 questions');
    const meter: ConversationMeter = {
      contextTokens: 1,
      contextWindow: 2,
      contextPercent: 3,
      sessionTokens: 4,
    };
    expect(metersEqual(meter, { ...meter })).toBe(true);
    expect(metersEqual(meter, { ...meter, sessionTokens: 5 })).toBe(false);
    expect(metersEqual(null, meter)).toBe(false);
    expect(metersEqual(null, null)).toBe(true);
  });

  it('formats the pending Retro summary with the settled suffix', () => {
    expect(formatPendingRetroSummary({ id: 'r1', questionCount: 3, createdAt: CREATED_AT })).toBe(
      CONVERSATION_COPY.retroSummary,
    );
    expect(formatPendingRetroSummary({ id: 'r2', questionCount: 1, createdAt: CREATED_AT })).toBe(
      '1 reflection question · ready when you are',
    );
  });
});

describe('validateTalkParams', () => {
  it('accepts a trimmed message body and rejects blank or oversized ones', () => {
    expect(validateTalkParams({ mode: 'message', text: '  Working on it.  ' })).toEqual({
      ok: true,
      value: { mode: 'message', text: 'Working on it.' },
    });
    expect(validateTalkParams({ mode: 'message', text: '   ' })).toEqual({
      ok: false,
      error: 'talk message text must be a non-empty string.',
    });
    expect(validateTalkParams({ mode: 'message', text: 42 })).toEqual({
      ok: false,
      error: 'talk message text must be a non-empty string.',
    });
    expect(validateTalkParams({ mode: 'message', text: '**Bold** with `code`.' })).toEqual({
      ok: true,
      value: { mode: 'message', text: '**Bold** with `code`.' },
    });
    expect(
      validateTalkParams({ mode: 'message', text: 'a'.repeat(TALK_MESSAGE_MAX_LENGTH) }).ok,
    ).toBe(true);
    expect(
      validateTalkParams({ mode: 'message', text: 'a'.repeat(TALK_MESSAGE_MAX_LENGTH + 1) }),
    ).toEqual({
      ok: false,
      error: `talk message text must be at most ${String(TALK_MESSAGE_MAX_LENGTH)} characters.`,
    });
  });

  it('delegates questionnaire mode to Questionnaire validation', () => {
    expect(
      validateTalkParams({
        mode: 'questionnaire',
        context: '  We need to lock the schema.  ',
        questions: [
          { prompt: '  Which database?  ', recommendation: '  PostgreSQL  ' },
          { prompt: 'Which deployment?' },
        ],
      }),
    ).toEqual({
      ok: true,
      value: {
        mode: 'questionnaire',
        context: 'We need to lock the schema.',
        questions: [
          { prompt: 'Which database?', recommendation: 'PostgreSQL' },
          { prompt: 'Which deployment?' },
        ],
      },
    });

    expect(
      validateTalkParams({ mode: 'questionnaire', questions: [{ prompt: 'Only one?' }] }),
    ).toEqual({
      ok: false,
      error: 'A Questionnaire needs at least two Questions; ask a single question in chat instead.',
    });
    expect(validateTalkParams({ mode: 'questionnaire', questions: 'nope' })).toEqual({
      ok: false,
      error: 'Questionnaire questions must be an array.',
    });
  });

  it('rejects the reserved retro mode with a clear unavailable message', () => {
    expect(validateTalkParams({ mode: 'retro' })).toEqual({
      ok: false,
      error: 'talk mode "retro" is not available yet; Retro work has not landed.',
    });
  });

  it('rejects missing, unknown and non-object modes', () => {
    expect(validateTalkParams({ text: 'Hello' })).toEqual({
      ok: false,
      error: 'talk requires a mode of "message", "questionnaire" or "retro".',
    });
    expect(validateTalkParams({ mode: 'shout', text: 'Hello' })).toEqual({
      ok: false,
      error: 'talk mode must be "message", "questionnaire" or "retro".',
    });
    expect(validateTalkParams('message')).toEqual({
      ok: false,
      error: 'talk input must be an object.',
    });
  });
});

describe('parseConversationRecord and conversation state', () => {
  it('parses stored human, agent and silent-turn records', () => {
    expect(parseConversationRecord(humanMessage('m1', 'Hello'))).toEqual(
      humanMessage('m1', 'Hello'),
    );
    expect(parseConversationRecord(agentMessage('m2', 'Done'))).toEqual(agentMessage('m2', 'Done'));
    expect(
      parseConversationRecord({
        id: 'm3',
        kind: 'silentTurn',
        text: CONVERSATION_SILENT_TURN_TEXT,
        createdAt: LATER_AT,
      }),
    ).toEqual({
      id: 'm3',
      kind: 'silentTurn',
      text: CONVERSATION_SILENT_TURN_TEXT,
      createdAt: LATER_AT,
    });
  });

  it('rejects malformed stored records including derived resolved lines', () => {
    expect(parseConversationRecord(null)).toBeNull();
    expect(
      parseConversationRecord({ ...humanMessage('m1', 'Hello'), kind: 'pendingRetro' }),
    ).toBeNull();
    expect(
      parseConversationRecord({ ...humanMessage('m1', 'Hello'), kind: 'resolvedQuestionnaire' }),
    ).toBeNull();
    expect(parseConversationRecord({ ...humanMessage('m1', 'Hello'), id: '' })).toBeNull();
    expect(parseConversationRecord({ ...humanMessage('m1', 'Hello'), text: '   ' })).toBeNull();
    expect(parseConversationRecord({ ...humanMessage('m1', 'Hello'), createdAt: '' })).toBeNull();
    expect(parseConversationRecord('not-a-record')).toBeNull();
  });

  it('parses ConversationsState tolerantly, dropping malformed and duplicate records', () => {
    const state = parseConversationsState({
      version: 1,
      sessions: {
        s1: [
          humanMessage('m1', 'Hello'),
          humanMessage('m1', 'Duplicate id'),
          { ...agentMessage('m2', 'Done'), kind: 'resolvedQuestionnaire' },
          agentMessage('m2', 'Done'),
          'malformed',
        ],
        empty: [],
        bad: 'nope',
        '': [humanMessage('m3', 'No session id')],
      },
    });
    expect(state).toEqual({
      version: 1,
      sessions: { s1: [humanMessage('m1', 'Hello'), agentMessage('m2', 'Done')] },
    });
    expect(parseConversationsState({ version: 2, sessions: {} })).toBeNull();
    expect(parseConversationsState({ version: 1, sessions: [] })).toBeNull();
    expect(parseConversationsState(undefined)).toBeNull();
  });

  it('serializes plain records, preserving version and order and omitting empty sessions', () => {
    const records = [humanMessage('m1', 'Hello'), agentMessage('m2', 'Done')];
    expect(
      serializeConversationsState({
        version: CONVERSATIONS_STATE_VERSION,
        sessions: { s1: records, s2: [] },
      }),
    ).toEqual({ version: 1, sessions: { s1: records } });
  });
});

describe('formatted Conversation Message marker', () => {
  const formattedAgent: ConversationRecord = {
    id: 'm-formatted',
    kind: 'agentMessage',
    text: '**Done** with `npm run check`.',
    createdAt: LATER_AT,
    format: 'formatted',
  };

  it('parses the marker on agent messages only and drops unknown marker values', () => {
    expect(parseConversationRecord(formattedAgent)).toEqual(formattedAgent);
    expect(parseConversationRecord({ ...agentMessage('m2', 'Done'), format: 'bogus' })).toEqual(
      agentMessage('m2', 'Done'),
    );
    expect(
      parseConversationRecord({ ...humanMessage('m1', 'Hello'), format: 'formatted' }),
    ).toEqual(humanMessage('m1', 'Hello'));
    expect(
      parseConversationRecord({
        id: 'm3',
        kind: 'silentTurn',
        text: CONVERSATION_SILENT_TURN_TEXT,
        createdAt: LATER_AT,
        format: 'formatted',
      }),
    ).toEqual({
      id: 'm3',
      kind: 'silentTurn',
      text: CONVERSATION_SILENT_TURN_TEXT,
      createdAt: LATER_AT,
    });
  });

  it('keeps the marker through ConversationsState parse and serialize, leaving older records plain', () => {
    const plainAgent = agentMessage('m2', 'Plain');
    const state = {
      version: CONVERSATIONS_STATE_VERSION,
      sessions: { s1: [humanMessage('m1', 'Hello'), plainAgent, formattedAgent] },
    } as const;
    const serialized = serializeConversationsState(state);
    expect(serialized).toEqual({
      version: 1,
      sessions: { s1: [humanMessage('m1', 'Hello'), plainAgent, formattedAgent] },
    });
    expect(serialized.sessions['s1']?.[1]).not.toHaveProperty('format');
    expect(parseConversationsState(serialized)).toEqual(serialized);
  });

  it('carries the marker through the Conversation snapshot IPC round trip', () => {
    const snapshot: ConversationSnapshot = {
      ...EMPTY_CONVERSATION_SNAPSHOT,
      sessionId: 's1',
      entries: [formattedAgent, agentMessage('m2', 'Plain')],
    };
    expect(parseConversationSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });
});

describe('derived resolved Questionnaire entries', () => {
  it('maps Answered, Dismissed and Stale records and skips Pending', () => {
    const resolvedAt = resolvedAtLocal(10, 5);
    expect(
      toResolvedQuestionnaireEntry({
        ...answeredQuestionnaire('q0', resolvedAt),
        status: 'Pending',
      }),
    ).toBeNull();
    expect(toResolvedQuestionnaireEntry(answeredQuestionnaire('q1', resolvedAt))).toEqual(
      resolvedEntry('q1', 'Answered', 2, resolvedAt),
    );
    expect(
      toResolvedQuestionnaireEntry({
        ...answeredQuestionnaire('q2', resolvedAt),
        status: 'Dismissed',
      }),
    ).toEqual(resolvedEntry('q2', 'Dismissed', 2, resolvedAt));
    const staleWithoutResolvedAt: QuestionnaireRecord = {
      ...answeredQuestionnaire('q3', resolvedAt),
      status: 'Stale',
      createdAt: CREATED_AT,
    };
    delete (staleWithoutResolvedAt as { resolvedAt?: string }).resolvedAt;
    expect(toResolvedQuestionnaireEntry(staleWithoutResolvedAt)).toEqual(
      resolvedEntry('q3', 'Stale', 2, CREATED_AT),
    );
  });

  it('formats the compact resolved status line for each status', () => {
    const at = resolvedAtLocal(10, 5);
    expect(formatResolvedQuestionnaireLine(resolvedEntry('q1', 'Answered', 2, at))).toBe(
      'Questionnaire answered · 2 questions · 10:05',
    );
    expect(formatResolvedQuestionnaireLine(resolvedEntry('q2', 'Dismissed', 3, at))).toBe(
      'Questionnaire dismissed · 3 questions · 10:05',
    );
    expect(formatResolvedQuestionnaireLine(resolvedEntry('q3', 'Stale', 2, at))).toBe(
      'Questionnaire stale · 2 questions · 10:05',
    );
    expect(formatResolvedQuestionnaireLine(resolvedEntry('q4', 'Answered', 1, at))).toBe(
      'Questionnaire answered · 1 question · 10:05',
    );
    expect(formatResolvedQuestionnaireLine(resolvedEntry('q5', 'Answered', 2, 'not-a-date'))).toBe(
      'Questionnaire answered · 2 questions · --:--',
    );
  });

  it('formats deterministic local HH:MM clock times', () => {
    expect(formatClockTime(resolvedAtLocal(9, 7))).toBe('09:07');
    expect(formatClockTime('invalid')).toBe('--:--');
  });
});

describe('buildConversationEntries', () => {
  it('merges stored entries and derived lines in chronological display order', () => {
    const records = [
      humanMessage('m1', 'First', '2026-12-30T10:00:00.000Z'),
      agentMessage('m3', 'Third', '2026-12-30T10:10:00.000Z'),
    ];
    const resolved = [
      resolvedEntry('q2', 'Dismissed', 2, '2026-12-30T10:15:00.000Z'),
      resolvedEntry('q1', 'Answered', 2, '2026-12-30T10:05:00.000Z'),
    ];
    expect(buildConversationEntries(records, resolved).map((entry) => entry.id)).toEqual([
      'm1',
      'q1',
      'm3',
      'q2',
    ]);
  });

  it('is stable for equal timestamps and sorts stored records by createdAt', () => {
    const records = [
      agentMessage('late', 'Later', '2026-12-30T10:10:00.000Z'),
      humanMessage('early', 'Earlier', '2026-12-30T10:00:00.000Z'),
    ];
    const resolved = [
      resolvedEntry('tie-a', 'Answered', 2, '2026-12-30T10:00:00.000Z'),
      resolvedEntry('tie-b', 'Dismissed', 2, '2026-12-30T10:00:00.000Z'),
    ];
    expect(buildConversationEntries(records, resolved).map((entry) => entry.id)).toEqual([
      'early',
      'tie-a',
      'tie-b',
      'late',
    ]);
  });

  it('keeps derived lines deterministic when timestamps are unparseable', () => {
    const entries = buildConversationEntries(
      [humanMessage('m1', 'Hello', 'bad-date')],
      [resolvedEntry('q1', 'Answered', 2, 'also-bad')],
    );
    expect(entries.map((entry) => entry.id)).toEqual(['q1', 'm1']);
  });
});

describe('token meter formatting', () => {
  it('formats compact tokens for the settled examples and boundaries', () => {
    expect(formatCompactTokens(0)).toBe('0');
    expect(formatCompactTokens(500)).toBe('500');
    expect(formatCompactTokens(1500)).toBe('1.5k');
    expect(formatCompactTokens(10000)).toBe('10k');
    expect(formatCompactTokens(38200)).toBe('38.2k');
    expect(formatCompactTokens(200000)).toBe('200k');
    expect(formatCompactTokens(999500)).toBe('1M');
    expect(formatCompactTokens(1240000)).toBe('1.24M');
    expect(formatCompactTokens(2000000)).toBe('2M');
    expect(formatCompactTokens(12000000)).toBe('12M');
    expect(formatCompactTokens(Number.NaN)).toBe('0');
  });

  it('formats the complete meter exactly like the settled prototype', () => {
    const meter: ConversationMeter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1240000,
    };
    expect(formatConversationMeter(meter)).toEqual({
      contextText: 'Context 38.2k / 200k · 19%',
      sessionText: 'Session 1.24M tokens',
      incomplete: false,
    });
  });

  it('reports an incomplete context meter while keeping the Session total', () => {
    const afterCompaction: ConversationMeter = {
      contextTokens: null,
      contextWindow: 200000,
      contextPercent: null,
      sessionTokens: 1240000,
    };
    expect(formatConversationMeter(afterCompaction)).toEqual({
      contextText: 'Context unavailable',
      sessionText: 'Session 1.24M tokens',
      incomplete: true,
    });
    expect(
      formatConversationMeter({
        contextTokens: 38200,
        contextWindow: null,
        contextPercent: 19,
        sessionTokens: 1240000,
      }),
    ).toEqual({
      contextText: 'Context unavailable',
      sessionText: 'Session 1.24M tokens',
      incomplete: true,
    });
    expect(
      formatConversationMeter({
        contextTokens: 38200,
        contextWindow: 0,
        contextPercent: 19,
        sessionTokens: 1240000,
      }),
    ).toEqual({
      contextText: 'Context unavailable',
      sessionText: 'Session 1.24M tokens',
      incomplete: true,
    });
  });
});

describe('parsePendingRetro and parseConversationMeter', () => {
  it('parses valid pending Retros and rejects malformed ones', () => {
    expect(parsePendingRetro({ id: 'r1', questionCount: 3, createdAt: CREATED_AT })).toEqual({
      id: 'r1',
      questionCount: 3,
      createdAt: CREATED_AT,
    });
    expect(parsePendingRetro({ id: 'r1', questionCount: 0, createdAt: CREATED_AT })).toBeNull();
    expect(parsePendingRetro({ id: 'r1', questionCount: 1.5, createdAt: CREATED_AT })).toBeNull();
    expect(parsePendingRetro({ id: '', questionCount: 3, createdAt: CREATED_AT })).toBeNull();
    expect(parsePendingRetro(null)).toBeNull();
  });

  it('parses complete and nullable meters and rejects malformed ones', () => {
    const meter: ConversationMeter = {
      contextTokens: null,
      contextWindow: 200000,
      contextPercent: null,
      sessionTokens: 0,
    };
    expect(parseConversationMeter(meter)).toEqual(meter);
    expect(parseConversationMeter({ ...meter, sessionTokens: -1 })).toBeNull();
    expect(parseConversationMeter({ ...meter, contextTokens: 'many' })).toBeNull();
    expect(
      parseConversationMeter({ ...meter, contextWindow: Number.POSITIVE_INFINITY }),
    ).toBeNull();
    expect(parseConversationMeter(null)).toBeNull();
  });
});

describe('parseConversationSnapshot', () => {
  const legacyTurns: LegacyTurn[] = [
    { role: 'user', text: 'Earlier prompt' },
    { role: 'assistant', text: 'Earlier answer' },
  ];
  const snapshot: ConversationSnapshot = {
    sessionId: 's1',
    entries: [
      humanMessage('m1', 'Hello', CREATED_AT),
      resolvedEntry('q1', 'Answered', 2, resolvedAtLocal(10, 5)),
      agentMessage('m2', 'Done', LATER_AT),
      {
        id: 'm3',
        kind: 'silentTurn',
        text: CONVERSATION_SILENT_TURN_TEXT,
        createdAt: LATER_AT,
      },
    ],
    pendingQuestionnaire,
    pendingRetro: { id: 'r1', questionCount: 3, createdAt: CREATED_AT },
    meter: {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1240000,
    },
    working: true,
    legacyTurns,
    legacy: true,
  };

  it('round-trips a full snapshot through JSON for IPC', () => {
    const wire: unknown = JSON.parse(JSON.stringify(snapshot));
    expect(parseConversationSnapshot(wire)).toEqual(snapshot);
  });

  it('round-trips the empty snapshot', () => {
    expect(
      parseConversationSnapshot(JSON.parse(JSON.stringify(EMPTY_CONVERSATION_SNAPSHOT))),
    ).toEqual(EMPTY_CONVERSATION_SNAPSHOT);
  });

  it('defaults absent optional snapshot fields', () => {
    expect(parseConversationSnapshot({ sessionId: 's1', entries: [] })).toEqual({
      sessionId: 's1',
      entries: [],
      pendingQuestionnaire: null,
      pendingRetro: null,
      meter: null,
      working: false,
      legacyTurns: [],
      legacy: false,
    });
  });

  it('rejects malformed snapshots', () => {
    expect(parseConversationSnapshot(null)).toBeNull();
    expect(parseConversationSnapshot({ entries: [] })).toBeNull();
    expect(parseConversationSnapshot({ sessionId: 's1', entries: 'nope' })).toBeNull();
    expect(
      parseConversationSnapshot({
        sessionId: 's1',
        entries: [{ ...humanMessage('m1', 'Hello'), kind: 'bogus' }],
      }),
    ).toBeNull();
    expect(
      parseConversationSnapshot({
        sessionId: 's1',
        entries: [],
        pendingQuestionnaire: { id: 'q' },
      }),
    ).toBeNull();
    expect(
      parseConversationSnapshot({ sessionId: 's1', entries: [], pendingRetro: { id: 'r1' } }),
    ).toBeNull();
    expect(
      parseConversationSnapshot({ sessionId: 's1', entries: [], meter: { sessionTokens: 1 } }),
    ).toBeNull();
    expect(parseConversationSnapshot({ sessionId: 's1', entries: [], working: 'yes' })).toBeNull();
    expect(parseConversationSnapshot({ sessionId: 's1', entries: [], legacy: 1 })).toBeNull();
    expect(
      parseConversationSnapshot({
        sessionId: 's1',
        entries: [],
        legacyTurns: [{ role: 'system', text: 'x' }],
      }),
    ).toBeNull();
  });
});
