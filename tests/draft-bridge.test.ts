import { describe, expect, it } from 'vitest';
import type { BrowserWindow, IpcMain, OpenDialogOptions } from 'electron';

import { registerDraftBridge } from '../src/main/draft-bridge';
import { createWorkingDirectoryPicker } from '../src/main/project-picker';
import type { WorkingDirectoryPicker } from '../src/main/project-picker';
import type { DraftCommand, DraftSendRequest, DraftSendResult } from '../src/shared/bridge';
import type { DraftSandboxStartRequest, SandboxStartResult } from '../src/shared/bridge';
import { IPC_CHANNELS } from '../src/shared/bridge';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly handlers: Map<string, EventListener>;
  on(channel: string, listener: EventListener): void;
  handle(channel: string, listener: EventListener): void;
}

function createFakeWebContents(): FakeWebContents {
  return {
    sent: [],
    send(channel, ...args) {
      this.sent.push({ channel, payload: args[0] });
    },
    isDestroyed: () => false,
  };
}

function createHarness(
  options: {
    readonly pickWorkingDirectory?: WorkingDirectoryPicker;
    readonly prepareDraft?: (workingDirectory: string | null) => Promise<readonly DraftCommand[]>;
    readonly sendDraft?: (request: DraftSendRequest) => Promise<DraftSendResult>;
    readonly draftSandboxes?: {
      start(request: DraftSandboxStartRequest): SandboxStartResult;
      retry(draftId: string): SandboxStartResult;
      drop(draftId: string): boolean;
    };
  } = {},
) {
  const handlers = new Map<string, EventListener>();
  const fakeIpc: FakeIpc = {
    handlers,
    on(channel, listener) {
      handlers.set(channel, listener);
    },
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
  };
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const pickerCalls: {
    readonly window: BrowserWindow | null;
    readonly defaultPath: string | null;
  }[] = [];
  const pickWorkingDirectory: WorkingDirectoryPicker =
    options.pickWorkingDirectory ??
    ((pickerWindow, defaultPath) => {
      pickerCalls.push({ window: pickerWindow, defaultPath });
      return Promise.resolve('/work/picked');
    });
  const draftRequests: DraftSendRequest[] = [];
  const prepareRequests: (string | null)[] = [];
  const manager = {
    prepareDraft:
      options.prepareDraft ??
      ((workingDirectory: string | null): Promise<readonly DraftCommand[]> => {
        prepareRequests.push(workingDirectory);
        return Promise.resolve(
          workingDirectory === null ? [] : [{ name: 'model', description: 'Model' }],
        );
      }),
    sendDraft:
      options.sendDraft ??
      ((request: DraftSendRequest): Promise<DraftSendResult> => {
        draftRequests.push(request);
        return Promise.resolve({ ok: true, sessionId: 'new-1' });
      }),
  };
  registerDraftBridge(fakeIpc as unknown as IpcMain, () => window, manager, {
    pickWorkingDirectory: pickWorkingDirectory,
    ...(options.draftSandboxes !== undefined ? { draftSandboxes: options.draftSandboxes } : {}),
  });
  const handler = (channel: string): EventListener => {
    const found = handlers.get(channel);
    if (found === undefined) {
      throw new Error(`no IPC handler registered for ${channel}`);
    }
    return found;
  };
  return { handler, sender, foreignSender, window, pickerCalls, draftRequests, prepareRequests };
}

describe('Draft bridge Working Directory picker', () => {
  it('opens the picker for the main window and returns the chosen directory', async () => {
    const harness = createHarness();

    const result = await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
      { sender: harness.sender },
      { defaultPath: '/work/alpha' },
    );

    expect(result).toBe('/work/picked');
    expect(harness.pickerCalls).toEqual([{ window: harness.window, defaultPath: '/work/alpha' }]);
  });

  it('guards cancel and reports no path', async () => {
    const harness = createHarness({ pickWorkingDirectory: () => Promise.resolve(null) });

    expect(
      await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
        { sender: harness.sender },
        {},
      ),
    ).toBeNull();
    expect(
      await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
        { sender: harness.sender },
        // A fake picker may return malformed values; treat them as cancel.
        undefined,
      ),
    ).toBeNull();
  });

  it('rejects invalid picker payloads and foreign senders without opening the dialog', async () => {
    const harness = createHarness();

    for (const payload of [
      null,
      'path',
      [],
      { defaultPath: '' },
      { defaultPath: 42 },
      { defaultPath: null },
    ]) {
      expect(
        await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
          { sender: harness.sender },
          payload,
        ),
      ).toBeNull();
    }
    expect(
      await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
        { sender: harness.foreignSender },
        {},
      ),
    ).toBeNull();
    expect(harness.pickerCalls).toEqual([]);
  });

  it('returns null when the picker throws', async () => {
    const harness = createHarness({
      pickWorkingDirectory: () => Promise.reject(new Error('dialog crashed')),
    });

    expect(
      await harness.handler(IPC_CHANNELS.draftChooseWorkingDirectory)(
        { sender: harness.sender },
        {},
      ),
    ).toBeNull();
  });
});

describe('Draft bridge Prepare', () => {
  it('forwards a validated Working Directory or null to the Session Manager', async () => {
    const harness = createHarness();

    await expect(
      harness.handler(IPC_CHANNELS.draftPrepare)(
        { sender: harness.sender },
        { workingDirectory: ' /work/new// ', targetProjectId: 'p_alpha' },
      ),
    ).resolves.toEqual([{ name: 'model', description: 'Model' }]);
    await expect(
      harness.handler(IPC_CHANNELS.draftPrepare)(
        { sender: harness.sender },
        { workingDirectory: null },
      ),
    ).resolves.toEqual([]);

    expect(harness.prepareRequests).toEqual(['/work/new', null]);
  });

  it('rejects invalid payloads and foreign senders without preparing', async () => {
    const harness = createHarness();

    for (const payload of [
      undefined,
      7,
      true,
      [],
      {},
      ' /work/new// ',
      { workingDirectory: 7 },
      { workingDirectory: '/work/new', targetProjectId: 7 },
    ]) {
      await expect(
        harness.handler(IPC_CHANNELS.draftPrepare)({ sender: harness.sender }, payload),
      ).resolves.toEqual([]);
    }
    await expect(
      harness.handler(IPC_CHANNELS.draftPrepare)(
        { sender: harness.foreignSender },
        { workingDirectory: '/work/new' },
      ),
    ).resolves.toEqual([]);
    expect(harness.prepareRequests).toEqual([]);
  });

  it('returns an empty list when the Session Manager throws', async () => {
    const harness = createHarness({
      prepareDraft: () => Promise.reject(new Error('worker failed')),
    });

    await expect(
      harness.handler(IPC_CHANNELS.draftPrepare)(
        { sender: harness.sender },
        { workingDirectory: '/work/new' },
      ),
    ).resolves.toEqual([]);
  });
});

describe('Draft bridge Send', () => {
  it('forwards a validated Draft with Working Directory and target Project to the Session Manager', async () => {
    const harness = createHarness();

    const result = await harness.handler(IPC_CHANNELS.draftSend)(
      { sender: harness.sender },
      {
        workingDirectory: ' /work/new ',
        prompt: '  Fix the tests  ',
        targetProjectId: 'p_alpha',
      },
    );

    expect(result).toEqual({ ok: true, sessionId: 'new-1' });
    expect(harness.draftRequests).toEqual([
      { workingDirectory: '/work/new', prompt: 'Fix the tests', targetProjectId: 'p_alpha' },
    ]);
  });

  it('rejects invalid payloads and foreign senders without creating a Session', async () => {
    const harness = createHarness();

    for (const payload of [
      null,
      undefined,
      'draft',
      [],
      { workingDirectory: '', prompt: 'Fix it' },
      { workingDirectory: '/work/new', prompt: '   \n ' },
      { workingDirectory: '/work/new' },
      { workingDirectory: 7, prompt: 'Fix it' },
      { workingDirectory: '/work/new', prompt: 'Fix it', targetProjectId: 7 },
      { directory: '/work/new', prompt: 'Fix it' },
    ]) {
      const result = (await harness.handler(IPC_CHANNELS.draftSend)(
        { sender: harness.sender },
        payload,
      )) as DraftSendResult;
      expect(result.ok).toBe(false);
    }
    const foreign = (await harness.handler(IPC_CHANNELS.draftSend)(
      { sender: harness.foreignSender },
      { workingDirectory: '/work/new', prompt: 'Fix it' },
    )) as DraftSendResult;
    expect(foreign.ok).toBe(false);
    expect(harness.draftRequests).toEqual([]);
  });

  it('surfaces manager failures as an unsuccessful Draft send', async () => {
    const harness = createHarness({
      sendDraft: () => Promise.resolve({ ok: false, error: 'Working Directory is missing' }),
    });

    expect(
      await harness.handler(IPC_CHANNELS.draftSend)(
        { sender: harness.sender },
        { workingDirectory: '/work/gone', prompt: 'Fix it' },
      ),
    ).toEqual({ ok: false, error: 'Working Directory is missing' });

    const throwing = createHarness({
      sendDraft: () => Promise.reject(new Error('manager exploded')),
    });
    const result = (await throwing.handler(IPC_CHANNELS.draftSend)(
      { sender: throwing.sender },
      { workingDirectory: '/work/new', prompt: 'Fix it' },
    )) as DraftSendResult;
    expect(result.ok).toBe(false);
  });
});

describe('native Working Directory picker options', () => {
  it('opens a directory dialog at the current Draft Working Directory when set', async () => {
    const calls: { readonly window: BrowserWindow | null; readonly options: OpenDialogOptions }[] =
      [];
    const picker = createWorkingDirectoryPicker((window, options) => {
      calls.push({ window, options });
      return Promise.resolve({ canceled: false, filePaths: ['/work/new'] });
    });
    const window = {} as unknown as BrowserWindow;

    await expect(picker(window, '/work/alpha')).resolves.toBe('/work/new');
    expect(calls).toEqual([
      {
        window,
        options: {
          title: 'Choose Working Directory',
          properties: ['openDirectory'],
          defaultPath: '/work/alpha',
        },
      },
    ]);
  });

  it('returns null for cancel or an empty selection and omits an unset default path', async () => {
    const calls: OpenDialogOptions[] = [];
    const picker = createWorkingDirectoryPicker((_window, options) => {
      calls.push(options);
      return Promise.resolve({ canceled: true, filePaths: ['/work/ignored'] });
    });

    await expect(picker(null, null)).resolves.toBeNull();
    expect(calls[0]).toEqual({
      title: 'Choose Working Directory',
      properties: ['openDirectory'],
    });

    const emptySelection = createWorkingDirectoryPicker(() =>
      Promise.resolve({ canceled: false, filePaths: [] }),
    );
    await expect(emptySelection(null, null)).resolves.toBeNull();
  });
});

describe('Draft bridge Sandbox control', () => {
  function sandboxHarness() {
    const calls: string[] = [];
    const result = { ok: true as const, sandboxName: 'demo-aaaaaa' };
    return {
      calls,
      harness: createHarness({
        draftSandboxes: {
          start: (request) => {
            calls.push(`start:${request.draftId}:${request.workingDirectory ?? 'null'}`);
            return result;
          },
          retry: (draftId) => {
            calls.push(`retry:${draftId}`);
            return result;
          },
          drop: (draftId) => {
            calls.push(`drop:${draftId}`);
            return true;
          },
        },
      }),
    };
  }

  it('forwards validated start, retry and drop requests to the Draft Sandbox control', async () => {
    const { calls, harness } = sandboxHarness();

    await expect(
      harness.handler(IPC_CHANNELS.draftSandboxStart)(
        { sender: harness.sender },
        { draftId: 'draft-1', workingDirectory: '/work/alpha' },
      ),
    ).resolves.toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    await expect(
      harness.handler(IPC_CHANNELS.draftSandboxRetry)(
        { sender: harness.sender },
        { draftId: 'draft-1' },
      ),
    ).resolves.toEqual({ ok: true, sandboxName: 'demo-aaaaaa' });
    expect(
      harness.handler(IPC_CHANNELS.draftSandboxDrop)(
        { sender: harness.sender },
        { draftId: 'draft-1' },
      ),
    ).toBe(true);
    expect(calls).toEqual(['start:draft-1:/work/alpha', 'retry:draft-1', 'drop:draft-1']);
  });

  it('rejects invalid payloads and foreign senders without touching the coordinator', async () => {
    const { calls, harness } = sandboxHarness();

    for (const payload of [
      null,
      {},
      { draftId: '' },
      { draftId: 'draft-1', workingDirectory: 7 },
    ]) {
      await expect(
        harness.handler(IPC_CHANNELS.draftSandboxStart)({ sender: harness.sender }, payload),
      ).resolves.toEqual({ ok: false, error: 'The Sandbox request was rejected.' });
    }
    await expect(
      harness.handler(IPC_CHANNELS.draftSandboxStart)(
        { sender: harness.foreignSender },
        { draftId: 'draft-1', workingDirectory: '/work/alpha' },
      ),
    ).resolves.toEqual({ ok: false, error: 'The Sandbox request was rejected.' });
    await expect(
      harness.handler(IPC_CHANNELS.draftSandboxRetry)({ sender: harness.sender }, { draftId: 7 }),
    ).resolves.toEqual({ ok: false, error: 'The Sandbox request was rejected.' });
    expect(
      harness.handler(IPC_CHANNELS.draftSandboxDrop)({ sender: harness.sender }, { draftId: '' }),
    ).toBe(false);
    expect(
      harness.handler(IPC_CHANNELS.draftSandboxDrop)(
        { sender: harness.foreignSender },
        { draftId: 'draft-1' },
      ),
    ).toBe(false);
    expect(calls).toEqual([]);
  });
});
