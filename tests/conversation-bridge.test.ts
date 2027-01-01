import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerConversationBridge } from '../src/main/conversation-bridge';
import type { ConversationBridgeController } from '../src/main/conversation-bridge';
import {
  EMPTY_CONVERSATION_SNAPSHOT,
  IPC_CHANNELS,
  parseConversationSnapshot,
} from '../src/shared/bridge';
import type { ConversationSendMode, ConversationSnapshot } from '../src/shared/bridge';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly onHandlers: Map<string, EventListener>;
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

const snapshot: ConversationSnapshot = {
  sessionId: 's1',
  entries: [
    {
      id: 'm-1',
      kind: 'agentMessage',
      text: 'Working on it.',
      createdAt: '2026-12-30T10:00:00.000Z',
    },
  ],
  pendingQuestionnaire: null,
  pendingRetro: null,
  meter: {
    contextTokens: 38200,
    contextWindow: 200000,
    contextPercent: 19.1,
    sessionTokens: 1234,
  },
  working: true,
  legacyTurns: [],
  legacy: false,
};

interface Harness {
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly snapshot: ConversationSnapshot;
  readonly snapshotHandler: EventListener;
  readonly sendHandler: EventListener;
  readonly snapshotRequests: string[];
  readonly sendRequests: {
    readonly sessionId: string;
    readonly text: string;
    readonly mode: ConversationSendMode;
  }[];
  readonly emitChange: (nextSnapshot: ConversationSnapshot) => void;
  readonly changeListenerCount: () => number;
  readonly setSendResult: (value: boolean) => void;
  readonly setSnapshotResult: (value: ConversationSnapshot | Promise<ConversationSnapshot>) => void;
  readonly dispose: () => void;
  readonly removedHandlers: string[];
}

function createHarness(): Harness {
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const snapshotRequests: string[] = [];
  const sendRequests: {
    readonly sessionId: string;
    readonly text: string;
    readonly mode: ConversationSendMode;
  }[] = [];
  let sendResult = true;
  let snapshotResult: ConversationSnapshot | Promise<ConversationSnapshot> = snapshot;
  const changeListeners = new Set<(nextSnapshot: ConversationSnapshot) => void>();
  const controller: ConversationBridgeController = {
    getConversationSnapshot(sessionId) {
      snapshotRequests.push(sessionId);
      return snapshotResult;
    },
    sendConversationMessage(sessionId, text, mode) {
      sendRequests.push({ sessionId, text, mode });
      return sendResult;
    },
    onConversationChanged(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },
  };
  const onHandlers = new Map<string, EventListener>();
  const handleHandlers = new Map<string, EventListener>();
  const removedHandlers: string[] = [];
  const fakeIpc: FakeIpc = {
    onHandlers,
    handleHandlers,
    removedHandlers,
    on(channel, listener) {
      onHandlers.set(channel, listener);
    },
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
  const bridge = registerConversationBridge(
    fakeIpc as unknown as IpcMain,
    () => window,
    controller,
  );
  return {
    sender,
    foreignSender,
    snapshot,
    snapshotHandler: requireHandle(fakeIpc, IPC_CHANNELS.conversationSnapshot),
    sendHandler: requireHandle(fakeIpc, IPC_CHANNELS.conversationSend),
    snapshotRequests,
    sendRequests,
    emitChange(nextSnapshot) {
      for (const listener of [...changeListeners]) {
        listener(nextSnapshot);
      }
    },
    changeListenerCount: () => changeListeners.size,
    setSendResult(value) {
      sendResult = value;
    },
    setSnapshotResult(value) {
      snapshotResult = value;
    },
    dispose() {
      bridge.dispose();
    },
    removedHandlers,
  };
}

describe('Conversation bridge', () => {
  it('rejects requests from any sender other than the main window', async () => {
    const harness = createHarness();
    const event = { sender: harness.foreignSender };

    expect(await harness.snapshotHandler(event, { sessionId: 's1' })).toEqual(
      EMPTY_CONVERSATION_SNAPSHOT,
    );
    expect(await harness.sendHandler(event, { sessionId: 's1', text: 'Hello', mode: 'send' })).toBe(
      false,
    );
    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.sendRequests).toEqual([]);
  });

  it('returns safe defaults for invalid payloads without calling the controller', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };

    for (const payload of [undefined, null, 's1', [], {}, { sessionId: '' }, { sessionId: 7 }]) {
      expect(await harness.snapshotHandler(event, payload)).toEqual(EMPTY_CONVERSATION_SNAPSHOT);
    }

    const validSend = { sessionId: 's1', text: 'Hello', mode: 'send' };
    for (const payload of [
      undefined,
      null,
      'send',
      [],
      {},
      { ...validSend, sessionId: '' },
      { ...validSend, text: '   ' },
      { ...validSend, text: 7 },
      { ...validSend, text: 'x'.repeat(8001) },
      { ...validSend, mode: 'other' },
      { sessionId: 's1', text: 'Hello' },
    ]) {
      expect(await harness.sendHandler(event, payload)).toBe(false);
    }

    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.sendRequests).toEqual([]);
  });

  it('returns the controller snapshot, awaiting async controllers', async () => {
    const harness = createHarness();

    const payload = await harness.snapshotHandler({ sender: harness.sender }, { sessionId: 's1' });
    expect(harness.snapshotRequests).toEqual(['s1']);
    expect(parseConversationSnapshot(payload)).toEqual(harness.snapshot);

    harness.setSnapshotResult(Promise.resolve({ ...harness.snapshot, working: false }));
    const asyncPayload = await harness.snapshotHandler(
      { sender: harness.sender },
      { sessionId: 's1' },
    );
    expect(parseConversationSnapshot(asyncPayload)).toEqual({
      ...harness.snapshot,
      working: false,
    });
    expect(harness.snapshotRequests).toEqual(['s1', 's1']);
  });

  it('forwards exact send arguments including trimmed text and mode, returning the controller boolean', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };

    expect(
      await harness.sendHandler(event, { sessionId: 's1', text: '  Hello  ', mode: 'queue' }),
    ).toBe(true);
    expect(harness.sendRequests).toEqual([{ sessionId: 's1', text: 'Hello', mode: 'queue' }]);

    harness.setSendResult(false);
    expect(
      await harness.sendHandler(event, { sessionId: 's1', text: 'Hello', mode: 'steer' }),
    ).toBe(false);
    expect(harness.sendRequests).toEqual([
      { sessionId: 's1', text: 'Hello', mode: 'queue' },
      { sessionId: 's1', text: 'Hello', mode: 'steer' },
    ]);
  });

  it('pushes controller changes to the main window and unsubscribes on dispose', () => {
    const harness = createHarness();

    harness.emitChange(harness.snapshot);

    expect(harness.sender.sent).toEqual([
      { channel: IPC_CHANNELS.conversationChanged, payload: harness.snapshot },
    ]);
    expect(harness.foreignSender.sent).toEqual([]);
    expect(harness.changeListenerCount()).toBe(1);

    harness.dispose();

    expect(harness.changeListenerCount()).toBe(0);
    expect(harness.removedHandlers).toEqual(
      expect.arrayContaining([IPC_CHANNELS.conversationSnapshot, IPC_CHANNELS.conversationSend]),
    );
    harness.sender.sent.length = 0;
    harness.emitChange(harness.snapshot);
    expect(harness.sender.sent).toEqual([]);
  });
});
