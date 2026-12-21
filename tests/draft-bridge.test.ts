import { describe, expect, it } from 'vitest';
import type { BrowserWindow, IpcMain, OpenDialogOptions } from 'electron';

import { registerDraftBridge } from '../src/main/draft-bridge';
import { createFolderPicker } from '../src/main/folder-picker';
import type { FolderPicker } from '../src/main/folder-picker';
import type { DraftSendRequest, DraftSendResult } from '../src/shared/bridge';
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
    readonly pickFolder?: FolderPicker;
    readonly sendDraft?: (request: DraftSendRequest) => Promise<DraftSendResult>;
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
  const pickFolder: FolderPicker =
    options.pickFolder ??
    ((pickerWindow, defaultPath) => {
      pickerCalls.push({ window: pickerWindow, defaultPath });
      return Promise.resolve('/work/picked');
    });
  const draftRequests: DraftSendRequest[] = [];
  const manager = {
    sendDraft:
      options.sendDraft ??
      ((request: DraftSendRequest): Promise<DraftSendResult> => {
        draftRequests.push(request);
        return Promise.resolve({ ok: true, sessionId: 'new-1' });
      }),
  };
  registerDraftBridge(fakeIpc as unknown as IpcMain, () => window, manager, { pickFolder });
  const handler = (channel: string): EventListener => {
    const found = handlers.get(channel);
    if (found === undefined) {
      throw new Error(`no IPC handler registered for ${channel}`);
    }
    return found;
  };
  return { handler, sender, foreignSender, window, pickerCalls, draftRequests };
}

describe('Draft bridge folder picker', () => {
  it('opens the picker for the main window and returns the chosen directory', async () => {
    const harness = createHarness();

    const result = await harness.handler(IPC_CHANNELS.draftChooseFolder)(
      { sender: harness.sender },
      { defaultPath: '/work/alpha' },
    );

    expect(result).toBe('/work/picked');
    expect(harness.pickerCalls).toEqual([{ window: harness.window, defaultPath: '/work/alpha' }]);
  });

  it('guards cancel and reports no path', async () => {
    const harness = createHarness({ pickFolder: () => Promise.resolve(null) });

    expect(
      await harness.handler(IPC_CHANNELS.draftChooseFolder)({ sender: harness.sender }, {}),
    ).toBeNull();
    expect(
      await harness.handler(IPC_CHANNELS.draftChooseFolder)(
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
        await harness.handler(IPC_CHANNELS.draftChooseFolder)({ sender: harness.sender }, payload),
      ).toBeNull();
    }
    expect(
      await harness.handler(IPC_CHANNELS.draftChooseFolder)({ sender: harness.foreignSender }, {}),
    ).toBeNull();
    expect(harness.pickerCalls).toEqual([]);
  });

  it('returns null when the picker throws', async () => {
    const harness = createHarness({
      pickFolder: () => Promise.reject(new Error('dialog crashed')),
    });

    expect(
      await harness.handler(IPC_CHANNELS.draftChooseFolder)({ sender: harness.sender }, {}),
    ).toBeNull();
  });
});

describe('Draft bridge Send', () => {
  it('forwards a validated Draft to the Session Manager', async () => {
    const harness = createHarness();

    const result = await harness.handler(IPC_CHANNELS.draftSend)(
      { sender: harness.sender },
      { directory: ' /work/new ', prompt: '  Fix the tests  ' },
    );

    expect(result).toEqual({ ok: true, sessionId: 'new-1' });
    expect(harness.draftRequests).toEqual([{ directory: '/work/new', prompt: 'Fix the tests' }]);
  });

  it('rejects invalid payloads and foreign senders without creating a Session', async () => {
    const harness = createHarness();

    for (const payload of [
      null,
      undefined,
      'draft',
      [],
      { directory: '', prompt: 'Fix it' },
      { directory: '/work/new', prompt: '   \n ' },
      { directory: '/work/new' },
      { directory: 7, prompt: 'Fix it' },
    ]) {
      const result = (await harness.handler(IPC_CHANNELS.draftSend)(
        { sender: harness.sender },
        payload,
      )) as DraftSendResult;
      expect(result.ok).toBe(false);
    }
    const foreign = (await harness.handler(IPC_CHANNELS.draftSend)(
      { sender: harness.foreignSender },
      { directory: '/work/new', prompt: 'Fix it' },
    )) as DraftSendResult;
    expect(foreign.ok).toBe(false);
    expect(harness.draftRequests).toEqual([]);
  });

  it('surfaces manager failures as an unsuccessful Draft send', async () => {
    const harness = createHarness({
      sendDraft: () => Promise.resolve({ ok: false, error: 'Project directory is missing' }),
    });

    expect(
      await harness.handler(IPC_CHANNELS.draftSend)(
        { sender: harness.sender },
        { directory: '/work/gone', prompt: 'Fix it' },
      ),
    ).toEqual({ ok: false, error: 'Project directory is missing' });

    const throwing = createHarness({
      sendDraft: () => Promise.reject(new Error('manager exploded')),
    });
    const result = (await throwing.handler(IPC_CHANNELS.draftSend)(
      { sender: throwing.sender },
      { directory: '/work/new', prompt: 'Fix it' },
    )) as DraftSendResult;
    expect(result.ok).toBe(false);
  });
});

describe('native folder picker options', () => {
  it('opens a directory dialog at the current Draft directory when set', async () => {
    const calls: { readonly window: BrowserWindow | null; readonly options: OpenDialogOptions }[] =
      [];
    const picker = createFolderPicker((window, options) => {
      calls.push({ window, options });
      return Promise.resolve({ canceled: false, filePaths: ['/work/new'] });
    });
    const window = {} as unknown as BrowserWindow;

    await expect(picker(window, '/work/alpha')).resolves.toBe('/work/new');
    expect(calls).toEqual([
      {
        window,
        options: {
          title: 'Choose Project folder',
          properties: ['openDirectory'],
          defaultPath: '/work/alpha',
        },
      },
    ]);
  });

  it('returns null for cancel or an empty selection and omits an unset default path', async () => {
    const calls: OpenDialogOptions[] = [];
    const picker = createFolderPicker((_window, options) => {
      calls.push(options);
      return Promise.resolve({ canceled: true, filePaths: ['/work/ignored'] });
    });

    await expect(picker(null, null)).resolves.toBeNull();
    expect(calls[0]).toEqual({
      title: 'Choose Project folder',
      properties: ['openDirectory'],
    });

    const emptySelection = createFolderPicker(() =>
      Promise.resolve({ canceled: false, filePaths: [] }),
    );
    await expect(emptySelection(null, null)).resolves.toBeNull();
  });
});
