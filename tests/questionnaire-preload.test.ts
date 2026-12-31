import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge, QuestionnaireSnapshot } from '../src/shared/bridge';
import type { QuestionnaireRecord } from '../src/shared/questionnaire';

const mocks = vi.hoisted(() => {
  const state: { exposedName: string; exposed: unknown } = {
    exposedName: '',
    exposed: null,
  };
  return {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
    send: vi.fn<(channel: string, ...args: unknown[]) => void>(),
    on: vi.fn<(channel: string, listener: (event: unknown, payload: unknown) => void) => void>(),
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
  },
}));

import '../src/preload/index';

const bridge = mocks.state.exposed as PocockpitBridge;

const pendingRecord: QuestionnaireRecord = {
  id: 'q-1',
  status: 'Pending',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
  createdAt: '2026-12-30T10:00:00.000Z',
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Questionnaire preload bridge', () => {
  it('exposes the bridge under the pocockpit name with the Questionnaire channels', () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    expect(IPC_CHANNELS.questionnaireSnapshot).toBe('questionnaire:snapshot');
    expect(IPC_CHANNELS.questionnaireChanged).toBe('questionnaire:changed');
    expect(IPC_CHANNELS.questionnaireSubmit).toBe('questionnaire:submit');
    expect(IPC_CHANNELS.questionnaireDismiss).toBe('questionnaire:dismiss');
  });

  it('fetches validated snapshots and falls back to an empty Session snapshot', async () => {
    const snapshot: QuestionnaireSnapshot = { sessionId: 's1', records: [pendingRecord] };
    mocks.invoke.mockResolvedValueOnce(snapshot);

    await expect(bridge.getQuestionnaireSnapshot('s1')).resolves.toEqual(snapshot);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.questionnaireSnapshot, {
      sessionId: 's1',
    });

    mocks.invoke.mockResolvedValueOnce({
      sessionId: 's1',
      records: [{ id: 'malformed' }],
    });
    await expect(bridge.getQuestionnaireSnapshot('s1')).resolves.toEqual({
      sessionId: 's1',
      records: [],
    });
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.questionnaireSnapshot, {
      sessionId: 's1',
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.getQuestionnaireSnapshot('s1')).resolves.toEqual({
      sessionId: 's1',
      records: [],
    });

    mocks.invoke.mockClear();
    await expect(bridge.getQuestionnaireSnapshot('')).rejects.toThrow(
      'Refused to send an invalid Questionnaire snapshot request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and submits Questionnaires, returning true only for a true payload', async () => {
    mocks.invoke.mockResolvedValueOnce(true);
    await expect(
      bridge.submitQuestionnaire('s1', 'q-1', ['PostgreSQL', ''], 'Ready'),
    ).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.questionnaireSubmit, {
      sessionId: 's1',
      id: 'q-1',
      answers: ['PostgreSQL', ''],
      remarks: 'Ready',
    });

    mocks.invoke.mockResolvedValueOnce(false);
    await expect(bridge.submitQuestionnaire('s1', 'q-1', [], '')).resolves.toBe(false);

    mocks.invoke.mockResolvedValueOnce('true');
    await expect(bridge.submitQuestionnaire('s1', 'q-1', [], '')).resolves.toBe(false);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.submitQuestionnaire('s1', 'q-1', [], '')).resolves.toBe(false);

    mocks.invoke.mockClear();
    await expect(bridge.submitQuestionnaire('', 'q-1', [], '')).rejects.toThrow(
      'Refused to send an invalid Questionnaire submit request',
    );
    await expect(bridge.submitQuestionnaire('s1', '', [], '')).rejects.toThrow(
      'Refused to send an invalid Questionnaire submit request',
    );
    await expect(
      bridge.submitQuestionnaire('s1', 'q-1', Array<string>(21).fill('a'), ''),
    ).rejects.toThrow('Refused to send an invalid Questionnaire submit request');
    await expect(bridge.submitQuestionnaire('s1', 'q-1', ['a'], 'r'.repeat(20001))).rejects.toThrow(
      'Refused to send an invalid Questionnaire submit request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and dismisses Questionnaires, returning true only for a true payload', async () => {
    mocks.invoke.mockResolvedValueOnce(true);
    await expect(bridge.dismissQuestionnaire('s1', 'q-1')).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.questionnaireDismiss, {
      sessionId: 's1',
      id: 'q-1',
    });

    mocks.invoke.mockResolvedValueOnce(false);
    await expect(bridge.dismissQuestionnaire('s1', 'q-1')).resolves.toBe(false);

    mocks.invoke.mockResolvedValueOnce(1);
    await expect(bridge.dismissQuestionnaire('s1', 'q-1')).resolves.toBe(false);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.dismissQuestionnaire('s1', 'q-1')).resolves.toBe(false);

    mocks.invoke.mockClear();
    await expect(bridge.dismissQuestionnaire('', 'q-1')).rejects.toThrow(
      'Refused to send an invalid Questionnaire dismiss request',
    );
    await expect(bridge.dismissQuestionnaire('s1', '')).rejects.toThrow(
      'Refused to send an invalid Questionnaire dismiss request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('delivers validated change snapshots and drops malformed payloads', () => {
    const listener = vi.fn<(snapshot: QuestionnaireSnapshot) => void>();
    bridge.onQuestionnaireChanged(listener);

    expect(mocks.on).toHaveBeenCalledTimes(1);
    const channel = mocks.on.mock.calls[0]?.[0];
    const handler = mocks.on.mock.calls[0]?.[1];
    expect(channel).toBe(IPC_CHANNELS.questionnaireChanged);
    expect(handler).toBeTypeOf('function');
    if (handler === undefined) {
      throw new Error('no Questionnaire change listener registered');
    }

    const snapshot: QuestionnaireSnapshot = { sessionId: 's1', records: [pendingRecord] };
    handler({}, snapshot);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(snapshot);

    listener.mockClear();
    for (const payload of [
      null,
      undefined,
      {},
      { sessionId: '', records: [] },
      { sessionId: 's1', records: 'nope' },
      { sessionId: 's1', records: [{ id: 'malformed' }] },
    ]) {
      handler({}, payload);
    }
    expect(listener).not.toHaveBeenCalled();
  });
});
