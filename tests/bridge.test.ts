import { describe, expect, it } from 'vitest';

import {
  EMPTY_CATALOG,
  isClipboardText,
  isPositiveInteger,
  isProjectPath,
  isSessionIdentifier,
  isTerminalInput,
  isTerminalOutput,
  parseCatalogSnapshot,
  parseChooseProjectRequest,
  parseDraftCommandsResponse,
  parseDraftPrepareRequest,
  parseDraftSandboxDropRequest,
  parseDraftSandboxDropResult,
  parseDraftSandboxRetryRequest,
  parseDraftSandboxStartRequest,
  parseDraftSendRequest,
  parseDraftSendResult,
  parseArtifactSnapshot,
  parseOpenArtifactRequest,
  parseOpenArtifactResult,
  parseProjectPickPath,
  parseRemoveQueuedMessage,
  parseSessionArtifact,
  parseSessionRenameRequest,
  parseSessionTerminalInput,
  parseSessionTerminalOutput,
  parseSessionTerminalSize,
  parseSandboxSnapshot,
  parseSandboxTerminateRequest,
  parseSandboxTerminateResult,
  parseTerminalSize,
  parseWindowState,
} from '../src/shared/bridge';

describe('string payload validators', () => {
  it('accepts only non-empty strings as terminal input', () => {
    expect(isTerminalInput('ls\n')).toBe(true);
    expect(isTerminalInput('')).toBe(false);
    expect(isTerminalInput(null)).toBe(false);
    expect(isTerminalInput(42)).toBe(false);
    expect(isTerminalInput({ data: 'ls' })).toBe(false);
  });

  it('accepts empty strings as terminal output', () => {
    expect(isTerminalOutput('')).toBe(true);
    expect(isTerminalOutput('prompt')).toBe(true);
    expect(isTerminalOutput(null)).toBe(false);
    expect(isTerminalOutput(['prompt'])).toBe(false);
  });

  it('accepts any string as clipboard text', () => {
    expect(isClipboardText('')).toBe(true);
    expect(isClipboardText('copied')).toBe(true);
    expect(isClipboardText(1)).toBe(false);
    expect(isClipboardText(undefined)).toBe(false);
  });
});

describe('isPositiveInteger', () => {
  it('accepts positive integers only', () => {
    expect(isPositiveInteger(1)).toBe(true);
    expect(isPositiveInteger(0)).toBe(false);
    expect(isPositiveInteger(-1)).toBe(false);
    expect(isPositiveInteger(1.5)).toBe(false);
    expect(isPositiveInteger('1')).toBe(false);
    expect(isPositiveInteger(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('parseTerminalSize', () => {
  it('returns a size for positive integer cols and rows', () => {
    expect(parseTerminalSize({ cols: 120, rows: 40 })).toEqual({ cols: 120, rows: 40 });
  });

  it('ignores unrelated fields', () => {
    expect(parseTerminalSize({ cols: 80, rows: 24, extra: true })).toEqual({ cols: 80, rows: 24 });
  });

  it('rejects malformed sizes', () => {
    const invalid = [
      null,
      undefined,
      'size',
      80,
      [],
      {},
      { cols: 0, rows: 24 },
      { cols: 80, rows: -1 },
      { cols: 80.5, rows: 24 },
      { cols: '80', rows: 24 },
    ];

    for (const value of invalid) {
      expect(parseTerminalSize(value)).toBeNull();
    }
  });
});

describe('parseWindowState', () => {
  it('returns the maximized and minimized booleans', () => {
    expect(parseWindowState({ maximized: true, minimized: false })).toEqual({
      maximized: true,
      minimized: false,
    });
  });

  it('rejects non-boolean or missing flags', () => {
    for (const value of [
      null,
      undefined,
      'maximized',
      {},
      { maximized: true },
      { maximized: true, minimized: 'no' },
      { maximized: 1, minimized: 0 },
    ]) {
      expect(parseWindowState(value)).toBeNull();
    }
  });
});

describe('parseCatalogSnapshot', () => {
  const session = {
    id: 'a1',
    path: '/pi/a1.jsonl',
    project: '/work/alpha',
    title: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
    archived: false,
  };

  it('accepts a valid catalog snapshot', () => {
    expect(
      parseCatalogSnapshot({
        sessions: [session],
        focusedSessionId: 'a1',
        selectedProject: '/work/alpha',
      }),
    ).toEqual({ sessions: [session], focusedSessionId: 'a1', selectedProject: '/work/alpha' });
    expect(parseCatalogSnapshot(EMPTY_CATALOG)).toEqual(EMPTY_CATALOG);
  });

  it('accepts empty focus and selection values', () => {
    expect(
      parseCatalogSnapshot({ sessions: [], focusedSessionId: null, selectedProject: null }),
    ).toEqual({ sessions: [], focusedSessionId: null, selectedProject: null });
  });

  it('rejects malformed snapshots and session entries', () => {
    for (const value of [null, undefined, [], 'catalog', { sessions: 'nope' }, {}]) {
      expect(parseCatalogSnapshot(value)).toBeNull();
    }
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...session, title: '' }],
        focusedSessionId: null,
        selectedProject: null,
      }),
    ).toBeNull();
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...session, archived: 'no' }],
        focusedSessionId: null,
        selectedProject: null,
      }),
    ).toBeNull();
    expect(
      parseCatalogSnapshot({ sessions: [], focusedSessionId: 7, selectedProject: null }),
    ).toBeNull();
  });

  it('validates session identifiers and project paths as non-empty strings', () => {
    expect(isSessionIdentifier('a1')).toBe(true);
    expect(isSessionIdentifier('')).toBe(false);
    expect(isSessionIdentifier(7)).toBe(false);
    expect(isProjectPath('/work')).toBe(true);
    expect(isProjectPath('')).toBe(false);
    expect(isProjectPath(null)).toBe(false);
  });
});

describe('remove queued message payload', () => {
  it('accepts a session-scoped queued message target', () => {
    expect(
      parseRemoveQueuedMessage({
        sessionId: 'a1',
        kind: 'followUp',
        index: 1,
        text: 'middle',
      }),
    ).toEqual({ sessionId: 'a1', kind: 'followUp', index: 1, text: 'middle' });
    expect(
      parseRemoveQueuedMessage({ sessionId: 'a1', kind: 'steering', index: 0, text: 'now' }),
    ).toEqual({ sessionId: 'a1', kind: 'steering', index: 0, text: 'now' });
  });

  it('rejects malformed targets', () => {
    for (const value of [
      null,
      undefined,
      [],
      {},
      { sessionId: '', kind: 'followUp', index: 0, text: 'x' },
      { sessionId: 'a1', kind: 'other', index: 0, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: -1, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: 1.5, text: 'x' },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: '' },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 7 },
    ]) {
      expect(parseRemoveQueuedMessage(value)).toBeNull();
    }
  });
});

describe('session rename payload', () => {
  it('normalizes the title of a valid rename request', () => {
    expect(parseSessionRenameRequest({ sessionId: 'a1', title: '  Release   notes  ' })).toEqual({
      sessionId: 'a1',
      title: 'Release notes',
    });
    const limitName = 'x'.repeat(60);
    expect(parseSessionRenameRequest({ sessionId: 'a1', title: limitName })?.title).toBe(limitName);
  });

  it('rejects malformed, empty and over-limit rename requests', () => {
    for (const value of [
      null,
      undefined,
      'a1',
      42,
      [],
      {},
      { sessionId: '', title: 'Valid name' },
      { sessionId: 7, title: 'Valid name' },
      { title: 'Valid name' },
      { sessionId: 'a1' },
      { sessionId: 'a1', title: '' },
      { sessionId: 'a1', title: '   \n\t ' },
      { sessionId: 'a1', title: 7 },
      { sessionId: 'a1', title: 'x'.repeat(61) },
    ]) {
      expect(parseSessionRenameRequest(value)).toBeNull();
    }
  });
});

describe('catalog queue snapshot', () => {
  it('parses a Session queue and rejects malformed queue entries', () => {
    const session = {
      id: 'a1',
      path: '/pi/a1.jsonl',
      project: '/work/alpha',
      title: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
      archived: false,
      running: true,
      generating: true,
      queue: { steering: ['now'], followUp: ['later'] },
    };
    expect(
      parseCatalogSnapshot({ sessions: [session], focusedSessionId: 'a1', selectedProject: null }),
    ).toEqual({ sessions: [session], focusedSessionId: 'a1', selectedProject: null });
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...session, queue: { steering: 'nope', followUp: [] } }],
        focusedSessionId: null,
        selectedProject: null,
      }),
    ).toBeNull();
  });
});

describe('session terminal payload validators', () => {
  it('parses session-tagged terminal input and output payloads', () => {
    expect(parseSessionTerminalInput({ sessionId: 'a1', data: 'ls\r' })).toEqual({
      sessionId: 'a1',
      data: 'ls\r',
    });
    expect(parseSessionTerminalOutput({ sessionId: 'a1', data: '' })).toEqual({
      sessionId: 'a1',
      data: '',
    });
    for (const value of [
      null,
      undefined,
      'a1',
      [],
      {},
      { sessionId: '', data: 'x' },
      { sessionId: 'a1', data: '' },
      { sessionId: 'a1', data: 7 },
      { sessionId: 7, data: 'x' },
    ]) {
      expect(parseSessionTerminalInput(value)).toBeNull();
    }
    for (const value of [
      null,
      undefined,
      {},
      { sessionId: '', data: 'x' },
      { sessionId: 'a1' },
      { sessionId: 'a1', data: null },
    ]) {
      expect(parseSessionTerminalOutput(value)).toBeNull();
    }
  });

  it('parses session-tagged terminal sizes', () => {
    expect(parseSessionTerminalSize({ sessionId: 'a1', size: { cols: 80, rows: 24 } })).toEqual({
      sessionId: 'a1',
      size: { cols: 80, rows: 24 },
    });
    for (const value of [
      null,
      undefined,
      {},
      { sessionId: '', size: { cols: 80, rows: 24 } },
      { sessionId: 'a1', size: { cols: 0, rows: 24 } },
      { sessionId: 'a1', size: null },
      { sessionId: 'a1' },
    ]) {
      expect(parseSessionTerminalSize(value)).toBeNull();
    }
  });

  it('accepts runtime indicator flags on Session summaries and keeps legacy snapshots valid', () => {
    const base = {
      id: 'a1',
      path: '/pi/a1.jsonl',
      project: '/work/alpha',
      title: 'Alpha work',
      modifiedAt: '2025-01-02T00:00:00.000Z',
      archived: false,
    };
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...base, running: true, generating: true, unread: true, error: 'boom' }],
        focusedSessionId: null,
        selectedProject: null,
      })?.sessions[0],
    ).toEqual({ ...base, running: true, generating: true, unread: true, error: 'boom' });
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...base, running: 'yes' }],
        focusedSessionId: null,
        selectedProject: null,
      }),
    ).toBeNull();
    expect(
      parseCatalogSnapshot({
        sessions: [{ ...base, error: 42 }],
        focusedSessionId: null,
        selectedProject: null,
      }),
    ).toBeNull();
  });
});

describe('Draft Session payload validators', () => {
  it('validates Draft prepare requests and command response lists', () => {
    expect(parseDraftPrepareRequest(null)).toEqual({ directory: null });
    expect(parseDraftPrepareRequest('/work/alpha')).toEqual({ directory: '/work/alpha' });
    expect(parseDraftPrepareRequest(' /work/alpha// ')).toEqual({ directory: '/work/alpha' });
    expect(parseDraftPrepareRequest('   ')).toEqual({ directory: null });
    for (const value of [undefined, 7, true, [], {}]) {
      expect(parseDraftPrepareRequest(value)).toBeNull();
    }

    expect(parseDraftCommandsResponse([{ name: 'model' }])).toEqual([{ name: 'model' }]);
    expect(parseDraftCommandsResponse([])).toEqual([]);
    expect(parseDraftCommandsResponse(null)).toBeNull();
    expect(parseDraftCommandsResponse([{ name: '' }])).toBeNull();
  });

  it('validates Project picker requests and chosen paths', () => {
    expect(parseChooseProjectRequest({})).toEqual({});
    expect(parseChooseProjectRequest({ defaultPath: '/work/alpha' })).toEqual({
      defaultPath: '/work/alpha',
    });
    for (const value of [
      null,
      undefined,
      'path',
      [],
      { defaultPath: '' },
      { defaultPath: 7 },
      { defaultPath: null },
    ]) {
      expect(parseChooseProjectRequest(value)).toBeNull();
    }

    expect(parseProjectPickPath('/work/alpha')).toBe('/work/alpha');
    expect(parseProjectPickPath(null)).toBeNull();
    for (const value of [undefined, '', 7, {}, ['/work']]) {
      expect(parseProjectPickPath(value)).toBeNull();
    }
  });

  it('rejects Draft sends without a directory or with a whitespace-only prompt', () => {
    expect(
      parseDraftSendRequest({ directory: ' /work/new ', prompt: '  Fix the tests  ' }),
    ).toEqual({ directory: '/work/new', prompt: 'Fix the tests' });
    expect(parseDraftSendRequest({ directory: '/work/new', prompt: 'line one\nline two' })).toEqual(
      { directory: '/work/new', prompt: 'line one\nline two' },
    );

    for (const value of [
      null,
      undefined,
      'draft',
      [],
      {},
      { directory: '', prompt: 'Fix it' },
      { directory: '   ', prompt: 'Fix it' },
      { directory: '/work/new', prompt: '' },
      { directory: '/work/new', prompt: '   \n\t ' },
      { directory: '/work/new', prompt: 7 },
      { directory: 7, prompt: 'Fix it' },
    ]) {
      expect(parseDraftSendRequest(value)).toBeNull();
    }
  });

  it('parses Draft send results', () => {
    expect(parseDraftSendResult({ ok: true, sessionId: 'a1' })).toEqual({
      ok: true,
      sessionId: 'a1',
    });
    expect(parseDraftSendResult({ ok: false, error: 'missing' })).toEqual({
      ok: false,
      error: 'missing',
    });
    for (const value of [
      null,
      undefined,
      'ok',
      [],
      { ok: true },
      { ok: true, sessionId: '' },
      { ok: false },
      { ok: false, error: '' },
      { ok: false, error: 7 },
      { ok: 'yes', sessionId: 'a1' },
    ]) {
      expect(parseDraftSendResult(value)).toBeNull();
    }
  });
});

describe('Artifact payload validators', () => {
  const artifact = {
    kind: 'link',
    title: 'Checkout flow prototype',
    ref: 'http://localhost:5173/checkout',
    description: 'Local prototype',
  };

  it('accepts a session-scoped published Artifact', () => {
    expect(parseSessionArtifact({ sessionId: 'a1', artifact })).toEqual({
      sessionId: 'a1',
      artifact,
    });
    expect(
      parseSessionArtifact({
        sessionId: 'b1',
        artifact: { kind: 'file', title: 'Report', ref: '/work/beta/report.csv' },
      }),
    ).toEqual({
      sessionId: 'b1',
      artifact: { kind: 'file', title: 'Report', ref: '/work/beta/report.csv' },
    });
  });

  it('rejects malformed published Artifact payloads', () => {
    for (const value of [
      null,
      undefined,
      'artifact',
      [],
      {},
      { sessionId: '', artifact },
      { sessionId: 'a1' },
      { sessionId: 'a1', artifact: { ...artifact, kind: 'video' } },
      { sessionId: 'a1', artifact: { ...artifact, ref: 'reports/report.csv' } },
      { sessionId: 'a1', artifact: { ...artifact, title: '' } },
    ]) {
      expect(parseSessionArtifact(value)).toBeNull();
    }
  });

  it('parses Artifact snapshots and drops malformed entries', () => {
    const link = {
      kind: 'link',
      title: 'Prototype',
      ref: 'http://localhost:5173/checkout',
    };
    const image = { kind: 'image', title: 'Hero', ref: '/work/alpha/hero.png' };

    expect(parseArtifactSnapshot({ sessions: { a1: [link, image], b1: [] } })).toEqual({
      sessions: { a1: [link, image] },
    });
    expect(
      parseArtifactSnapshot({
        sessions: {
          a1: [link, link, { kind: 'video', title: 'Clip', ref: '/work/clip.mp4' }, image],
          '': [image],
          b1: 'nope',
        },
      }),
    ).toEqual({ sessions: { a1: [link, image] } });
    for (const value of [null, [], 'snap', {}, { sessions: [] }]) {
      expect(parseArtifactSnapshot(value)).toBeNull();
    }
  });

  it('validates open-Artifact requests per kind', () => {
    expect(parseOpenArtifactRequest({ kind: 'link', ref: 'https://example.dev/pr-1' })).toEqual({
      kind: 'link',
      ref: 'https://example.dev/pr-1',
    });
    expect(parseOpenArtifactRequest({ kind: 'image', ref: '/work/alpha/hero.png' })).toEqual({
      kind: 'image',
      ref: '/work/alpha/hero.png',
    });
    expect(parseOpenArtifactRequest({ kind: 'file', ref: '/work/alpha/report.csv' })).toEqual({
      kind: 'file',
      ref: '/work/alpha/report.csv',
    });
    for (const value of [
      null,
      undefined,
      'open',
      [],
      {},
      { kind: 'video', ref: '/work/clip.mp4' },
      { kind: 'link', ref: '/work/preview.html' },
      { kind: 'link', ref: 'file:///work/preview.html' },
      { kind: 'file', ref: 'reports/report.csv' },
      { kind: 'image', ref: 'https://example.dev/hero.png' },
      { kind: 'file', ref: '' },
      { kind: 'file', ref: 7 },
    ]) {
      expect(parseOpenArtifactRequest(value)).toBeNull();
    }
  });

  it('parses open-Artifact results', () => {
    expect(parseOpenArtifactResult({ ok: true })).toEqual({ ok: true });
    expect(parseOpenArtifactResult({ ok: true, error: 'ignored' })).toEqual({ ok: true });
    expect(parseOpenArtifactResult({ ok: false, error: 'file not found' })).toEqual({
      ok: false,
      error: 'file not found',
    });
    for (const value of [
      null,
      undefined,
      'ok',
      [],
      { ok: false },
      { ok: false, error: '' },
      { ok: false, error: 7 },
      { ok: 'yes' },
    ]) {
      expect(parseOpenArtifactResult(value)).toBeNull();
    }
  });
});

describe('Sandbox terminate contract', () => {
  it('accepts a Sandbox Name with an optional linked Session id', () => {
    expect(parseSandboxTerminateRequest({ sandboxName: 'demo-aaaaaa', sessionId: 's1' })).toEqual({
      sandboxName: 'demo-aaaaaa',
      sessionId: 's1',
    });
    expect(parseSandboxTerminateRequest({ sandboxName: 'stray-bbb', sessionId: null })).toEqual({
      sandboxName: 'stray-bbb',
      sessionId: null,
    });
    expect(parseSandboxTerminateRequest({ sandboxName: 'stray-bbb' })).toEqual({
      sandboxName: 'stray-bbb',
      sessionId: null,
    });
  });

  it('rejects malformed requests and results', () => {
    expect(parseSandboxTerminateRequest(null)).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: 'Bad Name' })).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: '', sessionId: 's1' })).toBeNull();
    expect(parseSandboxTerminateRequest({ sandboxName: 'demo-aaaaaa', sessionId: 7 })).toBeNull();
    expect(parseSandboxTerminateResult({ ok: true })).toEqual({ ok: true });
    expect(parseSandboxTerminateResult({ ok: false, error: 'Harness is not reachable' })).toEqual({
      ok: false,
      error: 'Harness is not reachable',
    });
    expect(parseSandboxTerminateResult({ ok: false, error: '' })).toBeNull();
    expect(parseSandboxTerminateResult('nope')).toBeNull();
  });
});

describe('Sandbox snapshot operation nullability', () => {
  const observation = {
    name: 'demo-aaaaaa',
    state: 'live',
    podmanState: 'running',
    containerId: 'abc123',
    nestedReady: true,
    repoMount: '/home/tester/demo',
    outbox: '/home/tester/.cache/kde-sandbox/demo-aaaaaa/out',
    size: '1280x800',
    createdAt: '2026-12-27T10:00:00.000Z',
    runtimeStateDir: '/run/user/1000/kde-sandbox/demo-aaaaaa',
  };

  const snapshot = (operations: readonly unknown[]) => ({
    inventory: { available: true, reason: null, sandboxes: [observation] },
    drmAvailable: true,
    drmReason: null,
    harnessAvailable: true,
    refreshedAt: '2026-12-27T10:00:00.000Z',
    attachments: [],
    operations,
    draftSandboxes: [],
  });

  it('accepts a null Session only for termination operations', () => {
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminating', error: null },
        ]),
      )?.operations,
    ).toEqual([{ sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminating', error: null }]);
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminate-failed', error: 'boom' },
        ]),
      )?.operations,
    ).toEqual([
      { sandboxName: 'demo-aaaaaa', sessionId: null, phase: 'terminate-failed', error: 'boom' },
    ]);
  });

  it('rejects a null Session on start operations', () => {
    for (const phase of ['starting', 'building', 'failed']) {
      expect(
        parseSandboxSnapshot(
          snapshot([{ sandboxName: 'demo-aaaaaa', sessionId: null, phase, error: null }]),
        ),
      ).toBeNull();
    }
    expect(
      parseSandboxSnapshot(
        snapshot([
          { sandboxName: 'demo-aaaaaa', sessionId: '', phase: 'terminating', error: null },
        ]),
      ),
    ).toBeNull();
  });
});

describe('Draft Sandbox IPC payload validators', () => {
  it('parses Draft send requests with an optional Draft identity', () => {
    expect(
      parseDraftSendRequest({ directory: '/work/new', prompt: 'Fix it', draftId: 'draft-1' }),
    ).toEqual({ directory: '/work/new', prompt: 'Fix it', draftId: 'draft-1' });
    expect(
      parseDraftSendRequest({ directory: '/work/new', prompt: 'Fix it', draftId: null }),
    ).toEqual({ directory: '/work/new', prompt: 'Fix it' });
    for (const draftId of ['', '   ', 7, {}]) {
      expect(
        parseDraftSendRequest({ directory: '/work/new', prompt: 'Fix it', draftId }),
      ).toBeNull();
    }
  });

  it('validates Draft Sandbox start, retry and drop requests', () => {
    expect(parseDraftSandboxStartRequest({ draftId: 'draft-1', directory: ' /work/new ' })).toEqual(
      { draftId: 'draft-1', directory: '/work/new' },
    );
    expect(parseDraftSandboxStartRequest({ draftId: 'draft-1', directory: null })).toEqual({
      draftId: 'draft-1',
      directory: null,
    });
    for (const value of [
      null,
      'draft-1',
      [],
      {},
      { draftId: '', directory: '/work/new' },
      { draftId: 7, directory: '/work/new' },
      { draftId: 'draft-1', directory: 7 },
    ]) {
      expect(parseDraftSandboxStartRequest(value)).toBeNull();
    }
    expect(parseDraftSandboxRetryRequest({ draftId: 'draft-1' })).toEqual({ draftId: 'draft-1' });
    expect(parseDraftSandboxDropRequest({ draftId: 'draft-1' })).toEqual({ draftId: 'draft-1' });
    for (const value of [null, {}, { draftId: '' }, { draftId: 7 }]) {
      expect(parseDraftSandboxRetryRequest(value)).toBeNull();
      expect(parseDraftSandboxDropRequest(value)).toBeNull();
    }
    expect(parseDraftSandboxDropResult(true)).toBe(true);
    expect(parseDraftSandboxDropResult('true')).toBe(false);
  });

  it('round-trips draft Sandbox statuses and Harness availability in snapshots', () => {
    const snapshot = {
      inventory: { available: true, reason: null, sandboxes: [] },
      drmAvailable: true,
      drmReason: null,
      harnessAvailable: false,
      refreshedAt: '2026-12-27T10:00:00.000Z',
      attachments: [],
      operations: [],
      draftSandboxes: [
        {
          draftId: 'draft-1',
          directory: '/home/tester/demo',
          sandboxName: 'demo-aaaaaa',
          state: 'starting',
          building: true,
          error: null,
        },
        {
          draftId: 'draft-1',
          directory: '/home/tester/demo',
          sandboxName: 'demo-aaaaaaa',
          state: 'failed',
          building: false,
          error: 'boom',
        },
      ],
    };
    expect(parseSandboxSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    expect(parseSandboxSnapshot({ ...snapshot, harnessAvailable: 'yes' })).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        draftSandboxes: [{ ...snapshot.draftSandboxes[0], sandboxName: 'Bad Name' }],
      }),
    ).toBeNull();
    expect(
      parseSandboxSnapshot({
        ...snapshot,
        draftSandboxes: [{ ...snapshot.draftSandboxes[0], state: 'stopped' }],
      }),
    ).toBeNull();
  });
});
