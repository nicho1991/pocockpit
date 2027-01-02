import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, CATALOG_VERSION, createStateStore } from '../src/main/app-state';
import type { CatalogState } from '../src/main/app-state';
import { createConversationStore } from '../src/main/conversation-store';
import type { ConversationStore } from '../src/main/conversation-store';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import type { QuestionnaireStore } from '../src/main/questionnaire-store';
import {
  CONVERSATIONS_STATE_VERSION,
  CONVERSATION_SILENT_TURN_TEXT,
} from '../src/shared/conversation';
import type { ConversationSnapshot } from '../src/shared/conversation';
import { QUESTIONNAIRES_STATE_VERSION } from '../src/shared/questionnaire';
import type { PendingQuestionnaire, QuestionnairesState } from '../src/shared/questionnaire';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const NEXT_AT = '2026-12-30T10:05:00.000Z';
const LATER_AT = '2026-12-30T10:10:00.000Z';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function pendingQuestionnaire(overrides: { readonly id?: string } = {}): PendingQuestionnaire {
  return {
    id: overrides.id ?? 'q-1',
    context: 'Need two answers.',
    questions: [
      { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
      { prompt: 'Which deployment target?' },
    ],
    createdAt: CREATED_AT,
  };
}

interface Harness {
  readonly directory: string;
  readonly statePath: string;
  readonly store: ConversationStore;
  readonly questionnaires: QuestionnaireStore;
  readonly setNow: (value: string) => void;
  readonly reload: () => ConversationStore;
}

function createHarness(
  options: {
    readonly seed?: (statePath: string) => void;
    readonly now?: string;
    readonly withQuestionnaires?: boolean;
  } = {},
): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-conversation-store-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  options.seed?.(statePath);
  const appState = createStateStore(statePath, () => undefined);
  let currentNow = options.now ?? NEXT_AT;
  const now = (): string => currentNow;
  const questionnaires = createQuestionnaireStore({
    appState,
    now,
    logError: () => undefined,
  });
  const store = createConversationStore({
    appState,
    now,
    logError: () => undefined,
    ...(options.withQuestionnaires === false ? {} : { questionnaires }),
  });
  return {
    directory,
    statePath,
    store,
    questionnaires,
    setNow(value: string) {
      currentNow = value;
    },
    reload() {
      return createConversationStore({
        appState: createStateStore(statePath, () => undefined),
        now,
        logError: () => undefined,
        questionnaires,
      });
    },
  };
}

function readRawState(statePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown>;
}

function seedStateFile(statePath: string, state: Record<string, unknown>): void {
  mkdirSync(path.dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state), 'utf8');
}

const catalog: CatalogState = {
  version: CATALOG_VERSION,
  projects: [],
  sessions: [{ id: 's1', path: '/pi/s1.jsonl', archived: false }],
};

const questionnaires: QuestionnairesState = {
  version: QUESTIONNAIRES_STATE_VERSION,
  sessions: {},
};

describe('createConversationStore appendMessage', () => {
  it('appends trimmed human and agent messages, persists them and isolates Sessions', () => {
    const harness = createHarness({ now: CREATED_AT });

    const human = harness.store.appendMessage('s1', {
      kind: 'humanMessage',
      text: '  Fix the sidebar counts.  ',
    });
    harness.setNow(NEXT_AT);
    const agent = harness.store.appendMessage('s1', {
      kind: 'agentMessage',
      text: 'Counts fixed.',
    });

    expect(human).toMatchObject({
      kind: 'humanMessage',
      text: 'Fix the sidebar counts.',
      createdAt: CREATED_AT,
    });
    expect(agent).toMatchObject({
      kind: 'agentMessage',
      text: 'Counts fixed.',
      createdAt: NEXT_AT,
    });
    expect(typeof human?.id).toBe('string');
    expect(human?.id.length).toBeGreaterThan(0);
    expect(agent?.id).not.toBe(human?.id);

    const raw = readRawState(harness.statePath);
    expect(raw['conversations']).toEqual({
      version: CONVERSATIONS_STATE_VERSION,
      sessions: {
        s1: [
          {
            id: human?.id,
            kind: 'humanMessage',
            text: 'Fix the sidebar counts.',
            createdAt: CREATED_AT,
          },
          {
            id: agent?.id,
            kind: 'agentMessage',
            text: 'Counts fixed.',
            createdAt: NEXT_AT,
            format: 'formatted',
          },
        ],
      },
    });

    const snapshot = harness.store.snapshot('s1');
    expect(snapshot.sessionId).toBe('s1');
    expect(snapshot.entries).toEqual([human, agent]);
    expect(snapshot.working).toBe(false);
    expect(snapshot.meter).toBeNull();
    expect(snapshot.pendingQuestionnaire).toBeNull();
    expect(snapshot.pendingRetro).toBeNull();
    expect(snapshot.legacyTurns).toEqual([]);
    expect(snapshot.legacy).toBe(false);
    expect(harness.store.records('s1')).toEqual([human, agent]);
    expect(harness.store.records('s2')).toEqual([]);
    expect(harness.store.snapshot('s2').entries).toEqual([]);

    const reloaded = harness.reload();
    expect(reloaded.records('s1')).toEqual([human, agent]);
    expect(reloaded.snapshot('s1').entries).toEqual([human, agent]);
  });

  it('marks new agent-authored records as formatted while human records stay plain', () => {
    const harness = createHarness({ now: CREATED_AT });

    const human = harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'Hello' });
    const agent = harness.store.appendMessage('s1', {
      kind: 'agentMessage',
      text: '**Done** with `npm run check`.',
    });

    expect(human).not.toHaveProperty('format');
    expect(agent).toMatchObject({ kind: 'agentMessage', format: 'formatted' });
    expect(readRawState(harness.statePath)['conversations']).toEqual({
      version: CONVERSATIONS_STATE_VERSION,
      sessions: {
        s1: [
          { id: human?.id, kind: 'humanMessage', text: 'Hello', createdAt: CREATED_AT },
          {
            id: agent?.id,
            kind: 'agentMessage',
            text: '**Done** with `npm run check`.',
            createdAt: CREATED_AT,
            format: 'formatted',
          },
        ],
      },
    });
    expect(harness.store.snapshot('s1').entries).toEqual([human, agent]);
    expect(harness.reload().records('s1')).toEqual([human, agent]);
  });

  it('ignores blank messages and does not emit or persist', () => {
    const harness = createHarness();
    const events: ConversationSnapshot[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    expect(harness.store.appendMessage('s1', { kind: 'humanMessage', text: '   \n ' })).toBeNull();
    expect(harness.store.appendMessage('s1', { kind: 'agentMessage', text: '' })).toBeNull();
    expect(events).toEqual([]);
    expect(harness.store.snapshot('s1').entries).toEqual([]);
  });

  it('keeps message order across many appends and ignores extra properties', () => {
    const harness = createHarness({ now: CREATED_AT });
    const first = harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'One' });
    const second = harness.store.appendMessage('s1', { kind: 'agentMessage', text: 'Two' });
    harness.setNow(LATER_AT);
    const third = harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'Three' });

    expect(harness.store.records('s1').map((record) => record.text)).toEqual([
      'One',
      'Two',
      'Three',
    ]);
    expect(harness.store.records('s1').map((record) => record.id)).toEqual([
      first?.id,
      second?.id,
      third?.id,
    ]);
    expect(readRawState(harness.statePath)['conversations']).toEqual({
      version: 1,
      sessions: { s1: [first, second, third] },
    });
  });
});

describe('createConversationStore appendSilentTurn', () => {
  it('appends the settled silent-turn line with the injected clock and persists it', () => {
    const harness = createHarness({ now: LATER_AT });

    const record = harness.store.appendSilentTurn('s1');

    expect(record).toMatchObject({
      kind: 'silentTurn',
      text: CONVERSATION_SILENT_TURN_TEXT,
      createdAt: LATER_AT,
    });
    expect(typeof record.id).toBe('string');
    expect(record.id.length).toBeGreaterThan(0);
    expect(harness.store.snapshot('s1').entries).toEqual([record]);
    expect(readRawState(harness.statePath)['conversations']).toEqual({
      version: 1,
      sessions: { s1: [record] },
    });
    expect(harness.reload().snapshot('s1').entries).toEqual([record]);
  });
});

describe('createConversationStore runtime state', () => {
  it('tracks working and meter in memory only, avoiding emits for no-op patches', () => {
    const harness = createHarness({ now: CREATED_AT });
    const events: ConversationSnapshot[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    harness.store.setRuntime('s1', { working: true });
    expect(harness.store.snapshot('s1').working).toBe(true);
    expect(events).toHaveLength(1);

    harness.store.setRuntime('s1', { working: true });
    expect(events).toHaveLength(1);

    const meter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1240000,
    };
    harness.store.setRuntime('s1', { meter });
    expect(harness.store.snapshot('s1').meter).toEqual(meter);
    expect(events).toHaveLength(2);

    harness.store.setRuntime('s1', { meter: { ...meter } });
    expect(events).toHaveLength(2);

    harness.store.setRuntime('s1', {
      meter: { ...meter, contextTokens: null, contextPercent: null },
    });
    expect(events).toHaveLength(3);
    expect(harness.store.snapshot('s1').meter).toEqual({
      ...meter,
      contextTokens: null,
      contextPercent: null,
    });

    harness.store.setRuntime('s1', { meter: null });
    expect(harness.store.snapshot('s1').meter).toBeNull();
    expect(events).toHaveLength(4);

    harness.store.setRuntime('s1', { meter: null });
    expect(events).toHaveLength(4);

    expect(harness.store.snapshot('s2').working).toBe(false);
    expect(harness.store.snapshot('s2').meter).toBeNull();
    expect(existsSync(harness.statePath)).toBe(false);
  });

  it('tracks legacy turns in memory, dedupes identical sets and clears on empty', () => {
    const harness = createHarness();
    const events: ConversationSnapshot[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });
    const turns = [
      { role: 'user' as const, text: 'Earlier prompt' },
      { role: 'assistant' as const, text: 'Earlier answer' },
    ];

    harness.store.setLegacy('s1', turns);
    expect(harness.store.snapshot('s1').legacyTurns).toEqual(turns);
    expect(harness.store.snapshot('s1').legacy).toBe(true);
    expect(events).toHaveLength(1);

    harness.store.setLegacy(
      's1',
      turns.map((turn) => ({ ...turn })),
    );
    expect(events).toHaveLength(1);

    harness.store.setLegacy('s1', [{ role: 'user', text: 'Different' }]);
    expect(events).toHaveLength(2);
    expect(harness.store.snapshot('s1').legacyTurns).toEqual([{ role: 'user', text: 'Different' }]);

    harness.store.setLegacy('s1', []);
    expect(harness.store.snapshot('s1').legacyTurns).toEqual([]);
    expect(harness.store.snapshot('s1').legacy).toBe(false);
    expect(events).toHaveLength(3);

    harness.store.setLegacy('s1', []);
    expect(events).toHaveLength(3);
    expect(harness.store.snapshot('s2').legacyTurns).toEqual([]);
    expect(harness.store.snapshot('s2').legacy).toBe(false);
    expect(existsSync(harness.statePath)).toBe(false);
  });
});

describe('createConversationStore Questionnaire derivation', () => {
  it('derives pendingQuestionnaire and resolved lines from the injected Questionnaire store', () => {
    const harness = createHarness({ now: NEXT_AT });
    harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'Hello' });
    harness.questionnaires.recordPending('s1', pendingQuestionnaire());

    const pendingSnapshot = harness.store.snapshot('s1');
    expect(pendingSnapshot.pendingQuestionnaire).toEqual(pendingQuestionnaire());
    expect(pendingSnapshot.entries.map((entry) => entry.kind)).toEqual(['humanMessage']);

    harness.setNow(LATER_AT);
    harness.questionnaires.resolve('s1', 'q-1', 'Answered', ['PostgreSQL', 'Staging'], 'Ready');
    const resolvedSnapshot = harness.store.snapshot('s1');
    expect(resolvedSnapshot.pendingQuestionnaire).toBeNull();
    expect(resolvedSnapshot.entries).toHaveLength(2);
    expect(resolvedSnapshot.entries[1]).toEqual({
      id: 'q-1',
      kind: 'resolvedQuestionnaire',
      status: 'Answered',
      questionCount: 2,
      resolvedAt: LATER_AT,
    });
    expect(harness.store.records('s1')).toHaveLength(1);
    expect(
      (readRawState(harness.statePath)['conversations'] as { sessions: Record<string, unknown> })
        .sessions['s1'],
    ).toHaveLength(1);
  });

  it('re-emits Session snapshots when Questionnaires change and merges resolved lines in order', () => {
    const harness = createHarness({ now: NEXT_AT });
    const events: ConversationSnapshot[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    harness.questionnaires.recordPending('s1', pendingQuestionnaire({ id: 'q-a' }));
    expect(events).toHaveLength(1);
    expect(events[0]?.sessionId).toBe('s1');
    expect(events[0]?.pendingQuestionnaire?.id).toBe('q-a');
    expect(events[0]?.entries).toEqual([]);

    harness.setNow(LATER_AT);
    harness.questionnaires.resolve('s1', 'q-a', 'Dismissed');
    expect(events).toHaveLength(2);
    expect(events[1]?.pendingQuestionnaire).toBeNull();
    expect(events[1]?.entries).toEqual([
      {
        id: 'q-a',
        kind: 'resolvedQuestionnaire',
        status: 'Dismissed',
        questionCount: 2,
        resolvedAt: LATER_AT,
      },
    ]);

    harness.setNow('2026-12-30T10:15:00.000Z');
    harness.store.appendMessage('s1', { kind: 'agentMessage', text: 'Latest' });
    expect(events).toHaveLength(3);
    expect(events[2]?.entries.map((entry) => entry.kind)).toEqual([
      'resolvedQuestionnaire',
      'agentMessage',
    ]);

    harness.questionnaires.recordPending('s2', pendingQuestionnaire({ id: 'q-b' }));
    expect(events).toHaveLength(4);
    expect(events[3]?.sessionId).toBe('s2');
    expect(events[3]?.pendingQuestionnaire?.id).toBe('q-b');
    expect(harness.store.snapshot('s1').pendingQuestionnaire).toBeNull();
  });

  it('returns empty Questionnaire state when no Questionnaire store is injected', () => {
    const harness = createHarness({ withQuestionnaires: false });
    expect(harness.store.snapshot('s1').pendingQuestionnaire).toBeNull();
    expect(harness.store.snapshot('s1').entries).toEqual([]);
  });
});

describe('createConversationStore persistence', () => {
  it('loads existing Conversations from app state', () => {
    const seeded = [
      {
        id: 'm1',
        kind: 'humanMessage',
        text: 'Existing message',
        createdAt: CREATED_AT,
      },
      {
        id: 'm2',
        kind: 'silentTurn',
        text: CONVERSATION_SILENT_TURN_TEXT,
        createdAt: NEXT_AT,
      },
    ];
    const harness = createHarness({
      seed(statePath) {
        seedStateFile(statePath, {
          conversations: { version: CONVERSATIONS_STATE_VERSION, sessions: { s1: seeded } },
        });
      },
    });

    expect(harness.store.records('s1')).toEqual(seeded);
    expect(harness.store.snapshot('s1').entries).toEqual(seeded);
  });

  it('does not clobber catalog, Questionnaires and other app-state sections', () => {
    const harness = createHarness({
      seed(statePath) {
        seedStateFile(statePath, { catalog, questionnaires });
      },
    });

    harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'Hello' });
    harness.questionnaires.recordPending('s1', pendingQuestionnaire());

    const raw = readRawState(harness.statePath);
    expect(raw['catalog']).toEqual(catalog);
    expect(raw['conversations']).toEqual({
      version: CONVERSATIONS_STATE_VERSION,
      sessions: {
        s1: [
          {
            id: harness.store.records('s1')[0]?.id,
            kind: 'humanMessage',
            text: 'Hello',
            createdAt: NEXT_AT,
          },
        ],
      },
    });
    expect(raw['questionnaires']).toEqual({
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: {
        s1: [
          {
            id: 'q-1',
            status: 'Pending',
            context: 'Need two answers.',
            questions: [
              { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
              { prompt: 'Which deployment target?' },
            ],
            createdAt: CREATED_AT,
          },
        ],
      },
    });
  });

  it('logs persistence failures without losing in-memory state', () => {
    const harness = createHarness();
    const failingStore = createConversationStore({
      appState: {
        ...createStateStore(harness.statePath, () => undefined),
        saveConversations() {
          throw new Error('disk full');
        },
      },
      now: () => CREATED_AT,
      logError: () => undefined,
    });

    const record = failingStore.appendMessage('s1', { kind: 'agentMessage', text: 'Still here' });
    expect(record).not.toBeNull();
    expect(failingStore.snapshot('s1').entries).toHaveLength(1);
  });
});

describe('createConversationStore onChanged', () => {
  it('notifies listeners with fresh snapshots and honors unsubscribe', () => {
    const harness = createHarness();
    const events: ConversationSnapshot[] = [];
    const unsubscribe = harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    harness.store.appendMessage('s1', { kind: 'humanMessage', text: 'Hello' });
    harness.store.setRuntime('s1', { working: true });
    harness.store.appendSilentTurn('s2');

    expect(events.map((snapshot) => snapshot.sessionId)).toEqual(['s1', 's1', 's2']);
    expect(events[0]).not.toBe(events[1]);
    expect(events[2]?.entries).toHaveLength(1);

    unsubscribe();
    harness.store.appendMessage('s1', { kind: 'agentMessage', text: 'After unsubscribe' });
    expect(events).toHaveLength(3);
  });
});
