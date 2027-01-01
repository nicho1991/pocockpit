import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore } from '../src/main/app-state';
import type { AppStateStore } from '../src/main/app-state';
import { createRetroStore } from '../src/main/retro-store';
import type { RetroStore } from '../src/main/retro-store';
import { QUESTIONNAIRES_STATE_VERSION } from '../src/shared/questionnaire';
import { RETROS_STATE_VERSION } from '../src/shared/retro';
import type { PendingRetro, RetroRecord, RetrosState } from '../src/shared/retro';
import type { RetroSnapshot } from '../src/shared/bridge';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';
const LATER_AT = '2026-12-30T10:10:00.000Z';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function pendingRetro(
  overrides: { readonly id?: string; readonly context?: string; readonly createdAt?: string } = {},
): PendingRetro {
  return {
    id: overrides.id ?? 'r-1',
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    items: [
      {
        title: 'Tighten the seam',
        finding: 'Two modules own the same state.',
        recommendation: 'Move ownership into the store.',
      },
      { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
    ],
    createdAt: overrides.createdAt ?? CREATED_AT,
  };
}

function pendingRecordOf(
  overrides: { readonly id?: string; readonly context?: string } = {},
): RetroRecord {
  const pending = pendingRetro(overrides);
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    items: pending.items,
    createdAt: pending.createdAt,
  };
}

interface Harness {
  readonly statePath: string;
  readonly store: RetroStore;
  setNow(value: string): void;
}

function createHarness(
  options: { readonly seed?: (statePath: string) => void; readonly now?: string } = {},
): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-retro-store-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  options.seed?.(statePath);
  const appState = createStateStore(statePath, () => undefined);
  let currentNow = options.now ?? RESOLVED_AT;
  const store = createRetroStore({
    appState,
    now: () => currentNow,
    logError: () => undefined,
  });
  return {
    statePath,
    store,
    setNow(value) {
      currentNow = value;
    },
  };
}

function seedStateFile(statePath: string, state: Record<string, unknown>): void {
  mkdirSync(path.dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(state), 'utf8');
}

function readRawState(statePath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(statePath, 'utf8')) as Record<string, unknown>;
}

describe('Retro store', () => {
  it('records a Pending Retro, persists it and notifies listeners', () => {
    const harness = createHarness();
    const snapshots: RetroSnapshot[] = [];
    const unsubscribe = harness.store.onChanged((snapshot) => {
      snapshots.push(snapshot);
    });

    const record = harness.store.recordPending('a1', pendingRetro({ context: 'Wrap-up' }));

    expect(record).toEqual(pendingRecordOf({ context: 'Wrap-up' }));
    expect(record.context).toBe('Wrap-up');
    expect(harness.store.snapshot('a1')).toEqual({ sessionId: 'a1', records: [record] });
    expect(harness.store.pendingRecord('a1')).toEqual(record);
    expect(harness.store.snapshot('b1')).toEqual({ sessionId: 'b1', records: [] });
    expect(snapshots).toEqual([{ sessionId: 'a1', records: [record] }]);
    expect(readRawState(harness.statePath)['retros']).toEqual({
      version: RETROS_STATE_VERSION,
      sessions: { a1: [record] },
    });
    unsubscribe();
  });

  it('is idempotent when the same Pending Retro is recorded twice', () => {
    const harness = createHarness();
    const first = harness.store.recordPending('a1', pendingRetro());
    const second = harness.store.recordPending('a1', pendingRetro());
    expect(second).toEqual(first);
    expect(harness.store.snapshot('a1').records).toEqual([first]);
  });

  it('supersedes an older Pending Retro as Stale when a new Pending Retro arrives', () => {
    const harness = createHarness({ now: LATER_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-old' }));

    const next = harness.store.recordPending(
      'a1',
      pendingRetro({ id: 'r-new', createdAt: LATER_AT }),
    );

    const records = harness.store.snapshot('a1').records;
    expect(records.map((record) => [record.id, record.status])).toEqual([
      ['r-new', 'Pending'],
      ['r-old', 'Stale'],
    ]);
    expect(records[1]).toEqual({
      ...pendingRecordOf({ id: 'r-old' }),
      status: 'Stale',
      resolvedAt: LATER_AT,
    });
    expect(harness.store.pendingRecord('a1')?.id).toBe('r-new');
    expect(harness.store.snapshot('a1').records).toContainEqual(next);
  });

  it('resolves a Pending Retro as Dismissed and leaves resolved history immutable', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1', context: 'Context' }));

    const resolved = harness.store.resolve('a1', 'r-1', 'Dismissed');

    expect(resolved).toEqual({
      id: 'r-1',
      status: 'Dismissed',
      context: 'Context',
      items: pendingRetro({ id: 'r-1', context: 'Context' }).items,
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(harness.store.pendingRecord('a1')).toBeNull();
    expect(harness.store.resolve('a1', 'r-1', 'Dismissed')).toBeNull();
    expect(harness.store.resolve('missing', 'r-1', 'Dismissed')).toBeNull();
  });

  it('resolves a Pending Retro as Redone with fixes, Remarks and Retro Additions', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1', context: 'Context' }));
    const additions = [
      { id: 'addition-1', description: 'Check the rail', note: 'Near the top' },
      { id: 'addition-2', description: '   ' },
    ];

    const resolved = harness.store.resolve(
      'a1',
      'r-1',
      'Redone',
      ['  Ship the seam  ', ''],
      '  Please redo  ',
      additions,
    );

    expect(resolved).toEqual({
      id: 'r-1',
      status: 'Redone',
      context: 'Context',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
          acceptedFix: 'Ship the seam',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
      remarks: 'Please redo',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(harness.store.pendingRecord('a1')).toBeNull();
    expect(readRawState(harness.statePath)['retros']).toEqual({
      version: RETROS_STATE_VERSION,
      sessions: { a1: [resolved] },
    });
  });

  it('resolves a Pending Retro as Submitted with its handoff path and document', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1', context: 'Context' }));

    const resolved = harness.store.resolve(
      'a1',
      'r-1',
      'Submitted',
      ['  Ship the seam  ', ''],
      '  About to ship  ',
      undefined,
      { path: '/tmp/handoffs/pocockpit.md', document: '/implement, read /tmp/pocockpit.md\n' },
    );

    expect(resolved).toEqual({
      id: 'r-1',
      status: 'Submitted',
      context: 'Context',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
          acceptedFix: 'Ship the seam',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      remarks: 'About to ship',
      handoffPath: '/tmp/handoffs/pocockpit.md',
      handoffDocument: '/implement, read /tmp/pocockpit.md\n',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(harness.store.pendingRecord('a1')).toBeNull();
    expect(readRawState(harness.statePath)['retros']).toEqual({
      version: RETROS_STATE_VERSION,
      sessions: { a1: [resolved] },
    });
  });

  it('rejects a Submitted resolution without an accepted item or a usable handoff', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1' }));
    const handoff = {
      path: '/tmp/handoffs/pocockpit.md',
      document: '/implement, read /tmp/handoffs/pocockpit.md\n',
    };

    expect(
      harness.store.resolve('a1', 'r-1', 'Submitted', ['  ', ''], '', undefined, handoff),
    ).toBeNull();
    expect(harness.store.resolve('a1', 'r-1', 'Submitted', ['Ship the seam', ''], '')).toBeNull();
    expect(
      harness.store.resolve('a1', 'r-1', 'Submitted', ['Ship the seam', ''], '', undefined, {
        path: '   ',
        document: handoff.document,
      }),
    ).toBeNull();
    expect(
      harness.store.resolve('a1', 'r-1', 'Submitted', ['Ship the seam', ''], '', undefined, {
        path: handoff.path,
        document: '   ',
      }),
    ).toBeNull();
    expect(
      harness.store.resolve(
        'a1',
        'r-1',
        'Submitted',
        ['Ship the seam', ''],
        '',
        [{ id: 'addition-1', description: 'Check the rail' }],
        handoff,
      ),
    ).toBeNull();
    expect(harness.store.snapshot('a1').records).toEqual([pendingRecordOf({ id: 'r-1' })]);
    expect(
      harness.store.resolve('a1', 'r-1', 'Submitted', ['Ship the seam', ''], '', undefined, handoff)
        ?.status,
    ).toBe('Submitted');
  });

  it('rejects submitting a Pending record that unexpectedly carries Retro Additions', () => {
    const pending: RetroRecord = {
      ...pendingRecordOf({ id: 'r-1' }),
      additions: [{ id: 'addition-1', description: 'Check the rail' }],
    };
    const appState = {
      getRetros: () => ({ version: RETROS_STATE_VERSION, sessions: { a1: [pending] } }),
      saveRetros: () => true,
    } as unknown as AppStateStore;
    const store = createRetroStore({
      appState,
      now: () => RESOLVED_AT,
      logError: () => undefined,
    });

    expect(
      store.resolve('a1', 'r-1', 'Submitted', ['Ship the seam', ''], '', undefined, {
        path: '/tmp/handoffs/pocockpit.md',
        document: '/implement, read /tmp/handoffs/pocockpit.md\n',
      }),
    ).toBeNull();
    expect(store.snapshot('a1').records).toEqual([pending]);
  });

  it('links a Redone record to the follow-up Pending Retro recorded next', () => {
    const harness = createHarness({ now: RESOLVED_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1' }));
    harness.store.resolve('a1', 'r-1', 'Redone', ['Ship the seam', ''], 'Please redo', []);

    harness.setNow(LATER_AT);
    harness.store.recordPending('a1', pendingRetro({ id: 'r-follow-up', createdAt: LATER_AT }));

    const records = harness.store.snapshot('a1').records;
    expect(records.map((record) => [record.id, record.status, record.followUpId])).toEqual([
      ['r-follow-up', 'Pending', undefined],
      ['r-1', 'Redone', 'r-follow-up'],
    ]);

    harness.setNow('2026-12-30T10:20:00.000Z');
    harness.store.resolve('a1', 'r-follow-up', 'Dismissed');
    const afterDismiss = harness.store.snapshot('a1').records;
    expect(afterDismiss.find((record) => record.id === 'r-1')?.followUpId).toBe('r-follow-up');
  });

  it('marks a Pending Retro Stale and reports only changed records', () => {
    const harness = createHarness({ now: LATER_AT });
    harness.store.recordPending('a1', pendingRetro({ id: 'r-1' }));

    const changed = harness.store.markStale('a1');

    expect(changed).toEqual([
      { ...pendingRecordOf({ id: 'r-1' }), status: 'Stale', resolvedAt: LATER_AT },
    ]);
    expect(harness.store.markStale('a1')).toEqual([]);
    expect(harness.store.markStale('a1', 'r-1')).toEqual([]);

    harness.store.recordPending('a1', pendingRetro({ id: 'r-2' }));
    expect(harness.store.markStale('a1', 'other')).toEqual([]);
    expect(harness.store.pendingRecord('a1')?.id).toBe('r-2');
  });
});

describe('Retro store reload normalization', () => {
  it('normalizes a stored Pending Retro to Stale on load without breaking stored Questionnaires', () => {
    const pending = pendingRecordOf({ id: 'r-pending' });
    const storedRetros: RetrosState = {
      version: RETROS_STATE_VERSION,
      sessions: { a1: [pending] },
    };
    const storedQuestionnaires = {
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: {
        a1: [
          {
            id: 'q-1',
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
        seedStateFile(statePath, { questionnaires: storedQuestionnaires, retros: storedRetros });
      },
    });

    expect(harness.store.snapshot('a1').records).toEqual([
      { ...pending, status: 'Stale', resolvedAt: CREATED_AT },
    ]);
    expect(harness.store.pendingRecord('a1')).toBeNull();
    expect(readRawState(harness.statePath)['questionnaires']).toEqual(storedQuestionnaires);
  });

  it('keeps a stored Redone Retro with its additions and follow-up pointer across reload', () => {
    const redone: RetroRecord = {
      id: 'r-redone',
      status: 'Redone',
      items: [
        { title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' },
        { title: 'Drop dead copy', finding: 'Evidence.' },
      ],
      additions: [{ id: 'addition-1', description: 'Check the rail' }],
      remarks: 'Please redo',
      followUpId: 'r-follow-up',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const pending = pendingRecordOf({ id: 'r-follow-up' });
    const storedRetros: RetrosState = {
      version: RETROS_STATE_VERSION,
      sessions: { a1: [pending, redone] },
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, { retros: storedRetros });
      },
    });

    expect(harness.store.snapshot('a1').records).toEqual([
      redone,
      { ...pending, status: 'Stale', resolvedAt: CREATED_AT },
    ]);
  });

  it('keeps a stored Submitted Retro handoff path and document across reload', () => {
    const submitted: RetroRecord = {
      id: 'r-submitted',
      status: 'Submitted',
      items: [
        { title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' },
        { title: 'Drop dead copy', finding: 'Evidence.' },
      ],
      handoffPath: '/home/tester/.pi/agent/handoffs/pocockpit.md',
      handoffDocument: '/implement, read /home/tester/.pi/agent/handoffs/pocockpit.md\n',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, {
          retros: { version: RETROS_STATE_VERSION, sessions: { a1: [submitted] } },
        });
      },
    });

    expect(harness.store.snapshot('a1').records).toEqual([submitted]);
    expect(harness.store.snapshot('a1').records[0]?.handoffPath).toBe(submitted.handoffPath);
    expect(harness.store.snapshot('a1').records[0]?.handoffDocument).toBe(
      submitted.handoffDocument,
    );
  });

  it('ignores a Submitted Retro handoff when only half of it was persisted', () => {
    const submitted = {
      id: 'r-submitted',
      status: 'Submitted',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' }],
      handoffPath: '/home/tester/.pi/agent/handoffs/pocockpit.md',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, {
          retros: { version: RETROS_STATE_VERSION, sessions: { a1: [submitted] } },
        });
      },
    });

    const records = harness.store.snapshot('a1').records;
    expect(records).toHaveLength(1);
    expect(records[0]?.handoffPath).toBeUndefined();
    expect(records[0]?.handoffDocument).toBeUndefined();
  });

  it('ignores malformed retro state while keeping stored Questionnaires intact', () => {
    const storedQuestionnaires = {
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: { a1: [] },
    };
    const harness = createHarness({
      seed: (statePath) => {
        seedStateFile(statePath, {
          questionnaires: storedQuestionnaires,
          retros: { version: RETROS_STATE_VERSION, sessions: { a1: [{ id: 'broken' }] } },
        });
      },
    });

    expect(harness.store.snapshot('a1')).toEqual({ sessionId: 'a1', records: [] });
    expect(readRawState(harness.statePath)['questionnaires']).toEqual(storedQuestionnaires);
  });
});
