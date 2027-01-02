import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createNodeSkillInvocationFs,
  createSkillInvocationIndex,
} from '../src/main/skill-invocation-index';
import type {
  InvocationCatalogSession,
  SkillInvocationIndexFs,
} from '../src/main/skill-invocation-index';
import { SKILL_INVOCATIONS_STATE_VERSION } from '../src/shared/skill-invocations';
import type {
  SessionInvocationCacheRecord,
  SkillInvocationsState,
} from '../src/shared/skill-invocations';
import { normalizeSkillPath } from '../src/shared/skill-invocations';
import type { SkillInvocationCounts } from '../src/shared/skills';
import {
  appendPiTranscriptText,
  piTranscriptEntriesText,
  writePiTranscriptEntries,
} from './helpers/pi-transcript';

const NOW_MS = Date.UTC(2027, 0, 2, 8, 30, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const PAST_ISO = '2027-01-01T15:48:38.967Z';
const DEBOUNCE_MS = 350;

const cleanups: (() => void)[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-skill-index-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function skillBlock(name: string): string {
  return `<skill name="${name}" location="/skills/${name}/SKILL.md">\nBody\n</skill>`;
}

function userSkillEntry(timestamp: string, name: string): Record<string, unknown> {
  return {
    type: 'message',
    timestamp,
    message: {
      role: 'user',
      content: [{ type: 'text', text: `${skillBlock(name)}\n\nrun it` }],
    },
  };
}

function readSkillEntry(timestamp: string, name: string): Record<string, unknown> {
  return {
    type: 'message',
    timestamp,
    message: {
      role: 'assistant',
      content: [
        {
          type: 'toolCall',
          id: 'call-1',
          name: 'read',
          arguments: { path: `/skills/${name}/SKILL.md` },
        },
      ],
    },
  };
}

function lines(entries: readonly unknown[]): string {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

class FakeFs implements SkillInvocationIndexFs {
  readonly files = new Map<string, string>();
  readonly fallbacks = new Map<string, string>();
  readonly reads: { readonly path: string; readonly start: number; readonly end: number }[] = [];

  fileSize(filePath: string): number | null {
    const text = this.files.get(filePath);
    return text === undefined ? null : Buffer.byteLength(text, 'utf8');
  }

  readRange(filePath: string, start: number, end: number): string | null {
    const text = this.files.get(filePath);
    if (text === undefined) {
      return null;
    }
    this.reads.push({ path: filePath, start, end });
    return Buffer.from(text, 'utf8').subarray(start, end).toString('utf8');
  }

  findSessionFile(sessionId: string): string | null {
    return this.fallbacks.get(sessionId) ?? null;
  }
}

function createHarness(
  options: {
    readonly sessions?: readonly InvocationCatalogSession[];
    readonly stored?: SkillInvocationsState | null;
    readonly fs?: FakeFs;
    readonly saveResult?: boolean;
    readonly throwOnSave?: boolean;
  } = {},
) {
  const fs = options.fs ?? new FakeFs();
  let sessions: readonly InvocationCatalogSession[] = options.sessions ?? [];
  let stored: SkillInvocationsState | null = options.stored ?? null;
  let saveResult = options.saveResult ?? true;
  const saves: SkillInvocationsState[] = [];
  let nowMs = NOW_MS;
  const countsChanges: Readonly<Record<string, SkillInvocationCounts>>[] = [];
  const knownSkillPaths = new Map<string, string>([
    [normalizeSkillPath('/skills/grill-me/SKILL.md'), 'grill-me'],
    [normalizeSkillPath('/skills/grilling/SKILL.md'), 'grilling'],
  ]);
  const index = createSkillInvocationIndex({
    appState: {
      getSkillInvocations: () => stored,
      saveSkillInvocations: (next) => {
        if (options.throwOnSave === true) {
          throw new Error('disk full');
        }
        saves.push(next);
        if (saveResult) {
          stored = next;
        }
        return saveResult;
      },
    },
    getCatalogSessions: () => sessions,
    getKnownSkillPaths: () => knownSkillPaths,
    fs,
    now: () => nowMs,
    debounceMs: DEBOUNCE_MS,
    onCountsChanged: (counts) => countsChanges.push(counts),
  });
  return {
    fs,
    index,
    saves,
    countsChanges,
    stored: () => stored,
    setSessions: (next: readonly InvocationCatalogSession[]) => {
      sessions = next;
    },
    setNow: (value: number) => {
      nowMs = value;
    },
    setSaveResult: (value: boolean) => {
      saveResult = value;
    },
  };
}

function withFsSet(
  harness: ReturnType<typeof createHarness>,
  filePath: string,
  text: string,
): void {
  harness.fs.files.set(filePath, text);
}

function cacheRecord(events: SessionInvocationCacheRecord['events']): SessionInvocationCacheRecord {
  return { path: '/pi/s1.jsonl', processedBytes: 100, nextTurn: 2, events };
}

describe('createSkillInvocationIndex', () => {
  it('scans catalog session paths on first ensureCounts and persists the cache', async () => {
    const harness = createHarness({
      sessions: [
        { id: 's1', path: '/pi/s1.jsonl' },
        { id: 's2', path: '/pi/s2.jsonl' },
      ],
    });
    withFsSet(
      harness,
      '/pi/s1.jsonl',
      piTranscriptEntriesText('s1', '/work', [
        userSkillEntry(PAST_ISO, 'grill-me'),
        readSkillEntry(PAST_ISO, 'grilling'),
      ]),
    );
    withFsSet(
      harness,
      '/pi/s2.jsonl',
      piTranscriptEntriesText('s2', '/work', [readSkillEntry(PAST_ISO, 'grilling')]),
    );

    const counts = await harness.index.ensureCounts();

    expect(counts).toEqual({
      'grill-me': {
        last30: { explicit: 1, agentLoaded: 0 },
        allTime: { explicit: 1, agentLoaded: 0 },
      },
      grilling: {
        last30: { explicit: 0, agentLoaded: 2 },
        allTime: { explicit: 0, agentLoaded: 2 },
      },
    });
    expect(harness.fs.reads.map((read) => read.path)).toEqual(['/pi/s1.jsonl', '/pi/s2.jsonl']);
    expect(harness.saves).toHaveLength(1);
    expect(harness.stored()?.version).toBe(SKILL_INVOCATIONS_STATE_VERSION);

    const readCount = harness.fs.reads.length;
    await harness.index.ensureCounts();
    expect(harness.fs.reads).toHaveLength(readCount);
  });

  it('dedupes duplicate catalog session ids and counts a session once', async () => {
    const harness = createHarness({
      sessions: [
        { id: 's1', path: '/tmp/agent/sessions/s1.jsonl' },
        { id: 's1', path: '/pi/s1.jsonl' },
      ],
    });
    const eventText = piTranscriptEntriesText('s1', '/work', [
      userSkillEntry(PAST_ISO, 'grill-me'),
    ]);
    withFsSet(harness, '/tmp/agent/sessions/s1.jsonl', eventText);
    withFsSet(harness, '/pi/s1.jsonl', eventText);

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(harness.fs.reads.map((read) => read.path)).toEqual(['/tmp/agent/sessions/s1.jsonl']);
  });

  it('skips missing transcript files without failing or dropping other sessions', async () => {
    const harness = createHarness({
      sessions: [
        { id: 'gone', path: '/tmp/pocockpit-agent-gone/sessions/gone.jsonl' },
        { id: 's1', path: '/pi/s1.jsonl' },
      ],
    });
    withFsSet(
      harness,
      '/pi/s1.jsonl',
      piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]),
    );

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(harness.stored()?.sessions['gone']).toBeUndefined();
  });

  it('recovers a missing catalog transcript by session id fallback without double counting', async () => {
    const harness = createHarness({
      sessions: [{ id: 's1', path: '/tmp/pocockpit-agent-gone/sessions/s1.jsonl' }],
    });
    const fallbackPath = '/pi-home/sessions/--work--/2027-01-01_s1.jsonl';
    withFsSet(
      harness,
      fallbackPath,
      piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]),
    );
    harness.fs.fallbacks.set('s1', fallbackPath);

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(harness.fs.reads).toEqual([
      {
        path: fallbackPath,
        start: 0,
        end: Buffer.byteLength(harness.fs.files.get(fallbackPath) ?? '', 'utf8'),
      },
    ]);
    expect(harness.stored()?.sessions['s1']?.path).toBe(fallbackPath);
  });

  it('reads only appended bytes on incremental refresh', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const header = piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    withFsSet(harness, '/pi/s1.jsonl', header);
    await harness.index.ensureCounts();
    const firstEnd = Buffer.byteLength(header, 'utf8');

    const appended = lines([readSkillEntry(PAST_ISO, 'grilling')]);
    withFsSet(harness, '/pi/s1.jsonl', `${header}${appended}`);
    const counts = await harness.index.refresh();

    expect(harness.fs.reads.at(-1)).toEqual({
      path: '/pi/s1.jsonl',
      start: firstEnd,
      end: firstEnd + Buffer.byteLength(appended, 'utf8'),
    });
    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(counts['grilling']?.allTime.agentLoaded).toBe(1);
  });

  it('leaves a partial trailing line unconsumed until it completes', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const header = piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    const pendingLine = JSON.stringify(readSkillEntry(PAST_ISO, 'grilling'));
    withFsSet(harness, '/pi/s1.jsonl', `${header}${pendingLine.slice(0, 20)}`);
    await harness.index.ensureCounts();

    const partialCounts = await harness.index.refresh();
    expect(partialCounts['grilling']).toBeUndefined();
    expect(harness.stored()?.sessions['s1']?.processedBytes).toBe(
      Buffer.byteLength(header, 'utf8'),
    );

    withFsSet(harness, '/pi/s1.jsonl', `${header}${pendingLine}\n`);
    const counts = await harness.index.refresh();

    expect(counts['grilling']?.allTime.agentLoaded).toBe(1);
  });

  it('tolerates malformed lines while still counting complete events', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const text = [
      '{not json',
      JSON.stringify(userSkillEntry(PAST_ISO, 'grill-me')),
      '[]',
      JSON.stringify({ type: 'model_change', timestamp: PAST_ISO }),
      '',
    ].join('\n');
    withFsSet(harness, '/pi/s1.jsonl', `${text}\n`);

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']?.allTime.explicit).toBe(1);
  });

  it('resets the session cache when the transcript shrinks or rotates', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const original = piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    withFsSet(harness, '/pi/s1.jsonl', original);
    await harness.index.ensureCounts();

    const rotated = lines([userSkillEntry(PAST_ISO, 'grilling')]);
    withFsSet(harness, '/pi/s1.jsonl', rotated);
    const counts = await harness.index.refresh();

    expect(counts['grill-me']).toBeUndefined();
    expect(counts['grilling']?.allTime.explicit).toBe(1);
    expect(harness.fs.reads.at(-1)?.start).toBe(0);
  });

  it('reloads the persisted cache on construction and resumes from stored offsets', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const header = piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    withFsSet(harness, '/pi/s1.jsonl', header);
    await harness.index.ensureCounts();
    const persisted = harness.stored();
    if (persisted === null) {
      throw new Error('expected a persisted cache');
    }

    const secondFs = new FakeFs();
    const appended = lines([readSkillEntry(PAST_ISO, 'grilling')]);
    secondFs.files.set('/pi/s1.jsonl', `${header}${appended}`);
    const second = createHarness({
      sessions: [{ id: 's1', path: '/pi/s1.jsonl' }],
      stored: persisted,
      fs: secondFs,
    });

    expect(second.index.getCounts()['grill-me']?.allTime.explicit).toBe(1);
    const counts = await second.index.refresh();

    expect(secondFs.reads.map((read) => read.start)).toEqual([Buffer.byteLength(header, 'utf8')]);
    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(counts['grilling']?.allTime.agentLoaded).toBe(1);
  });

  it('computes the exact rolling 30-day boundary alongside all-time counts', async () => {
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    const cutoff = NOW_MS - 30 * DAY_MS;
    withFsSet(
      harness,
      '/pi/s1.jsonl',
      piTranscriptEntriesText('s1', '/work', [
        userSkillEntry(new Date(cutoff - 1).toISOString(), 'grill-me'),
        userSkillEntry(new Date(cutoff).toISOString(), 'grill-me'),
      ]),
    );

    const atBoundary = await harness.index.ensureCounts();
    expect(atBoundary['grill-me']).toEqual({
      last30: { explicit: 1, agentLoaded: 0 },
      allTime: { explicit: 2, agentLoaded: 0 },
    });

    harness.setNow(NOW_MS + 1);
    expect(harness.index.getCounts()['grill-me']).toEqual({
      last30: { explicit: 0, agentLoaded: 0 },
      allTime: { explicit: 2, agentLoaded: 0 },
    });
  });

  it('debounces live transcript activity into one targeted incremental refresh', async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      sessions: [
        { id: 's1', path: '/pi/s1.jsonl' },
        { id: 's2', path: '/pi/s2.jsonl' },
      ],
    });
    const first = piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    const second = piTranscriptEntriesText('s2', '/work', [userSkillEntry(PAST_ISO, 'grilling')]);
    withFsSet(harness, '/pi/s1.jsonl', first);
    withFsSet(harness, '/pi/s2.jsonl', second);
    await harness.index.ensureCounts();
    const readsAfterBackfill = harness.fs.reads.length;
    const changesAfterBackfill = harness.countsChanges.length;

    const appended = lines([readSkillEntry(PAST_ISO, 'grilling')]);
    withFsSet(harness, '/pi/s1.jsonl', `${first}${appended}`);
    harness.index.notifyTranscriptAppended('s1', '/pi/s1.jsonl');
    harness.index.notifyTranscriptAppended('s1', '/pi/s1.jsonl');
    harness.index.notifyTranscriptAppended('s1', '/pi/s1.jsonl');

    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 1);
    expect(harness.fs.reads).toHaveLength(readsAfterBackfill);
    expect(harness.countsChanges).toHaveLength(changesAfterBackfill);

    await vi.advanceTimersByTimeAsync(1);
    expect(harness.fs.reads).toHaveLength(readsAfterBackfill + 1);
    expect(harness.fs.reads.at(-1)?.path).toBe('/pi/s1.jsonl');
    expect(harness.countsChanges).toHaveLength(changesAfterBackfill + 1);
    expect(harness.countsChanges.at(-1)?.['grilling']?.allTime.agentLoaded).toBe(1);
  });

  it('does not push a counts change when live activity finds no new events', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ sessions: [{ id: 's1', path: '/pi/s1.jsonl' }] });
    withFsSet(
      harness,
      '/pi/s1.jsonl',
      piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]),
    );
    await harness.index.ensureCounts();
    const changesAfterBackfill = harness.countsChanges.length;

    harness.index.notifyTranscriptAppended('s1', '/pi/s1.jsonl');
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(harness.countsChanges).toHaveLength(changesAfterBackfill);
  });

  it('picks up new catalog sessions on a debounced catalog change', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ sessions: [] });
    await harness.index.ensureCounts();
    const changesAfterBackfill = harness.countsChanges.length;

    harness.setSessions([{ id: 's2', path: '/pi/s2.jsonl' }]);
    withFsSet(
      harness,
      '/pi/s2.jsonl',
      piTranscriptEntriesText('s2', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]),
    );
    harness.index.notifyCatalogChanged();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    expect(harness.countsChanges).toHaveLength(changesAfterBackfill + 1);
    expect(harness.index.getCounts()['grill-me']?.allTime.explicit).toBe(1);
  });

  it('tolerates failing cache saves and keeps serving counts', async () => {
    const harness = createHarness({
      sessions: [{ id: 's1', path: '/pi/s1.jsonl' }],
      saveResult: false,
      throwOnSave: true,
    });
    withFsSet(
      harness,
      '/pi/s1.jsonl',
      piTranscriptEntriesText('s1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]),
    );

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']?.allTime.explicit).toBe(1);
    expect(harness.index.getCounts()['grill-me']?.allTime.explicit).toBe(1);
  });

  it('skips a cached record that is no longer part of the catalog', async () => {
    const harness = createHarness({
      sessions: [{ id: 's1', path: '/pi/s1.jsonl' }],
      stored: {
        version: SKILL_INVOCATIONS_STATE_VERSION,
        sessions: {
          removed: cacheRecord([
            { skill: 'grill-me', kind: 'explicit', timestampMs: NOW_MS, turn: 1 },
          ]),
        },
      },
    });
    withFsSet(harness, '/pi/s1.jsonl', piTranscriptEntriesText('s1', '/work', []));

    const counts = await harness.index.ensureCounts();

    expect(counts['grill-me']).toBeUndefined();
    expect(harness.stored()?.sessions['removed']).toBeUndefined();
  });
});

describe('createNodeSkillInvocationFs', () => {
  it('reads appended bytes and resolves fallback session files from disk', async () => {
    const root = tempDirectory();
    const sessionPath = path.join(root, 'sessions', 's1.jsonl');
    writePiTranscriptEntries(sessionPath, 's1', '/work', [userSkillEntry(PAST_ISO, 'grill-me')]);
    const index = createSkillInvocationIndex({
      appState: {
        getSkillInvocations: () => null,
        saveSkillInvocations: () => true,
      },
      getCatalogSessions: () => [{ id: 's1', path: sessionPath }],
      getKnownSkillPaths: () => new Map(),
      fs: createNodeSkillInvocationFs(null),
      now: () => NOW_MS,
    });
    const before = await index.ensureCounts();
    appendPiTranscriptText(sessionPath, lines([readSkillEntry(PAST_ISO, 'grilling')]));
    const after = await index.refresh();

    expect(before['grill-me']?.allTime.explicit).toBe(1);
    expect(after['grilling']?.allTime.agentLoaded).toBe(1);

    const fallbackRoot = path.join(root, 'sessions');
    const fallbackFile = path.join(fallbackRoot, '--work--', '2027-01-01_s2.jsonl');
    writePiTranscriptEntries(fallbackFile, 's2', '/work', [readSkillEntry(PAST_ISO, 'grilling')]);
    const fallbackIndex = createSkillInvocationIndex({
      appState: {
        getSkillInvocations: () => null,
        saveSkillInvocations: () => true,
      },
      getCatalogSessions: () => [{ id: 's2', path: path.join(root, 'gone', 's2.jsonl') }],
      getKnownSkillPaths: () => new Map(),
      fs: createNodeSkillInvocationFs(fallbackRoot),
      now: () => NOW_MS,
    });

    const fallbackCounts = await fallbackIndex.ensureCounts();
    expect(fallbackCounts['grilling']?.allTime.agentLoaded).toBe(1);
  });
});
