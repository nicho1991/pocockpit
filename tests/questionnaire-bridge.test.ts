import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerQuestionnaireBridge } from '../src/main/questionnaire-bridge';
import type { QuestionnaireBridgeController } from '../src/main/questionnaire-bridge';
import {
  EMPTY_QUESTIONNAIRE_SNAPSHOT,
  IPC_CHANNELS,
  parseQuestionnaireSnapshot,
} from '../src/shared/bridge';
import type { QuestionnaireSnapshot } from '../src/shared/bridge';
import type { QuestionnaireRecord } from '../src/shared/questionnaire';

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

const pendingRecord: QuestionnaireRecord = {
  id: 'q-pending',
  status: 'Pending',
  questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
  createdAt: '2026-12-30T10:00:00.000Z',
};

const answeredRecord: QuestionnaireRecord = {
  id: 'q-answered',
  status: 'Answered',
  questions: [
    { prompt: 'First?', answer: 'A' },
    { prompt: 'Second?', answer: '' },
  ],
  createdAt: '2026-12-30T09:00:00.000Z',
  resolvedAt: '2026-12-30T09:05:00.000Z',
};

interface Harness {
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly snapshot: QuestionnaireSnapshot;
  readonly snapshotHandler: EventListener;
  readonly submitHandler: EventListener;
  readonly dismissHandler: EventListener;
  readonly snapshotRequests: string[];
  readonly submitRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly answers: readonly string[];
    readonly remarks: string;
  }[];
  readonly dismissRequests: { readonly sessionId: string; readonly id: string }[];
  readonly emitChange: (snapshot: QuestionnaireSnapshot) => void;
  readonly changeListenerCount: () => number;
  readonly setSubmitResult: (value: boolean) => void;
  readonly setDismissResult: (value: boolean) => void;
  readonly dispose: () => void;
  readonly removedHandlers: string[];
}

function createHarness(): Harness {
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const snapshot: QuestionnaireSnapshot = {
    sessionId: 's1',
    records: [pendingRecord, answeredRecord],
  };
  const snapshotRequests: string[] = [];
  const submitRequests: {
    readonly sessionId: string;
    readonly id: string;
    readonly answers: readonly string[];
    readonly remarks: string;
  }[] = [];
  const dismissRequests: { readonly sessionId: string; readonly id: string }[] = [];
  let submitResult = true;
  let dismissResult = true;
  const changeListeners = new Set<(snapshot: QuestionnaireSnapshot) => void>();
  const controller: QuestionnaireBridgeController = {
    getQuestionnaireSnapshot(sessionId) {
      snapshotRequests.push(sessionId);
      return snapshot;
    },
    submitQuestionnaire(sessionId, id, answers, remarks) {
      submitRequests.push({ sessionId, id, answers, remarks });
      return submitResult;
    },
    dismissQuestionnaire(sessionId, id) {
      dismissRequests.push({ sessionId, id });
      return dismissResult;
    },
    onQuestionnaireChanged(listener) {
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
  const bridge = registerQuestionnaireBridge(
    fakeIpc as unknown as IpcMain,
    () => window,
    controller,
  );
  return {
    sender,
    foreignSender,
    snapshot,
    snapshotHandler: requireHandle(fakeIpc, IPC_CHANNELS.questionnaireSnapshot),
    submitHandler: requireHandle(fakeIpc, IPC_CHANNELS.questionnaireSubmit),
    dismissHandler: requireHandle(fakeIpc, IPC_CHANNELS.questionnaireDismiss),
    snapshotRequests,
    submitRequests,
    dismissRequests,
    emitChange(nextSnapshot) {
      for (const listener of [...changeListeners]) {
        listener(nextSnapshot);
      }
    },
    changeListenerCount: () => changeListeners.size,
    setSubmitResult(value) {
      submitResult = value;
    },
    setDismissResult(value) {
      dismissResult = value;
    },
    dispose() {
      bridge.dispose();
    },
    removedHandlers,
  };
}

describe('questionnaire bridge', () => {
  it('rejects requests from any sender other than the main window', async () => {
    const harness = createHarness();
    const event = { sender: harness.foreignSender };

    expect(await harness.snapshotHandler(event, { sessionId: 's1' })).toEqual(
      EMPTY_QUESTIONNAIRE_SNAPSHOT,
    );
    expect(
      await harness.submitHandler(event, {
        sessionId: 's1',
        id: 'q-pending',
        answers: ['A', ''],
        remarks: '',
      }),
    ).toBe(false);
    expect(await harness.dismissHandler(event, { sessionId: 's1', id: 'q-pending' })).toBe(false);

    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.submitRequests).toEqual([]);
    expect(harness.dismissRequests).toEqual([]);
  });

  it('returns safe defaults for invalid payloads without calling the controller', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };

    for (const payload of [undefined, null, 's1', [], {}, { sessionId: '' }, { sessionId: 7 }]) {
      expect(await harness.snapshotHandler(event, payload)).toEqual(EMPTY_QUESTIONNAIRE_SNAPSHOT);
    }

    const validSubmit = {
      sessionId: 's1',
      id: 'q-pending',
      answers: ['A', ''],
      remarks: '',
    };
    for (const payload of [
      undefined,
      null,
      'submit',
      [],
      {},
      { ...validSubmit, sessionId: '' },
      { ...validSubmit, id: '' },
      { ...validSubmit, answers: 'nope' },
      { ...validSubmit, answers: [7] },
      { ...validSubmit, answers: Array<string>(21).fill('a') },
      { ...validSubmit, remarks: 7 },
      { ...validSubmit, remarks: 'r'.repeat(20001) },
    ]) {
      expect(await harness.submitHandler(event, payload)).toBe(false);
    }

    for (const payload of [
      undefined,
      null,
      'dismiss',
      [],
      {},
      { sessionId: 's1' },
      { sessionId: '', id: 'q-pending' },
      { sessionId: 's1', id: '' },
      { sessionId: 's1', id: 7 },
    ]) {
      expect(await harness.dismissHandler(event, payload)).toBe(false);
    }

    expect(harness.snapshotRequests).toEqual([]);
    expect(harness.submitRequests).toEqual([]);
    expect(harness.dismissRequests).toEqual([]);
  });

  it('returns the controller snapshot for the main window', async () => {
    const harness = createHarness();

    const payload = await harness.snapshotHandler({ sender: harness.sender }, { sessionId: 's1' });

    expect(harness.snapshotRequests).toEqual(['s1']);
    expect(parseQuestionnaireSnapshot(payload)).toEqual(harness.snapshot);
  });

  it('forwards exact submit arguments and returns the controller boolean', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };
    const request = {
      sessionId: 's1',
      id: 'q-pending',
      answers: ['PostgreSQL', ''],
      remarks: 'Ready when you are',
    };

    expect(await harness.submitHandler(event, request)).toBe(true);
    expect(harness.submitRequests).toEqual([request]);

    harness.setSubmitResult(false);
    expect(await harness.submitHandler(event, request)).toBe(false);
    expect(harness.submitRequests).toEqual([request, request]);
  });

  it('forwards exact dismiss arguments and returns the controller boolean', async () => {
    const harness = createHarness();
    const event = { sender: harness.sender };
    const request = { sessionId: 's1', id: 'q-pending' };

    expect(await harness.dismissHandler(event, request)).toBe(true);
    expect(harness.dismissRequests).toEqual([request]);

    harness.setDismissResult(false);
    expect(await harness.dismissHandler(event, request)).toBe(false);
    expect(harness.dismissRequests).toEqual([request, request]);
  });

  it('pushes controller changes to the main window and unsubscribes on dispose', () => {
    const harness = createHarness();

    harness.emitChange(harness.snapshot);

    expect(harness.sender.sent).toEqual([
      { channel: IPC_CHANNELS.questionnaireChanged, payload: harness.snapshot },
    ]);
    expect(harness.foreignSender.sent).toEqual([]);
    expect(harness.changeListenerCount()).toBe(1);

    harness.dispose();

    expect(harness.changeListenerCount()).toBe(0);
    expect(harness.removedHandlers).toEqual(
      expect.arrayContaining([
        IPC_CHANNELS.questionnaireSnapshot,
        IPC_CHANNELS.questionnaireSubmit,
        IPC_CHANNELS.questionnaireDismiss,
      ]),
    );
    harness.sender.sent.length = 0;
    harness.emitChange(harness.snapshot);
    expect(harness.sender.sent).toEqual([]);
  });
});
