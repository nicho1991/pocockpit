import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EMPTY_CONVERSATION_SNAPSHOT, IPC_CHANNELS } from '../src/shared/bridge';
import type { ConversationSnapshot, PocockpitBridge } from '../src/shared/bridge';

const mocks = vi.hoisted(() => {
  const state: { exposedName: string; exposed: unknown } = {
    exposedName: '',
    exposed: null,
  };
  return {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
    send: vi.fn<(channel: string, ...args: unknown[]) => void>(),
    on: vi.fn<(channel: string, listener: (event: unknown, payload: unknown) => void) => void>(),
    removeListener:
      vi.fn<(channel: string, listener: (event: unknown, payload: unknown) => void) => void>(),
    state,
  };
});

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld(name: string, api: unknown): void {
      mocks.state.exposedName = name;
      mocks.state.exposed = api;
    },
  },
  ipcRenderer: {
    invoke: mocks.invoke,
    send: mocks.send,
    on: mocks.on,
    removeListener: mocks.removeListener,
  },
}));

import '../src/preload/index';

const bridge = mocks.state.exposed as PocockpitBridge;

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

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
  mocks.removeListener.mockReset();
});

describe('Conversation preload bridge', () => {
  it('exposes the bridge under the pocockpit name with the Conversation channels', () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    expect(IPC_CHANNELS.conversationSnapshot).toBe('conversation:snapshot');
    expect(IPC_CHANNELS.conversationChanged).toBe('conversation:changed');
    expect(IPC_CHANNELS.conversationSend).toBe('conversation:send');
  });

  it('fetches validated snapshots and rejects failures so the renderer can retry', async () => {
    mocks.invoke.mockResolvedValueOnce(snapshot);

    await expect(bridge.getConversationSnapshot('s1')).resolves.toEqual(snapshot);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.conversationSnapshot, {
      sessionId: 's1',
    });

    mocks.invoke.mockResolvedValueOnce({ sessionId: 's1', entries: [{ id: 'malformed' }] });
    await expect(bridge.getConversationSnapshot('s1')).rejects.toThrow(
      'Refused to accept an invalid Conversation snapshot',
    );

    mocks.invoke.mockResolvedValueOnce(EMPTY_CONVERSATION_SNAPSHOT);
    await expect(bridge.getConversationSnapshot('s1')).rejects.toThrow(
      'Refused to accept an invalid Conversation snapshot',
    );

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.getConversationSnapshot('s1')).rejects.toThrow('ipc failed');

    mocks.invoke.mockClear();
    await expect(bridge.getConversationSnapshot('')).rejects.toThrow(
      'Refused to send an invalid Conversation snapshot request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and sends Conversation messages, returning true only for a true payload', async () => {
    mocks.invoke.mockResolvedValueOnce(true);
    await expect(bridge.sendConversationMessage('s1', '  Hello  ')).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.conversationSend, {
      sessionId: 's1',
      text: 'Hello',
      mode: 'send',
    });

    mocks.invoke.mockResolvedValueOnce(true);
    await expect(bridge.sendConversationMessage('s1', 'Hello', 'steer')).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.conversationSend, {
      sessionId: 's1',
      text: 'Hello',
      mode: 'steer',
    });

    mocks.invoke.mockResolvedValueOnce(false);
    await expect(bridge.sendConversationMessage('s1', 'Hello', 'queue')).resolves.toBe(false);

    mocks.invoke.mockResolvedValueOnce('true');
    await expect(bridge.sendConversationMessage('s1', 'Hello')).resolves.toBe(false);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.sendConversationMessage('s1', 'Hello')).resolves.toBe(false);

    mocks.invoke.mockClear();
    await expect(bridge.sendConversationMessage('', 'Hello')).rejects.toThrow(
      'Refused to send an invalid Conversation message request',
    );
    await expect(bridge.sendConversationMessage('s1', '   ')).rejects.toThrow(
      'Refused to send an invalid Conversation message request',
    );
    await expect(bridge.sendConversationMessage('s1', 'x'.repeat(8001))).rejects.toThrow(
      'Refused to send an invalid Conversation message request',
    );
    await expect(bridge.sendConversationMessage('s1', 'Hello', 'other' as never)).rejects.toThrow(
      'Refused to send an invalid Conversation message request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('delivers validated change snapshots and drops malformed payloads', () => {
    const listener = vi.fn<(next: ConversationSnapshot) => void>();
    bridge.onConversationChanged(listener);

    expect(mocks.on).toHaveBeenCalledTimes(1);
    const channel = mocks.on.mock.calls[0]?.[0];
    const handler = mocks.on.mock.calls[0]?.[1];
    expect(channel).toBe(IPC_CHANNELS.conversationChanged);
    expect(handler).toBeTypeOf('function');
    if (handler === undefined) {
      throw new Error('no Conversation change listener registered');
    }

    handler({}, snapshot);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(snapshot);

    listener.mockClear();
    for (const payload of [
      null,
      undefined,
      {},
      { sessionId: 's1' },
      { sessionId: 's1', entries: 'nope' },
      { sessionId: 's1', entries: [{ id: 'malformed' }] },
    ]) {
      handler({}, payload);
    }
    expect(listener).not.toHaveBeenCalled();
  });
});
