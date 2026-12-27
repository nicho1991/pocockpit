import { describe, expect, it } from 'vitest';
import type { Terminal } from '@earendil-works/pi-tui';

import { runSessionWorker } from '../src/main/session-worker';
import type { WorkerMessagePort, SessionStarter } from '../src/main/session-worker';
import type { PiSessionEvent, PiSessionHandle } from '../src/main/pi-runtime';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import type {
  MainToWorkerMessage,
  WorkerToMainMessage,
} from '../src/shared/session-worker-protocol';

interface FakePort extends WorkerMessagePort {
  readonly sent: WorkerToMainMessage[];
  emit(message: MainToWorkerMessage): void;
}

function createFakePort(): FakePort {
  const sent: WorkerToMainMessage[] = [];
  const listeners: ((message: unknown) => void)[] = [];
  return {
    sent,
    postMessage(message) {
      sent.push(message);
    },
    subscribe(listener) {
      listeners.push(listener);
    },
    emit(message) {
      for (const listener of listeners) {
        listener(message);
      }
    },
  };
}

interface FakeSession {
  readonly terminal: Terminal;
  readonly options: {
    readonly cwd: string;
    readonly resumeFile?: string;
    readonly sessionId?: string;
    readonly sandboxSnapshot?: () => WorkerSandboxSnapshot;
  };
  readonly onEvent: ((event: PiSessionEvent) => void) | undefined;
  readonly handle: PiSessionHandle;
  readonly removed: { readonly kind: string; readonly index: number; readonly text: string }[];
  readonly submitted: string[];
  readonly renamed: string[];
  stopped: boolean;
  resolveDone(): void;
  rejectDone(error: Error): void;
}

function createStarter(
  options: {
    readonly failWith?: Error;
    readonly autoStart?: boolean;
    readonly onRemove?: (session: FakeSession) => Promise<boolean>;
    readonly onSubmitPrompt?: (text: string) => Promise<void>;
    readonly onSetSessionName?: (name: string) => void;
  } = {},
): { readonly startSession: SessionStarter; readonly sessions: FakeSession[] } {
  const sessions: FakeSession[] = [];
  const startSession: SessionStarter = (startOptions) => {
    if (options.failWith !== undefined) {
      return Promise.reject(options.failWith);
    }
    let resolveDone = (): void => undefined;
    let rejectDone: (error: Error) => void = () => undefined;
    const done = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });
    void done.catch(() => undefined);
    const removed: { readonly kind: string; readonly index: number; readonly text: string }[] = [];
    const submitted: string[] = [];
    const renamed: string[] = [];
    const session: FakeSession = {
      terminal: startOptions.terminal,
      options: startOptions,
      onEvent: startOptions.onEvent,
      handle: {
        done,
        stop: () => {
          session.stopped = true;
          return Promise.resolve();
        },
        submitPrompt: (text) => {
          submitted.push(text);
          return options.onSubmitPrompt !== undefined
            ? options.onSubmitPrompt(text)
            : Promise.resolve();
        },
        setSessionName: (name) => {
          renamed.push(name);
          options.onSetSessionName?.(name);
        },
        removeQueuedMessage: (kind, index, text) => {
          removed.push({ kind, index, text });
          return options.onRemove !== undefined ? options.onRemove(session) : Promise.resolve(true);
        },
      },
      removed,
      submitted,
      renamed,
      stopped: false,
      resolveDone: () => {
        resolveDone();
      },
      rejectDone: (error) => {
        rejectDone(error);
      },
    };
    sessions.push(session);
    if (options.autoStart !== false) {
      // pi's InteractiveMode calls terminal.start during init.
      startOptions.terminal.start(
        () => undefined,
        () => undefined,
      );
    }
    return Promise.resolve(session.handle);
  };
  return { startSession, sessions };
}

type StartMessage = Extract<MainToWorkerMessage, { readonly type: 'start' }>;

function startMessage(overrides: Partial<StartMessage> = {}): MainToWorkerMessage {
  return {
    type: 'start',
    cwd: '/work/alpha',
    resumeFile: '/pi/a1.jsonl',
    cols: 100,
    rows: 30,
    ...overrides,
  };
}

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

describe('Session Worker wrapper', () => {
  it('starts pi in the requested cwd and transcript on the start message', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });

    expect(sessions).toHaveLength(0);
    port.emit(startMessage());
    await tick();

    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.options.cwd).toBe('/work/alpha');
    expect(sessions[0]?.options.resumeFile).toBe('/pi/a1.jsonl');
    expect(sessions[0]?.terminal.columns).toBe(100);
    expect(sessions[0]?.terminal.rows).toBe(30);
    expect(port.sent[0]).toEqual({ type: 'output', data: '\x1b[?2004h' });
    expect(exits).toEqual([]);
  });

  it('starts a brand-new pi Session with the requested id and no prompt', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });

    port.emit({
      type: 'start',
      cwd: '/work/new',
      sessionId: 's-1',
      cols: 90,
      rows: 30,
    });
    await tick();

    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.options.cwd).toBe('/work/new');
    expect(sessions[0]?.options.resumeFile).toBeUndefined();
    expect(sessions[0]?.options.sessionId).toBe('s-1');
  });

  it('forwards a submit message to the pi editor handle once initialized', async () => {
    const port = createFakePort();
    let releaseStart: () => void = () => undefined;
    const { startSession, sessions } = createStarter({ autoStart: false });
    const deferredStart: SessionStarter = (options) => {
      const handlePromise = startSession(options);
      const gate = new Promise<void>((resolve) => {
        releaseStart = resolve;
      });
      return gate.then(() => handlePromise);
    };
    runSessionWorker({ port, startSession: deferredStart, exitProcess: () => undefined });
    port.emit({ type: 'start', cwd: '/work/new', sessionId: 's-1', cols: 80, rows: 24 });
    port.emit({ type: 'submit', text: '/skill:grill-with-docs' });
    await tick();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.submitted).toEqual([]);

    releaseStart();
    await tick();
    expect(sessions[0]?.submitted).toEqual(['/skill:grill-with-docs']);
    expect(port.sent.some((message) => message.type === 'error')).toBe(false);
  });

  it('reports submitPrompt failures as worker errors', async () => {
    const port = createFakePort();
    const { startSession } = createStarter({
      onSubmitPrompt: () => Promise.reject(new Error('editor unavailable')),
    });
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.emit({ type: 'submit', text: 'Fix it' });
    await tick();

    expect(port.sent).toContainEqual({ type: 'error', message: 'editor unavailable' });
  });

  it('ignores invalid submit payloads', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    port.emit({ type: 'submit', text: '' } as unknown as MainToWorkerMessage);
    port.emit({ type: 'submit', text: 7 } as unknown as MainToWorkerMessage);
    await tick();

    expect(sessions[0]?.submitted).toEqual([]);
  });

  it('forwards session identity, generating and queue events', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({ type: 'session', sessionId: 'a1', sessionFile: '/pi/a1.jsonl' });
    expect(port.sent).toContainEqual({
      type: 'ready',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
    });

    session.onEvent?.({ type: 'generating', generating: true });
    expect(port.sent.at(-1)).toEqual({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: [] },
    });

    session.onEvent?.({ type: 'queue', steering: ['now'], followUp: ['later'] });
    expect(port.sent.at(-1)).toEqual({
      type: 'state',
      generating: true,
      queue: { steering: ['now'], followUp: ['later'] },
    });

    session.onEvent?.({ type: 'generating', generating: false });
    expect(port.sent.at(-1)).toEqual({
      type: 'state',
      generating: false,
      queue: { steering: ['now'], followUp: ['later'] },
    });
  });

  it('forwards Artifact publications to the main process', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const artifact = {
      kind: 'link' as const,
      title: 'Checkout flow prototype',
      ref: 'http://localhost:5173/checkout',
    };

    sessions[0]?.onEvent?.({ type: 'artifact', artifact });

    expect(port.sent).toEqual([{ type: 'artifact', artifact }]);
  });

  it('routes terminal input and resize to the running pi terminal', async () => {
    const port = createFakePort();
    const inputs: string[] = [];
    let resizes = 0;
    let enteredOnInput: ((data: string) => void) | null = null;
    let enteredOnResize: (() => void) | null = null;
    const startSession: SessionStarter = (startOptions) => {
      enteredOnInput = (data) => inputs.push(data);
      enteredOnResize = () => {
        resizes += 1;
      };
      startOptions.terminal.start(enteredOnInput, enteredOnResize);
      return Promise.resolve({
        done: new Promise<void>(() => undefined),
        submitPrompt: () => Promise.resolve(),
        setSessionName: () => undefined,
        stop: () => Promise.resolve(),
        removeQueuedMessage: () => Promise.resolve(false),
      });
    };
    const worker = runSessionWorker({
      port,
      startSession,
      exitProcess: () => undefined,
    });
    port.emit(startMessage());
    await tick();

    port.emit({ type: 'input', data: 'typed' });
    await tick();
    expect(inputs).toEqual(['typed']);
    expect(enteredOnInput).not.toBeNull();

    port.emit({ type: 'resize', cols: 132, rows: 40 });
    await tick();
    expect(resizes).toBe(1);
    expect(worker.terminalSize()).toEqual({ cols: 132, rows: 40 });

    port.emit({ type: 'stop' });
    await tick();
  });

  it('translates Enter and Alt+Enter while the worker reports generating', async () => {
    const port = createFakePort();
    const inputs: string[] = [];
    let emitEvent: ((event: PiSessionEvent) => void) | undefined;
    const startSession: SessionStarter = (startOptions) => {
      emitEvent = startOptions.onEvent;
      startOptions.terminal.start(
        (data) => inputs.push(data),
        () => undefined,
      );
      return Promise.resolve({
        done: new Promise<void>(() => undefined),
        submitPrompt: () => Promise.resolve(),
        setSessionName: () => undefined,
        stop: () => Promise.resolve(),
        removeQueuedMessage: () => Promise.resolve(false),
      });
    };
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    port.emit({ type: 'input', data: '\r' });
    emitEvent?.({ type: 'generating', generating: true });
    port.emit({ type: 'input', data: '\r' });
    port.emit({ type: 'input', data: '\x1b\r' });
    port.emit({ type: 'input', data: '\x1b[27;2;13~' });
    emitEvent?.({ type: 'generating', generating: false });
    port.emit({ type: 'input', data: '\r' });
    await tick();

    expect(inputs).toEqual(['\r', '\x1b\r', '\r', '\x1b[27;2;13~', '\r']);
  });

  it('writes terminal output back to the main process in order', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    sessions[0]?.terminal.write('row one\r\n');
    sessions[0]?.terminal.write('row two\r\n');
    await tick();

    expect(port.sent.filter((message) => message.type === 'output')).toEqual([
      { type: 'output', data: 'row one\r\nrow two\r\n' },
    ]);
  });

  it('removes a queued message through pi and publishes the resulting queue state once', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter({
      onRemove: (session) => {
        session.onEvent?.({ type: 'queue', steering: [], followUp: ['first', 'last'] });
        return Promise.resolve(true);
      },
    });
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }
    session.onEvent?.({ type: 'generating', generating: true });
    session.onEvent?.({ type: 'queue', steering: [], followUp: ['first', 'middle', 'last'] });
    port.sent.length = 0;

    port.emit({ type: 'remove-queued', kind: 'followUp', index: 1, text: 'middle' });
    await tick();

    expect(session.removed).toEqual([{ kind: 'followUp', index: 1, text: 'middle' }]);
    expect(port.sent).toEqual([
      { type: 'state', generating: true, queue: { steering: [], followUp: ['first', 'last'] } },
    ]);
  });

  it('ignores an invalid queued message removal without publishing a queue state', async () => {
    const port = createFakePort();
    const { startSession } = createStarter({ onRemove: () => Promise.resolve(false) });
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    port.emit({ type: 'remove-queued', kind: 'followUp', index: 9, text: 'missing' });
    await tick();

    expect(port.sent).toEqual([]);
  });

  it('renames the running pi session and reports success against the request id', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    port.emit({ type: 'rename', requestId: 7, name: 'Release notes' });
    await tick();

    expect(sessions[0]?.renamed).toEqual(['Release notes']);
    expect(port.sent).toEqual([{ type: 'rename-result', requestId: 7, ok: true }]);
  });

  it('reports rename failures against the request id without a generic worker error', async () => {
    const port = createFakePort();
    const { startSession } = createStarter({
      onSetSessionName: () => {
        throw new Error('session is read-only');
      },
    });
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    port.emit({ type: 'rename', requestId: 9, name: 'Release notes' });
    await tick();

    expect(port.sent).toEqual([
      { type: 'rename-result', requestId: 9, ok: false, error: 'session is read-only' },
    ]);
  });

  it('waits for startup before renaming a session', async () => {
    const port = createFakePort();
    let releaseStart: () => void = () => undefined;
    const { startSession, sessions } = createStarter();
    const deferredStart: SessionStarter = (options) => {
      const handlePromise = startSession(options);
      const gate = new Promise<void>((resolve) => {
        releaseStart = resolve;
      });
      return gate.then(() => handlePromise);
    };
    runSessionWorker({ port, startSession: deferredStart, exitProcess: () => undefined });
    port.emit(startMessage());
    port.emit({ type: 'rename', requestId: 11, name: 'Release notes' });
    await tick();
    expect(sessions[0]?.renamed).toEqual([]);

    releaseStart();
    await tick();
    expect(sessions[0]?.renamed).toEqual(['Release notes']);
    expect(port.sent).toContainEqual({ type: 'rename-result', requestId: 11, ok: true });
  });

  it('replies with a failed rename when no session handle can be acquired', async () => {
    const port = createFakePort();
    const { startSession } = createStarter({ failWith: new Error('missing cwd') });
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    port.emit({ type: 'rename', requestId: 13, name: 'Release notes' });
    await tick();

    expect(port.sent).toContainEqual({
      type: 'rename-result',
      requestId: 13,
      ok: false,
      error: 'Pi session is unavailable',
    });
  });

  it('replies with a failed rename when no session was started', async () => {
    const port = createFakePort();
    const { startSession } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });

    port.emit({ type: 'rename', requestId: 14, name: 'Release notes' });
    await tick();

    expect(port.sent).toEqual([
      { type: 'rename-result', requestId: 14, ok: false, error: 'Pi session is unavailable' },
    ]);
  });

  it('replies with a failed rename after the worker has finished', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    port.emit({ type: 'stop' });
    await tick();
    port.sent.length = 0;

    port.emit({ type: 'rename', requestId: 15, name: 'Release notes' });
    await tick();

    expect(sessions[0]?.renamed).toEqual([]);
    expect(port.sent).toEqual([
      { type: 'rename-result', requestId: 15, ok: false, error: 'Pi session is unavailable' },
    ]);
    expect(exits).toEqual([0]);
  });

  it('completes a stop cleanly while a rename waits for startup', async () => {
    const port = createFakePort();
    let releaseStart: () => void = () => undefined;
    const { startSession, sessions } = createStarter();
    const deferredStart: SessionStarter = (options) => {
      const handlePromise = startSession(options);
      const gate = new Promise<void>((resolve) => {
        releaseStart = resolve;
      });
      return gate.then(() => handlePromise);
    };
    const exits: number[] = [];
    runSessionWorker({
      port,
      startSession: deferredStart,
      exitProcess: (code) => exits.push(code),
    });
    port.emit(startMessage());
    port.emit({ type: 'rename', requestId: 17, name: 'Release notes' });
    port.emit({ type: 'stop' });
    await tick();

    releaseStart();
    await tick();

    expect(sessions[0]?.renamed).toEqual(['Release notes']);
    expect(sessions[0]?.stopped).toBe(true);
    expect(port.sent).toContainEqual({ type: 'rename-result', requestId: 17, ok: true });
    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
    expect(exits).toEqual([0]);
  });

  it('ignores invalid rename payloads', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    port.emit({
      type: 'rename',
      requestId: 0,
      name: 'Release notes',
    } as unknown as MainToWorkerMessage);
    port.emit({ type: 'rename', requestId: 2, name: '' } as unknown as MainToWorkerMessage);
    await tick();

    expect(sessions[0]?.renamed).toEqual([]);
    expect(port.sent).toEqual([]);
  });

  it('serves the latest Sandbox snapshot over the worker protocol without restarting', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    const readSnapshot = sessions[0]?.options.sandboxSnapshot;
    if (readSnapshot === undefined) {
      throw new Error('worker did not pass a Sandbox snapshot reader to pi');
    }
    expect(readSnapshot()).toEqual(EMPTY_WORKER_SANDBOX_SNAPSHOT);

    const attached: WorkerSandboxSnapshot = {
      attachedName: 'alpha-abc123',
      state: 'live',
      startError: null,
      outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
      harnessPath: '/repo/tools/kde-sandbox/kde-harness',
      harnessReason: null,
      environment: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
    };
    port.emit({ type: 'sandbox-snapshot', snapshot: attached });
    expect(readSnapshot()).toEqual(attached);

    port.emit({
      type: 'sandbox-snapshot',
      snapshot: { ...attached, state: 'stopped' },
    });
    expect(readSnapshot().state).toBe('stopped');
    expect(sessions).toHaveLength(1);
  });

  it('ignores malformed Sandbox snapshots', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    const attached: WorkerSandboxSnapshot = {
      attachedName: 'alpha-abc123',
      state: 'live',
      startError: null,
      outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
      harnessPath: '/repo/tools/kde-sandbox/kde-harness',
      harnessReason: null,
      environment: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
    };
    port.emit({ type: 'sandbox-snapshot', snapshot: attached });
    expect(sessions[0]?.options.sandboxSnapshot?.().state).toBe('live');

    port.emit({
      type: 'sandbox-snapshot',
      snapshot: { attachedName: '../bad' },
    } as unknown as MainToWorkerMessage);
    expect(sessions[0]?.options.sandboxSnapshot?.()).toEqual(EMPTY_WORKER_SANDBOX_SNAPSHOT);
  });

  it('stops pi and reports a clean exit when told to stop', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();

    port.emit({ type: 'stop' });
    await tick();

    expect(sessions[0]?.stopped).toBe(true);
    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
    expect(exits).toEqual([0]);
  });

  it('reports a clean exit when pi runs to completion', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();

    sessions[0]?.resolveDone();
    await tick();

    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
    expect(exits).toEqual([0]);
  });

  it('reports start failures and pi crashes as errors with a non-zero exit', async () => {
    const failingPort = createFakePort();
    const failingExits: number[] = [];
    runSessionWorker({
      port: failingPort,
      startSession: createStarter({ failWith: new Error('missing cwd') }).startSession,
      exitProcess: (code) => failingExits.push(code),
    });
    failingPort.emit(startMessage());
    await tick();
    expect(failingPort.sent).toContainEqual({ type: 'error', message: 'missing cwd' });
    expect(failingPort.sent).toContainEqual({ type: 'exited', code: 1 });
    expect(failingExits).toEqual([1]);

    const crashPort = createFakePort();
    const crashExits: number[] = [];
    const { startSession, sessions } = createStarter();
    runSessionWorker({
      port: crashPort,
      startSession,
      exitProcess: (code) => crashExits.push(code),
    });
    crashPort.emit(startMessage());
    await tick();
    sessions[0]?.rejectDone(new Error('pi exploded'));
    await tick();
    expect(crashPort.sent).toContainEqual({ type: 'error', message: 'pi exploded' });
    expect(crashPort.sent).toContainEqual({ type: 'exited', code: 1 });
    expect(crashExits).toEqual([1]);
  });
});
