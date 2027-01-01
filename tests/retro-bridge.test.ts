import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerRetroBridge } from '../src/main/retro-bridge';
import type { RetroBridgeController } from '../src/main/retro-bridge';
import { EMPTY_RETRO_SNAPSHOT, IPC_CHANNELS, parseRetroSnapshot } from '../src/shared/bridge';
import type { RetroSnapshot, RetroSubmitResult } from '../src/shared/bridge';
import {
  RETRO_ADDITION_DESCRIPTION_MAX_LENGTH,
  RETRO_FIX_MAX_LENGTH,
  RETRO_REMARKS_MAX_LENGTH,
} from '../src/shared/retro';
import type { RetroAddition, RetroRecord } from '../src/shared/retro';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly handleHandlers: Map<string, EventListener>;
  readonly removedHandlers: string[];
  on(channel: string, listener: EventListener): void;
  handle(channel: string, listener: EventListener): void;
  removeHandler(channel: string): void;
}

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

function requireHandle(fakeIpc: FakeIpc, channel: string): EventListener {
  const listener = fakeIpc.handleHandlers.get(channel);
  if (listener === undefined) {
    throw new Error(`no IPC handler registered for ${channel}`);
  }
  return listener;
}

const pendingRecord: RetroRecord = {
  id: 'r-pending',
  status: 'Pending',
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
  ],
  createdAt: '2026-12-30T10:00:00.000Z',
};

const dismissedRecord: RetroRecord = {
  id: 'r-dismissed',
  status: 'Dismissed',
  items: [{ title: 'Drop dead copy', finding: 'An obsolete label is still exported.' }],
  createdAt: '2026-12-30T09:00:00.000Z',
  resolvedAt: '2026-12-30T09:05:00.000Z',
};

interface Harness {
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly snapshot: RetroSnapshot;
  readonly snapshotHandler: EventListener;
  readonly dismissHandler: EventListener;
  readonly redoHandler: EventListener;
  readonly snapshotRequests: string[];
  readonly dismissRequests: { readonly sessionId: string; readonly id: string }[];
  readonly redoRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly fixes: readonly string[];
    readonly remarks: string;
    readonly additions: readonly RetroAddition[];
  }[];
  readonly submitHandler: EventListener;
  readonly submitRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly fixes: readonly string[];
    readonly remarks: string;
  }[];
  readonly setSubmitResult: (value: RetroSubmitResult) => void;
  readonly emitChange: (snapshot: RetroSnapshot) => void;
  readonly changeListenerCount: () => number;
  readonly setDismissResult: (value: boolean) => void;
  readonly setRedoResult: (value: boolean) => void;
  readonly dispose: () => void;
  readonly removedHandlers: string[];
}

function createHarness(): Harness {
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const snapshot: RetroSnapshot = {
    sessionId: 's1',
    records: [pendingRecord, dismissedRecord],
  };
  const snapshotRequests: string[] = [];
  const dismissRequests: { readonly sessionId: string; readonly id: string }[] = [];
  const redoRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly fixes: readonly string[];
    readonly remarks: string;
    readonly additions: readonly RetroAddition[];
  }[] = [];
  const submitRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly fixes: readonly string[];
    readonly remarks: string;
  }[] = [];
  let dismissResult = true;
  let redoResult = true;
  let submitResult: RetroSubmitResult = { ok: true };
  const changeListeners = new Set<(snapshot: RetroSnapshot) => void>();
  const controller: RetroBridgeController = {
    getRetroSnapshot(sessionId) {
      snapshotRequests.push(sessionId);
      return snapshot;
    },
    dismissRetro(sessionId, id) {
      dismissRequests.push({ sessionId, id });
      return dismissResult;
    },
    redoRetro(sessionId, id, fixes, remarks, additions) {
      redoRequests.push({ sessionId, id, fixes, remarks, additions });
      return redoResult;
    },
    submitRetro(sessionId, id, fixes, remarks) {
      submitRequests.push({ sessionId, id, fixes, remarks });
      return submitResult;
    },
    onRetroChanged(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
  };
  const handleHandlers = new Map<string, EventListener>();
  const removedHandlers: string[] = [];
  const fakeIpc: FakeIpc = {
    handleHandlers,
    removedHandlers,
    on: () => undefined,
    handle(channel, listener) {
      handleHandlers.set(channel, listener);
    },
    removeHandler(channel) {
      removedHandlers.push(channel);
    },
  };
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const bridge = registerRetroBridge(fakeIpc as unknown as IpcMain, () => window, controller);
  return {
    sender,
    foreignSender,
    snapshot,
    snapshotHandler: requireHandle(fakeIpc, IPC_CHANNELS.retroSnapshot),
    dismissHandler: requireHandle(fakeIpc, IPC_CHANNELS.retroDismiss),
    redoHandler: requireHandle(fakeIpc, IPC_CHANNELS.retroRedo),
    submitHandler: requireHandle(fakeIpc, IPC_CHANNELS.retroSubmit),
    submitRequests,
    snapshotRequests,
    dismissRequests,
    redoRequests,
    emitChange(nextSnapshot) {
      for (const listener of [...changeListeners]) {
        listener(nextSnapshot);
      }
    },
    changeListenerCount: () => changeListeners.size,
    setDismissResult(value) {
      dismissResult = value;
    },
    setRedoResult(value) {
      redoResult = value;
    },
    setSubmitResult(value) {
      submitResult = value;
    },
    dispose() {
      bridge.dispose();
    },
    removedHandlers,
  };
}

describe('retro bridge', () => {
  it('rejects requests from any sender other than the main window', async () => {
    const harness = createHarness();
    const event = { sender: harness.foreignSender };

    expect(await harness.snapshotHandler(event, { sessionId: 's1' })).toEqual(EMPTY_RETRO_SNAPSHOT);
    expect(await harness.dismissHandler(event, { sessionId: 's1', id: 'r-pending' })).toBe(false);
    expect(
      await harness.redoHandler(event, {
        sessionId: 's1',
        id: 'r-pending',
        fixes: ['Ship it'],
        remarks: '',
        additions: [],
      }),
    ).toBe(false);

    expect(
      await harness.submitHandler(event, {
        sessionId: 's1',
        id: 'r-pending',
        fixes: ['Ship it'],
        remarks: '',
      }),
    ).toEqual({ ok: false, error: 'Refused an invalid Retro submit request.' });

    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.dismissRequests).toEqual([]);
    expect(harness.redoRequests).toEqual([]);
    expect(harness.submitRequests).toEqual([]);
  });

  it('returns safe defaults for invalid payloads without calling the controller', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };

    for (const payload of [undefined, null, 's1', [], {}, { sessionId: '' }, { sessionId: 7 }]) {
      expect(await harness.snapshotHandler(event, payload)).toEqual(EMPTY_RETRO_SNAPSHOT);
    }

    for (const payload of [
      undefined,
      null,
      'dismiss',
      [],
      {},
      { sessionId: 's1' },
      { sessionId: '', id: 'r-pending' },
      { sessionId: 's1', id: '' },
      { sessionId: 's1', id: 7 },
    ]) {
      expect(await harness.dismissHandler(event, payload)).toBe(false);
    }

    for (const payload of [
      undefined,
      null,
      'redo',
      [],
      {},
      { sessionId: 's1', id: 'r-pending' },
      { sessionId: 's1', id: 'r-pending', fixes: 'nope', remarks: '', additions: [] },
      { sessionId: 's1', id: 'r-pending', fixes: [7], remarks: '', additions: [] },
      { sessionId: 's1', id: 'r-pending', fixes: [], remarks: 7, additions: [] },
      { sessionId: 's1', id: 'r-pending', fixes: [], remarks: '', additions: 'nope' },
      { sessionId: 's1', id: 'r-pending', fixes: [], remarks: '', additions: [{ id: '' }] },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: ['x'.repeat(RETRO_FIX_MAX_LENGTH + 1)],
        remarks: '',
        additions: [],
      },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: [],
        remarks: 'x'.repeat(RETRO_REMARKS_MAX_LENGTH + 1),
        additions: [],
      },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: [],
        remarks: '',
        additions: [
          { id: 'addition-1', description: 'x'.repeat(RETRO_ADDITION_DESCRIPTION_MAX_LENGTH + 1) },
        ],
      },
      { sessionId: '', id: 'r-pending', fixes: [], remarks: '', additions: [] },
    ]) {
      expect(await harness.redoHandler(event, payload)).toBe(false);
    }

    for (const payload of [
      undefined,
      null,
      'submit',
      [],
      {},
      { sessionId: 's1', id: 'r-pending' },
      { sessionId: 's1', id: 'r-pending', fixes: 'nope', remarks: '' },
      { sessionId: 's1', id: 'r-pending', fixes: [7], remarks: '' },
      { sessionId: 's1', id: 'r-pending', fixes: [], remarks: 7 },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: ['x'.repeat(RETRO_FIX_MAX_LENGTH + 1)],
        remarks: '',
      },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: [],
        remarks: 'x'.repeat(RETRO_REMARKS_MAX_LENGTH + 1),
      },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: [],
        remarks: '',
        additions: [
          { id: 'addition-1', description: 'x'.repeat(RETRO_ADDITION_DESCRIPTION_MAX_LENGTH + 1) },
        ],
      },
      {
        sessionId: 's1',
        id: 'r-pending',
        fixes: [],
        remarks: '',
        additions: [{ id: 'addition-1', description: 'Check the rail' }],
      },
      { sessionId: '', id: 'r-pending', fixes: [], remarks: '' },
    ]) {
      expect(await harness.submitHandler(event, payload)).toEqual({
        ok: false,
        error: 'Refused an invalid Retro submit request.',
      });
    }

    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.dismissRequests).toEqual([]);
    expect(harness.redoRequests).toEqual([]);
    expect(harness.submitRequests).toEqual([]);
  });

  it('returns the controller snapshot for the main window', async () => {
    const harness = createHarness();

    const payload = await harness.snapshotHandler({ sender: harness.sender }, { sessionId: 's1' });

    expect(harness.snapshotRequests).toEqual(['s1']);
    expect(parseRetroSnapshot(payload)).toEqual(harness.snapshot);
  });

  it('forwards exact dismiss arguments and returns the controller boolean', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };
    const request = { sessionId: 's1', id: 'r-pending' };

    expect(await harness.dismissHandler(event, request)).toBe(true);
    expect(harness.dismissRequests).toEqual([request]);

    harness.setDismissResult(false);
    expect(await harness.dismissHandler(event, request)).toBe(false);
    expect(harness.dismissRequests).toEqual([request, request]);
  });

  it('forwards exact redo arguments and returns the controller boolean', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };
    const request = {
      sessionId: 's1',
      id: 'r-pending',
      fixes: ['Ship the seam', ''],
      remarks: 'Please redo',
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
    };

    expect(await harness.redoHandler(event, request)).toBe(true);
    expect(harness.redoRequests).toEqual([request]);

    harness.setRedoResult(false);
    expect(await harness.redoHandler(event, request)).toBe(false);
    expect(harness.redoRequests).toEqual([request, request]);
  });

  it('forwards exact submit arguments and returns the controller result', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };
    const request = {
      sessionId: 's1',
      id: 'r-pending',
      fixes: ['Ship the seam', ''],
      remarks: 'About to ship',
    };

    expect(await harness.submitHandler(event, request)).toEqual({ ok: true });
    expect(harness.submitRequests).toEqual([request]);

    harness.setSubmitResult({ ok: false, error: 'disk full' });
    expect(await harness.submitHandler(event, request)).toEqual({ ok: false, error: 'disk full' });
    expect(harness.submitRequests).toEqual([request, request]);
  });

  it('pushes controller changes to the main window and unsubscribes on dispose', () => {
    const harness = createHarness();

    harness.emitChange(harness.snapshot);

    expect(harness.sender.sent).toEqual([
      { channel: IPC_CHANNELS.retroChanged, payload: harness.snapshot },
    ]);
    expect(harness.foreignSender.sent).toEqual([]);
    expect(harness.changeListenerCount()).toBe(1);

    harness.dispose();

    expect(harness.changeListenerCount()).toBe(0);
    expect(harness.removedHandlers).toEqual(
      expect.arrayContaining([
        IPC_CHANNELS.retroSnapshot,
        IPC_CHANNELS.retroDismiss,
        IPC_CHANNELS.retroRedo,
        IPC_CHANNELS.retroSubmit,
      ]),
    );
    harness.sender.sent.length = 0;
    harness.emitChange(harness.snapshot);
    expect(harness.sender.sent).toEqual([]);
  });
});
