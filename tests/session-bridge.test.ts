import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserWindow, IpcMain } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import { createSessionManager } from '../src/main/session-manager';
import type { SessionWorker } from '../src/main/session-manager';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession } from '../src/main/session-store';
import { registerSessionBridge } from '../src/main/session-bridge';
import {
  IPC_CHANNELS,
  parseCatalogSnapshot,
  parseCreateProjectResult,
  parseProjectDirectoryInspection,
  parseProjectReposSnapshot,
  parseSessionTerminalOutput,
  parseSuggestedProjectBranch,
} from '../src/shared/bridge';
import type { MainToWorkerMessage } from '../src/shared/session-worker-protocol';
import { writePiTranscript } from './helpers/pi-transcript';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly onHandlers: Map<string, EventListener>;
  readonly handleHandlers: Map<string, EventListener>;
  on(channel: string, listener: EventListener): void;
  handle(channel: string, listener: EventListener): void;
}

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
}

interface Harness {
  readonly directory: string;
  readonly statePath: string;
  readonly fakeIpc: FakeIpc;
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly workers: FakeWorker[];
  refresh(): Promise<void>;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

const discoveredSessions: readonly DiscoveredSession[] = [
  {
    id: 'a1',
    path: '/pi/a1.jsonl',
    workingDirectory: '/work/alpha',
    name: 'Alpha work',
    modifiedAt: '2025-01-02T00:00:00.000Z',
  },
  {
    id: 'b1',
    path: '/pi/b1.jsonl',
    workingDirectory: '/work/beta',
    firstMessage: 'Beta work',
    modifiedAt: '2025-01-01T00:00:00.000Z',
  },
];

function createFakeWebContents(): FakeWebContents {
  const sent: { readonly channel: string; readonly payload: unknown }[] = [];
  return {
    sent,
    send(channel, ...args) {
      sent.push({ channel, payload: args[0] });
    },
    isDestroyed: () => false,
  };
}

function createFakeWorker(workers: FakeWorker[]): SessionWorker {
  const listeners: ((message: unknown) => void)[] = [];
  const worker: FakeWorker = {
    sent: [],
    postMessage(message) {
      worker.sent.push(message);
    },
    onMessage(listener) {
      listeners.push(listener);
    },
    onExit: () => undefined,
    kill: () => undefined,
    emit(message) {
      for (const listener of listeners) {
        listener(message);
      }
    },
  };
  workers.push(worker);
  return worker;
}

function createHarness(
  options: {
    readonly discovered?: (directory: string) => readonly DiscoveredSession[];
    readonly seedState?: (statePath: string) => void;
  } = {},
): Harness {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-bridge-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const statePath = path.join(directory, APP_STATE_FILENAME);
  options.seedState?.(statePath);
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  const sessionStore = createSessionStore({
    appState,
    discover: () => Promise.resolve(options.discovered?.(directory) ?? discoveredSessions),
    logError: () => undefined,
  });
  const workers: FakeWorker[] = [];
  const manager = createSessionManager({
    store: sessionStore,
    attachments,
    spawnWorker: () => createFakeWorker(workers),
    directoryExists: () => true,
    stopTimeoutMs: 10,
  });
  const onHandlers = new Map<string, EventListener>();
  const handleHandlers = new Map<string, EventListener>();
  const fakeIpc: FakeIpc = {
    onHandlers,
    handleHandlers,
    on(channel, listener) {
      onHandlers.set(channel, listener);
    },
    handle(channel, listener) {
      handleHandlers.set(channel, listener);
    },
  };
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  registerSessionBridge(fakeIpc as unknown as IpcMain, () => window, manager);
  return {
    directory,
    statePath,
    fakeIpc,
    sender,
    foreignSender,
    workers,
    async refresh() {
      await sessionStore.refresh();
    },
  };
}

function requireOn(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.onHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC listener registered for ${channel}`);
  }
  return listener;
}

function requireHandle(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.handleHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC handler registered for ${channel}`);
  }
  return listener;
}

function createTranscriptHarness(): Harness {
  return createHarness({
    discovered: (directory) => {
      const transcript = path.join(directory, 'a1.jsonl');
      writePiTranscript(transcript, 'a1', '/work/alpha');
      return [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ];
    },
  });
}

const FIXTURE_DIRECTORY = '/work/alpha';
const FIXTURE_BRANCH = 'feat/teal-kyoto-otter';

function expectedProject(
  id: string,
  name: string,
  overrides: {
    readonly notes?: string;
    readonly archived?: boolean;
    readonly directory?: string;
  } = {},
) {
  return {
    id,
    name,
    notes: overrides.notes ?? '',
    archived: overrides.archived ?? false,
    directory: overrides.directory ?? FIXTURE_DIRECTORY,
    branch: FIXTURE_BRANCH,
    initialRepoPaths: [],
  };
}

async function createProject(
  harness: Harness,
  name: string,
  directory = FIXTURE_DIRECTORY,
): Promise<string> {
  const result = parseCreateProjectResult(
    await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogCreateProject)(
      { sender: harness.sender },
      { name, directory, branch: FIXTURE_BRANCH, note: '' },
    ),
  );
  if (!result?.ok) {
    throw new Error('create project failed');
  }
  return result.project.id;
}

describe('session bridge', () => {
  it('returns the discovered catalog only to the main window', async () => {
    const harness = createHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet);

    const payload = await handler({ sender: harness.sender });
    const snapshot = parseCatalogSnapshot(payload);

    expect(snapshot?.sessions.map((session) => [session.id, session.title])).toEqual([
      ['a1', 'Alpha work'],
      ['b1', 'Beta work'],
    ]);
    expect(snapshot?.sessions.map((session) => session.workingDirectory)).toEqual([
      '/work/alpha',
      '/work/beta',
    ]);
    expect(snapshot?.selectedProjectId).toBeNull();
    expect(snapshot?.lastWorkingDirectory).toBeNull();
    expect(await handler({ sender: harness.foreignSender })).toBeNull();
  });

  it('persists focus, starts a worker and broadcasts the catalog to the window', async () => {
    const harness = createHarness();
    await harness.refresh();
    const listener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession);

    listener({ sender: harness.sender }, 'b1');

    expect(readAppState(harness.statePath, () => undefined)).toEqual({
      catalog: {
        version: 4,
        projects: [],
        sessions: [
          { id: 'a1', path: '/pi/a1.jsonl', archived: false },
          { id: 'b1', path: '/pi/b1.jsonl', archived: false },
        ],
        selectedProjectId: null,
        focusedSessionId: 'b1',
      },
    });
    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(parseCatalogSnapshot(broadcast?.payload)?.focusedSessionId).toBe('b1');
    expect(parseCatalogSnapshot(broadcast?.payload)?.sessions[1]?.running).toBe(true);
    expect(harness.workers).toHaveLength(1);
  });

  it('creates, selects, renames and deletes Projects over IPC with validation', async () => {
    const harness = createHarness();
    await harness.refresh();
    const createHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogCreateProject);
    const selectListener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogSelectProject);
    const renameHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameProject);
    const deleteHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogDeleteProject);

    const createdResult = parseCreateProjectResult(
      await createHandler(
        { sender: harness.sender },
        {
          name: '  Acme   Labs ',
          directory: FIXTURE_DIRECTORY,
          branch: FIXTURE_BRANCH,
          note: '',
        },
      ),
    );
    expect(createdResult?.ok).toBe(true);
    const created = createdResult?.ok === true ? createdResult.project : null;
    expect(created?.name).toBe('Acme Labs');
    expect(created?.notes).toBe('');
    expect(created?.id.startsWith('p_')).toBe(true);
    expect(readAppState(harness.statePath, () => undefined)?.catalog).toMatchObject({
      projects: [
        {
          id: created?.id,
          name: 'Acme Labs',
          notes: '',
          archived: false,
          directory: FIXTURE_DIRECTORY,
          branch: FIXTURE_BRANCH,
          initialRepoPaths: [],
        },
      ],
      selectedProjectId: created?.id,
    });
    expect(await createHandler({ sender: harness.sender }, { name: 'Legacy' })).toBeNull();

    selectListener({ sender: harness.sender }, null);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProjectId).toBeNull();
    selectListener({ sender: harness.sender }, created?.id);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProjectId).toBe(
      created?.id,
    );

    harness.sender.sent.length = 0;
    selectListener({ sender: harness.sender }, 'p_missing');
    selectListener({ sender: harness.sender }, '');
    selectListener({ sender: harness.sender }, 42);
    selectListener({ sender: harness.foreignSender }, created?.id);
    for (const payload of [null, undefined, 'x', {}, { name: '' }, { name: '   ' }]) {
      expect(await createHandler({ sender: harness.sender }, payload)).toBeNull();
    }
    expect(await createHandler({ sender: harness.foreignSender }, { name: 'Nope' })).toBeNull();
    expect(harness.sender.sent).toEqual([]);

    expect(
      await renameHandler(
        { sender: harness.sender },
        { projectId: created?.id, name: '  Renamed  ' },
      ),
    ).toBe(true);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      expectedProject(created?.id ?? '', 'Renamed'),
    ]);
    for (const payload of [
      null,
      {},
      { projectId: '', name: 'Renamed' },
      { projectId: created?.id, name: '' },
      { projectId: 'p_missing', name: 'Renamed' },
    ]) {
      expect(await renameHandler({ sender: harness.sender }, payload)).toBe(false);
    }
    expect(
      await renameHandler({ sender: harness.foreignSender }, { projectId: created?.id, name: 'X' }),
    ).toBe(false);

    expect(await deleteHandler({ sender: harness.sender }, { projectId: created?.id })).toBe(true);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([]);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProjectId).toBeNull();
    expect(await deleteHandler({ sender: harness.sender }, { projectId: 'p_missing' })).toBe(false);
    expect(await deleteHandler({ sender: harness.sender }, { projectId: '' })).toBe(false);
    expect(await deleteHandler({ sender: harness.foreignSender }, { projectId: 'p_x' })).toBe(
      false,
    );
  });

  it('broadcasts each Project stored TLDR and live updating overlay without a new IPC channel', async () => {
    const paragraph =
      'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            catalog: {
              version: 4,
              projects: [
                {
                  id: 'p_tldr',
                  name: 'Payout',
                  notes: 'Keep me',
                  archived: false,
                  directory: FIXTURE_DIRECTORY,
                  branch: FIXTURE_BRANCH,
                  initialRepoPaths: [],
                  tldr: { paragraph, lastAttempt: 'succeeded' },
                },
                {
                  id: 'p_plain',
                  name: 'Plain',
                  notes: '',
                  archived: false,
                  directory: FIXTURE_DIRECTORY,
                  branch: FIXTURE_BRANCH,
                  initialRepoPaths: [],
                },
              ],
              sessions: [],
            },
          }),
        );
      },
    });
    await harness.refresh();

    const saved = await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogSaveProjectNote)(
      { sender: harness.sender },
      { projectId: 'p_tldr', notes: 'Updated note' },
    );
    expect(saved).toBe(true);
    expect(harness.sender.sent.at(-1)?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(parseCatalogSnapshot(harness.sender.sent.at(-1)?.payload)?.projects).toEqual([
      {
        ...expectedProject('p_tldr', 'Payout', { notes: 'Updated note' }),
        tldr: { paragraph, lastAttempt: 'succeeded' },
        tldrUpdating: false,
      },
      { ...expectedProject('p_plain', 'Plain'), tldrUpdating: false },
    ]);
    const fetched = await requireHandle(
      harness.fakeIpc,
      IPC_CHANNELS.catalogGet,
    )({
      sender: harness.sender,
    });
    expect(parseCatalogSnapshot(fetched)?.projects).toEqual([
      {
        ...expectedProject('p_tldr', 'Payout', { notes: 'Updated note' }),
        tldr: { paragraph, lastAttempt: 'succeeded' },
        tldrUpdating: false,
      },
      { ...expectedProject('p_plain', 'Plain'), tldrUpdating: false },
    ]);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      {
        ...expectedProject('p_tldr', 'Payout', { notes: 'Updated note' }),
        tldr: { paragraph, lastAttempt: 'succeeded' },
      },
      expectedProject('p_plain', 'Plain'),
    ]);
    expect(Object.keys(IPC_CHANNELS).filter((key) => /tldr/iu.test(key))).toEqual([]);
  });

  it('saves Project Notes over IPC, broadcasts the updated catalog and validates payloads', async () => {
    const harness = createHarness();
    await harness.refresh();
    const projectId = await createProject(harness, 'Acme');
    const saveHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogSaveProjectNote);
    harness.sender.sent.length = 0;

    const notes = 'Q3 release focus\n- Keep retro opt-in';
    expect(await saveHandler({ sender: harness.sender }, { projectId, notes })).toBe(true);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      expectedProject(projectId, 'Acme', { notes }),
    ]);
    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(parseCatalogSnapshot(broadcast?.payload)?.projects).toEqual([
      { ...expectedProject(projectId, 'Acme', { notes }), tldrUpdating: false },
    ]);
    const snapshot = parseCatalogSnapshot(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.projects).toEqual([
      { ...expectedProject(projectId, 'Acme', { notes }), tldrUpdating: false },
    ]);

    harness.sender.sent.length = 0;
    for (const payload of [
      null,
      undefined,
      'x',
      {},
      { projectId: '', notes: 'Hi' },
      { projectId, notes: 7 },
      { projectId: 'p_missing', notes: 'Hi' },
    ]) {
      expect(await saveHandler({ sender: harness.sender }, payload)).toBe(false);
    }
    expect(
      await saveHandler({ sender: harness.foreignSender }, { projectId, notes: 'Foreign' }),
    ).toBe(false);
    expect(harness.sender.sent).toEqual([]);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      expectedProject(projectId, 'Acme', { notes }),
    ]);

    expect(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameProject)(
        { sender: harness.sender },
        { projectId, name: 'Renamed' },
      ),
    ).toBe(true);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      expectedProject(projectId, 'Renamed', { notes }),
    ]);
  });

  it('moves Sessions between Projects and Ungrouped over IPC without changing focus or selection', async () => {
    const harness = createHarness();
    await harness.refresh();
    const projectId = await createProject(harness, 'Acme', '/work/beta');
    const selectListener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogSelectProject);
    const moveHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogMoveSession);
    selectListener({ sender: harness.sender }, null);
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'b1');

    expect(await moveHandler({ sender: harness.sender }, { sessionId: 'b1', projectId })).toBe(
      true,
    );
    let catalog = readAppState(harness.statePath, () => undefined)?.catalog;
    expect(catalog?.sessions.find((session) => session.id === 'b1')?.projectId).toBe(projectId);
    expect(catalog?.focusedSessionId).toBe('b1');
    expect(catalog?.selectedProjectId).toBeNull();

    expect(
      await moveHandler({ sender: harness.sender }, { sessionId: 'b1', projectId: null }),
    ).toBe(true);
    catalog = readAppState(harness.statePath, () => undefined)?.catalog;
    expect(catalog?.sessions.find((session) => session.id === 'b1')?.projectId).toBeUndefined();

    for (const payload of [
      null,
      {},
      { sessionId: '', projectId },
      { sessionId: 'missing', projectId },
      { sessionId: 'b1', projectId: 'p_missing' },
      { sessionId: 'b1', projectId: 7 },
    ]) {
      expect(await moveHandler({ sender: harness.sender }, payload)).toBe(false);
    }
    expect(
      await moveHandler({ sender: harness.foreignSender }, { sessionId: 'b1', projectId }),
    ).toBe(false);
  });

  it('focusing a Session selects its Project or Ungrouped', async () => {
    const harness = createHarness();
    await harness.refresh();
    const projectId = await createProject(harness, 'Acme');
    await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogMoveSession)(
      { sender: harness.sender },
      { sessionId: 'a1', projectId },
    );

    const focus = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession);
    focus({ sender: harness.sender }, 'a1');
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProjectId).toBe(
      projectId,
    );
    focus({ sender: harness.sender }, 'b1');
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.selectedProjectId).toBeNull();
  });

  it('routes terminal input, resize and output by Session identity over IPC', async () => {
    const harness = createHarness();
    await harness.refresh();
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'b1');
    const [alpha, beta] = harness.workers;

    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalReady)(
      { sender: harness.sender },
      { sessionId: 'a1', size: { cols: 120, rows: 30 } },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.sender },
      { sessionId: 'a1', data: 'alpha-key' },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalResize)(
      { sender: harness.sender },
      { sessionId: 'b1', size: { cols: 90, rows: 25 } },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.sender },
      { sessionId: 'a1', data: '' },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.terminalInput)(
      { sender: harness.foreignSender },
      { sessionId: 'a1', data: 'foreign' },
    );

    expect(alpha?.sent.some((m) => m.type === 'resize' && m.cols === 120)).toBe(true);
    expect(alpha?.sent).toContainEqual({ type: 'input', data: 'alpha-key' });
    expect(alpha?.sent.some((m) => m.type === 'input' && m.data === 'foreign')).toBe(false);
    expect(beta?.sent).toContainEqual({ type: 'resize', cols: 90, rows: 25 });
    expect(beta?.sent.some((m) => m.type === 'input')).toBe(false);

    const before = harness.sender.sent.length;
    alpha?.emit({ type: 'output', data: 'alpha-stream' });
    beta?.emit({ type: 'output', data: 'beta-stream' });
    const outputs = harness.sender.sent
      .slice(before)
      .filter((entry) => entry.channel === IPC_CHANNELS.terminalOutput)
      .map((entry) => parseSessionTerminalOutput(entry.payload));
    expect(outputs).toEqual([
      { sessionId: 'a1', data: 'alpha-stream' },
      { sessionId: 'b1', data: 'beta-stream' },
    ]);
  });

  it('routes queued message removal over IPC and ignores invalid targets', async () => {
    const harness = createHarness();
    await harness.refresh();
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');
    const worker = harness.workers[0];
    worker?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'middle', 'last'] },
    });
    const removeListener = requireOn(harness.fakeIpc, IPC_CHANNELS.catalogRemoveQueuedMessage);

    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 1, text: 'middle' },
    );
    expect(worker?.sent).toContainEqual({
      type: 'remove-queued',
      kind: 'followUp',
      index: 1,
      text: 'middle',
    });

    const before = worker?.sent.filter((message) => message.type === 'remove-queued').length;
    removeListener(
      { sender: harness.foreignSender },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 'first' },
    );
    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 0, text: 'stale' },
    );
    removeListener(
      { sender: harness.sender },
      { sessionId: 'a1', kind: 'followUp', index: 9, text: 'last' },
    );
    removeListener({ sender: harness.sender }, { sessionId: 'a1', kind: 'followUp', index: 0 });
    removeListener({ sender: harness.sender }, 'not-a-target');
    expect(worker?.sent.filter((message) => message.type === 'remove-queued')).toHaveLength(
      before ?? 0,
    );
  });

  it('renames a Session through IPC and broadcasts the updated catalog', async () => {
    const harness = createTranscriptHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const result = await handler(
      { sender: harness.sender },
      { sessionId: 'a1', title: '  Release   notes  ' },
    );

    expect(result).toBe(true);
    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.catalogChanged);
    expect(
      parseCatalogSnapshot(broadcast?.payload)?.sessions.map((session) => session.title),
    ).toEqual(['Release notes']);
    const snapshot = parseCatalogSnapshot(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.map((session) => session.title)).toEqual(['Release notes']);
  });

  it('ignores foreign senders and invalid rename payloads without broadcasting', async () => {
    const harness = createTranscriptHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const foreign = await handler(
      { sender: harness.foreignSender },
      { sessionId: 'a1', title: 'Release notes' },
    );
    expect(foreign).toBe(false);
    for (const payload of [
      null,
      undefined,
      'a1',
      {},
      { sessionId: '', title: 'Release notes' },
      { sessionId: 'a1', title: '   ' },
      { sessionId: 'a1', title: 7 },
      { sessionId: 'a1', title: 'x'.repeat(61) },
    ]) {
      expect(await handler({ sender: harness.sender }, payload)).toBe(false);
    }

    expect(harness.sender.sent).toEqual([]);
    const snapshot = parseCatalogSnapshot(
      await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.map((session) => session.title)).toEqual(['Alpha work']);
  });

  it('returns false without broadcasting when the manager cannot rename', async () => {
    const harness = createHarness();
    await harness.refresh();
    const handler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogRenameSession);

    const result = await handler(
      { sender: harness.sender },
      { sessionId: 'a1', title: 'Release notes' },
    );

    expect(result).toBe(false);
    expect(harness.sender.sent).toEqual([]);
  });

  it('archives and unarchives Sessions through IPC without changing membership', async () => {
    const harness = createHarness();
    await harness.refresh();
    const projectId = await createProject(harness, 'Acme');
    await requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogMoveSession)(
      { sender: harness.sender },
      { sessionId: 'a1', projectId },
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogFocusSession)({ sender: harness.sender }, 'a1');

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogArchiveSession)(
      { sender: harness.sender },
      'a1',
    );
    let snapshot = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.find((session) => session.id === 'a1')).toMatchObject({
      archived: true,
      projectId,
    });
    expect(harness.workers[0]?.sent.some((m) => m.type === 'stop')).toBe(true);

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogUnarchiveSession)(
      { sender: harness.sender },
      'a1',
    );
    snapshot = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(snapshot?.sessions.find((session) => session.id === 'a1')).toMatchObject({
      archived: false,
      projectId,
    });

    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogArchiveSession)(
      { sender: harness.foreignSender },
      'b1',
    );
    requireOn(harness.fakeIpc, IPC_CHANNELS.catalogUnarchiveSession)(
      { sender: harness.sender },
      '',
    );
    const after = parseCatalogSnapshot(
      requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogGet)({ sender: harness.sender }),
    );
    expect(after?.sessions.find((session) => session.id === 'b1')?.archived).toBe(false);
  });

  it('suggests Project Branches and inspects/sets Project Directories over IPC with origin guards', async () => {
    const harness = createHarness();
    writeFileSync(
      harness.statePath,
      JSON.stringify({
        catalog: {
          version: 3,
          projects: [{ id: 'p_legacy', name: 'Acme', notes: '', archived: false }],
          sessions: [],
        },
      }),
    );
    await harness.refresh();
    const projectId = 'p_legacy';

    const suggestHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogSuggestProjectBranch);
    const suggest = parseSuggestedProjectBranch(
      await suggestHandler({ sender: harness.sender }, {}),
    );
    expect(suggest).toMatch(/^feat\/[a-z]+-[a-z]+-[a-z]+$/);
    expect(await suggestHandler({ sender: harness.foreignSender }, {})).toBeNull();
    expect(await suggestHandler({ sender: harness.sender }, { directory: '' })).toBeNull();

    const inspectHandler = requireHandle(
      harness.fakeIpc,
      IPC_CHANNELS.catalogInspectProjectDirectory,
    );
    const inspected = parseProjectDirectoryInspection(
      await inspectHandler({ sender: harness.sender }, { directory: '/work/acme' }),
    );
    expect(inspected).toEqual({ ok: true, directory: '/work/acme', repos: [] });
    expect(
      parseProjectDirectoryInspection(await inspectHandler({ sender: harness.sender }, {})),
    ).toEqual({ ok: false, error: 'Choose an existing directory.' });
    expect(
      await inspectHandler({ sender: harness.foreignSender }, { directory: '/work/acme' }),
    ).toEqual({ ok: false, error: 'Choose an existing directory.' });

    const setHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogSetProjectDirectory);
    const result = parseCreateProjectResult(
      await setHandler({ sender: harness.sender }, { projectId, directory: '/work/acme' }),
    );
    expect(result).toMatchObject({
      ok: true,
      project: { id: projectId, directory: '/work/acme' },
    });
    if (result?.ok === true) {
      expect(result.project.branch).toMatch(/^feat\/[a-z]+-[a-z]+-[a-z]+$/);
    }
    expect(
      await setHandler({ sender: harness.foreignSender }, { projectId, directory: '/work/acme' }),
    ).toBeNull();
    expect(await setHandler({ sender: harness.sender }, { projectId, directory: '' })).toBeNull();

    const snapshot = readAppState(harness.statePath, () => undefined)?.catalog;
    expect(snapshot?.version).toBe(4);
    expect(snapshot?.projects[0]).toMatchObject({ directory: '/work/acme' });

    const reposHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.catalogProjectRepos);
    expect(await reposHandler({ sender: harness.sender }, { projectId: 'p_missing' })).toBeNull();
    expect(await reposHandler({ sender: harness.foreignSender }, { projectId })).toBeNull();
    expect(
      parseProjectReposSnapshot(await reposHandler({ sender: harness.sender }, { projectId: '' })),
    ).toBeNull();

    const openHandler = requireHandle(harness.fakeIpc, IPC_CHANNELS.projectOpenLink);
    expect(await openHandler({ sender: harness.sender }, 'javascript:alert(1)')).toEqual({
      ok: false,
      error: 'Invalid link.',
    });
    expect(
      await openHandler({ sender: harness.foreignSender }, 'https://github.com/acme/pr/1'),
    ).toEqual({
      ok: false,
      error: 'Invalid link.',
    });
  });
});
