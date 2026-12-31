import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, CATALOG_VERSION, createStateStore } from '../src/main/app-state';
import type { CatalogState } from '../src/main/app-state';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import type { QuestionnaireStore } from '../src/main/questionnaire-store';
import type { AttachmentsState } from '../src/shared/attachment-store';
import { QUESTIONNAIRES_STATE_VERSION } from '../src/shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireRecord,
  QuestionnairesState,
} from '../src/shared/questionnaire';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';
const LATER_AT = '2026-12-30T10:10:00.000Z';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function pendingQuestionnaire(
  overrides: {
    readonly id?: string;
    readonly context?: string;
    readonly createdAt?: string;
  } = {},
): PendingQuestionnaire {
  return {
    id: overrides.id ?? 'q-1',
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    questions: [
      { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
      { prompt: 'Which deployment target?' },
    ],
    createdAt: overrides.createdAt ?? CREATED_AT,
  };
}

function expectedPendingRecord(
  overrides: { readonly id?: string; readonly createdAt?: string } = {},
): QuestionnaireRecord {
  const pending = pendingQuestionnaire(overrides);
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    questions: pending.questions,
    createdAt: pending.createdAt,
  };
}

interface Harness {
  readonly directory: string;
  readonly statePath: string;
  readonly store: QuestionnaireStore;
  readonly setNow: (value: string) => void;
}

function createHarness(
  options: {
    readonly seed?: (statePath: string) => void;
    readonly now?: string;
  } = {},
): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-questionnaire-store-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  options.seed?.(statePath);
  const appState = createStateStore(statePath, () => undefined);
  let currentNow = options.now ?? RESOLVED_AT;
  const store = createQuestionnaireStore({
    appState,
    now: () => currentNow,
    logError: () => undefined,
  });
  return {
    directory,
    statePath,
    store,
    setNow(value: string) {
      currentNow = value;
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
  projects: [
    {
      id: 'p_acme',
      name: 'Acme',
      notes: '',
      archived: false,
      directory: null,
      branch: null,
      initialRepoPaths: [],
    },
  ],
  sessions: [
    {
      id: 's1',
      path: '/pi/s1.jsonl',
      archived: false,
      projectId: 'p_acme',
    },
  ],
};

const attachments: AttachmentsState = {
  sessions: {
    s1: {
      artifacts: [{ kind: 'link', title: 'Preview', ref: 'http://localhost:5173/preview' }],
    },
  },
};

describe('createQuestionnaireStore recordPending', () => {
  it('persists a Pending record immediately and reloads it from history', () => {
    const harness = createHarness();

    const record = harness.store.recordPending('s1', pendingQuestionnaire());

    expect(record).toEqual(expectedPendingRecord());
    expect(harness.store.snapshot('s1').records).toEqual([record]);
    expect(harness.store.pendingRecord('s1')).toEqual(record);
    expect(harness.store.snapshot('s1')).toEqual({ sessionId: 's1', records: [record] });
    expect(harness.store.snapshot('s2').records).toEqual([]);
    expect(harness.store.pendingRecord('s2')).toBeNull();

    const raw = readRawState(harness.statePath);
    expect(raw['questionnaires']).toEqual({
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: { s1: [record] },
    });

    const reloaded = createQuestionnaireStore({
      appState: createStateStore(harness.statePath, () => undefined),
      logError: () => undefined,
    });
    expect(reloaded.snapshot('s1').records).toEqual([
      { ...record, status: 'Stale', resolvedAt: CREATED_AT },
    ]);
    expect(reloaded.pendingRecord('s1')).toBeNull();
  });

  it('keeps the existing record when the same id is recorded again', () => {
    const harness = createHarness();
    const events: unknown[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    const first = harness.store.recordPending('s1', pendingQuestionnaire({ context: 'Original' }));
    events.length = 0;
    const duplicate = harness.store.recordPending(
      's1',
      pendingQuestionnaire({ context: 'Replacement', createdAt: LATER_AT }),
    );

    expect(duplicate).toBe(first);
    expect(harness.store.snapshot('s1').records).toEqual([first]);
    expect(events).toEqual([]);
    expect(readRawState(harness.statePath)['questionnaires']).toEqual({
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: { s1: [first] },
    });
  });
});

describe('createQuestionnaireStore resolve', () => {
  it('resolves Answered with trimmed answers and remarks, keeping blank answers', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('s1', pendingQuestionnaire({ context: 'Why we are asking' }));

    const resolved = harness.store.resolve(
      's1',
      'q-1',
      'Answered',
      ['  PostgreSQL  ', '   '],
      '  Ready when you are  ',
    );

    expect(resolved).toEqual({
      id: 'q-1',
      status: 'Answered',
      context: 'Why we are asking',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: 'PostgreSQL',
        },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      remarks: 'Ready when you are',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(harness.store.snapshot('s1').records).toEqual([resolved]);
    expect(harness.store.pendingRecord('s1')).toBeNull();
    expect(harness.store.resolve('s1', 'q-1', 'Dismissed')).toBeNull();
  });

  it('omits blank remarks and stores missing or blank answers as empty strings', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    const blankAnswers = harness.store.resolve('s1', 'q-1', 'Answered', ['   '], '   ');
    expect(blankAnswers).toEqual({
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL', answer: '' },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(blankAnswers !== null && 'remarks' in blankAnswers).toBe(false);

    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));
    const omittedAnswers = harness.store.resolve('s1', 'q-2', 'Answered');
    expect(omittedAnswers).toEqual({
      id: 'q-2',
      status: 'Answered',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL', answer: '' },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('resolves Dismissed without answers or remarks', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('s1', pendingQuestionnaire({ context: 'Why we are asking' }));

    const resolved = harness.store.resolve(
      's1',
      'q-1',
      'Dismissed',
      ['ignored'],
      'ignored remarks',
    );

    expect(resolved).toEqual({
      id: 'q-1',
      status: 'Dismissed',
      context: 'Why we are asking',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('rejects unknown or non-pending ids without changing or emitting', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    const events: unknown[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    const answered = harness.store.resolve('s1', 'q-1', 'Answered', ['PostgreSQL', '']);
    events.length = 0;

    expect(harness.store.resolve('s1', 'q-1', 'Dismissed')).toBeNull();
    expect(harness.store.resolve('s1', 'missing', 'Answered', ['A', 'B'])).toBeNull();
    expect(harness.store.resolve('s2', 'q-1', 'Dismissed')).toBeNull();
    expect(events).toEqual([]);
    expect(harness.store.snapshot('s1').records).toEqual([answered]);
    expect(readRawState(harness.statePath)['questionnaires']).toEqual({
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: { s1: [answered] },
    });
  });
});

describe('createQuestionnaireStore markStale', () => {
  it('marks a matching Pending record Stale by id', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));

    const changed = harness.store.markStale('s1', 'q-2');

    expect(changed).toEqual([
      { ...expectedPendingRecord({ id: 'q-2' }), status: 'Stale', resolvedAt: RESOLVED_AT },
    ]);
    expect(harness.store.pendingRecord('s1')?.id).toBe('q-1');
  });

  it('marks all Pending records for a session Stale and skips resolved records', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));
    harness.store.resolve('s1', 'q-2', 'Answered', ['A', 'B']);
    harness.store.recordPending('s2', pendingQuestionnaire({ id: 'q-3' }));

    const changed = harness.store.markStale('s1');

    expect(changed).toEqual([
      { ...expectedPendingRecord({ id: 'q-1' }), status: 'Stale', resolvedAt: RESOLVED_AT },
    ]);
    expect(harness.store.snapshot('s1').records.map((record) => record.status)).toEqual([
      'Stale',
      'Answered',
    ]);
    expect(harness.store.pendingRecord('s2')?.id).toBe('q-3');

    harness.setNow(LATER_AT);
    expect(harness.store.markStale('s2')).toEqual([
      { ...expectedPendingRecord({ id: 'q-3' }), status: 'Stale', resolvedAt: LATER_AT },
    ]);
  });

  it('is a no-op without emitting when nothing matches', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    const events: unknown[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    harness.store.markStale('s1', 'q-1');
    events.length = 0;

    expect(harness.store.markStale('s1')).toEqual([]);
    expect(harness.store.markStale('s1', 'q-1')).toEqual([]);
    expect(harness.store.markStale('s1', 'missing')).toEqual([]);
    expect(harness.store.markStale('s2')).toEqual([]);
    expect(harness.store.markStale('s2', 'q-1')).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe('createQuestionnaireStore load and ordering', () => {
  it('normalizes a raw persisted Pending record to Stale on load', () => {
    const pending: QuestionnaireRecord = {
      id: 'q-raw',
      status: 'Pending',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, {
          questionnaires: {
            version: QUESTIONNAIRES_STATE_VERSION,
            sessions: { s1: [pending] },
          },
        });
      },
    });

    expect(harness.store.snapshot('s1').records).toEqual([
      { ...pending, status: 'Stale', resolvedAt: CREATED_AT },
    ]);
    expect(harness.store.pendingRecord('s1')).toBeNull();
    expect(harness.store.resolve('s1', 'q-raw', 'Dismissed')).toBeNull();
  });

  it('orders snapshot history with Pending first and newest resolved first', () => {
    const harness = createHarness({ now: '2026-12-30T09:05:00.000Z' });
    harness.store.recordPending(
      's1',
      pendingQuestionnaire({ id: 'q-old', createdAt: '2026-12-30T09:00:00.000Z' }),
    );
    harness.store.resolve('s1', 'q-old', 'Answered', ['A', 'B']);

    harness.setNow('2026-12-30T09:35:00.000Z');
    harness.store.recordPending(
      's1',
      pendingQuestionnaire({ id: 'q-new', createdAt: '2026-12-30T09:30:00.000Z' }),
    );
    harness.store.resolve('s1', 'q-new', 'Answered', ['C', 'D']);

    harness.setNow('2026-12-30T09:12:00.000Z');
    harness.store.recordPending(
      's1',
      pendingQuestionnaire({ id: 'q-dismissed', createdAt: '2026-12-30T09:10:00.000Z' }),
    );
    harness.store.resolve('s1', 'q-dismissed', 'Dismissed');

    harness.store.recordPending(
      's1',
      pendingQuestionnaire({ id: 'q-pending', createdAt: '2026-12-30T08:00:00.000Z' }),
    );

    expect(harness.store.snapshot('s1').records.map((record) => record.id)).toEqual([
      'q-pending',
      'q-new',
      'q-dismissed',
      'q-old',
    ]);
  });
});

describe('createQuestionnaireStore without appState', () => {
  it('operates in memory and skips persistence', () => {
    const events: unknown[] = [];
    const store = createQuestionnaireStore({
      now: () => RESOLVED_AT,
      logError: () => {
        throw new Error('in-memory Questionnaires must not log persistence errors');
      },
    });
    store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    const pending = store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    expect(pending).toEqual(expectedPendingRecord({ id: 'q-1' }));
    expect(store.snapshot('s1')).toEqual({ sessionId: 's1', records: [pending] });

    const resolved = store.resolve('s1', 'q-1', 'Answered', ['PostgreSQL', '']);
    expect(resolved?.status).toBe('Answered');
    expect(store.snapshot('s1').records).toEqual([resolved]);

    store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));
    expect(store.markStale('s1', 'q-2')).toHaveLength(1);
    expect(store.pendingRecord('s1')).toBeNull();
    expect(events.length).toBeGreaterThanOrEqual(4);
  });
});

describe('createQuestionnaireStore onChanged and persistence isolation', () => {
  it('emits the exact ordered snapshot for each actual session change and unsubscribes', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    const events: unknown[] = [];
    const unsubscribe = harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    expect(events).toEqual([harness.store.snapshot('s1')]);
    expect(events[0]).toEqual({
      sessionId: 's1',
      records: [expectedPendingRecord({ id: 'q-1' })],
    });

    harness.store.resolve('s1', 'q-1', 'Answered', ['PostgreSQL', '']);
    expect(events).toHaveLength(2);
    expect(events[1]).toEqual(harness.store.snapshot('s1'));
    expect((events[1] as { sessionId: string }).sessionId).toBe('s1');

    expect(harness.store.snapshot('s1').records).toHaveLength(1);
    harness.store.pendingRecord('s1');
    expect(events).toHaveLength(2);

    unsubscribe();
    harness.store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));
    expect(events).toHaveLength(2);
  });

  it('emits a session-scoped snapshot for other sessions', () => {
    const harness = createHarness();
    const events: { readonly sessionId: string }[] = [];
    harness.store.onChanged((snapshot) => {
      events.push(snapshot);
    });

    harness.store.recordPending('s2', pendingQuestionnaire({ id: 'q-other' }));

    expect(events).toEqual([
      {
        sessionId: 's2',
        records: [expectedPendingRecord({ id: 'q-other' })],
      },
    ]);
  });

  it('persists Questionnaires without clobbering catalog, window or attachments', () => {
    const harness = createHarness();
    const appState = createStateStore(harness.statePath, () => undefined);
    expect(appState.saveCatalog(catalog)).toBe(true);
    expect(appState.saveAttachments(attachments)).toBe(true);
    expect(appState.saveWindowGeometry({ width: 1024, height: 768 })).toBe(true);

    const store = createQuestionnaireStore({
      appState: createStateStore(harness.statePath, () => undefined),
      now: () => RESOLVED_AT,
      logError: () => undefined,
    });
    store.recordPending('s1', pendingQuestionnaire({ id: 'q-1' }));
    store.resolve('s1', 'q-1', 'Answered', ['PostgreSQL', '']);
    store.recordPending('s1', pendingQuestionnaire({ id: 'q-2' }));

    const persisted = readRawState(harness.statePath);
    expect(persisted).toEqual({
      window: { width: 1024, height: 768 },
      catalog,
      attachments,
      questionnaires: {
        version: QUESTIONNAIRES_STATE_VERSION,
        sessions: {
          s1: [
            {
              id: 'q-1',
              status: 'Answered',
              questions: [
                {
                  prompt: 'Which database should we use?',
                  recommendation: 'PostgreSQL',
                  answer: 'PostgreSQL',
                },
                { prompt: 'Which deployment target?', answer: '' },
              ],
              createdAt: CREATED_AT,
              resolvedAt: RESOLVED_AT,
            },
            expectedPendingRecord({ id: 'q-2' }),
          ],
        },
      },
    });
  });

  it('loads existing Questionnaires history from app state', () => {
    const existing: QuestionnairesState = {
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: {
        s1: [
          {
            id: 'q-existing',
            status: 'Answered',
            questions: [
              { prompt: 'First?', answer: 'A' },
              { prompt: 'Second?', answer: '' },
            ],
            createdAt: CREATED_AT,
            resolvedAt: RESOLVED_AT,
          },
        ],
      },
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, { questionnaires: existing });
      },
    });

    expect(harness.store.snapshot('s1').records).toEqual(existing.sessions['s1']);
    expect(harness.store.snapshot('s1')).toEqual({
      sessionId: 's1',
      records: existing.sessions['s1'],
    });
  });
});
