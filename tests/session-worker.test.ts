import { describe, expect, it } from 'vitest';
import type { Terminal } from '@earendil-works/pi-tui';

import { runSessionWorker } from '../src/main/session-worker';
import type { WorkerMessagePort, SessionStarter } from '../src/main/session-worker';
import type { PiSessionEvent, PiSessionHandle } from '../src/main/pi-runtime';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
} from '../src/shared/project-context';
import type { ProjectSummary } from '../src/shared/project';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import type {
  MainToWorkerMessage,
  WorkerToMainMessage,
} from '../src/shared/session-worker-protocol';
import type { QuestionnaireInput, QuestionnaireRecord } from '../src/shared/questionnaire';
import { CONVERSATION_SILENT_TURN_TEXT } from '../src/shared/conversation';
import type { RetroInput, RetroRecord } from '../src/shared/retro';
import type { SkillPresentation } from '../src/shared/skills';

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
    readonly projectContext?: () => ProjectSummary | null;
    readonly requestProjectState?: (filter?: { readonly projectId?: string }) => Promise<string>;
    readonly requestQuestionnaire?: (
      input: QuestionnaireInput,
      signal?: AbortSignal,
    ) => Promise<QuestionnaireRecord>;
    readonly requestConversationMessage?: (text: string) => void;
    readonly requestRetro?: (input: RetroInput, signal?: AbortSignal) => Promise<RetroRecord>;
    readonly requestProjectNotes?: () => Promise<string>;
    readonly requestProjectTldr?: () => Promise<string>;
    readonly requestSetProjectTldr?: (paragraph: string) => Promise<string>;
    readonly onAgentTempDir?: (dir: string) => void;
    readonly skillPreferences?: SkillPresentation;
  };
  readonly onEvent: ((event: PiSessionEvent) => void) | undefined;
  readonly handle: PiSessionHandle;
  readonly removed: { readonly kind: string; readonly index: number; readonly text: string }[];
  readonly submitted: string[];
  readonly renamed: string[];
  readonly presentations: SkillPresentation[];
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
    readonly onStop?: (session: FakeSession) => Promise<void>;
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
    const presentations: SkillPresentation[] = [];
    const session: FakeSession = {
      terminal: startOptions.terminal,
      options: startOptions,
      onEvent: startOptions.onEvent,
      handle: {
        done,
        stop: () => {
          session.stopped = true;
          return options.onStop !== undefined ? options.onStop(session) : Promise.resolve();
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
        setSkillPresentation: (presentation) => {
          presentations.push(presentation);
        },
        removeQueuedMessage: (kind, index, text) => {
          removed.push({ kind, index, text });
          return options.onRemove !== undefined ? options.onRemove(session) : Promise.resolve(true);
        },
      },
      removed,
      submitted,
      renamed,
      presentations,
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

  it('passes start skill preferences to pi and applies live presentation updates without restarting', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });

    port.emit(
      startMessage({ skillPreferences: { order: 'commands', disabledSkills: ['hidden'] } }),
    );
    await tick();
    expect(sessions[0]?.options.skillPreferences).toEqual({
      order: 'commands',
      disabledSkills: ['hidden'],
    });

    port.emit({
      type: 'skills-presentation',
      order: 'skills',
      disabledSkills: ['grill-me'],
    });
    await tick();

    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.presentations).toEqual([{ order: 'skills', disabledSkills: ['grill-me'] }]);
    expect(port.sent.some((message) => message.type === 'error')).toBe(false);
  });

  it('defaults skill preferences when the start message omits them and ignores invalid presentation updates', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });

    port.emit(startMessage());
    await tick();
    expect(sessions[0]?.options.skillPreferences).toEqual({
      order: 'skills',
      disabledSkills: [],
    });

    port.emit({ type: 'skills-presentation', order: 'sideways' } as unknown as MainToWorkerMessage);
    await tick();
    expect(sessions[0]?.presentations).toEqual([]);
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

  it('forwards the agent temp dir reported with the session ready event', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({
      type: 'session',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-abc123',
    });
    expect(port.sent).toContainEqual({
      type: 'ready',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-abc123',
    });
  });

  it('posts the agent temp dir as soon as the session creates it, before ready', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.options.onAgentTempDir?.('/tmp/pocockpit-agent-early1');

    expect(port.sent).toContainEqual({
      type: 'agent-temp',
      agentTempDir: '/tmp/pocockpit-agent-early1',
    });
    expect(port.sent.some((message) => message.type === 'ready')).toBe(false);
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

  it('forwards transcript append signals to the main process', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;

    sessions[0]?.onEvent?.({ type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' });
    sessions[0]?.onEvent?.({ type: 'transcript-appended' });

    expect(port.sent).toEqual([
      { type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' },
      { type: 'transcript-appended' },
    ]);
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
        setSkillPresentation: () => undefined,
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
        setSkillPresentation: () => undefined,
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

  it('submits Conversation-origin chunks as separate text and sequence input events', async () => {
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
        setSkillPresentation: () => undefined,
        stop: () => Promise.resolve(),
        removeQueuedMessage: () => Promise.resolve(false),
      });
    };
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    port.emit({ type: 'input', data: 'hello\r', origin: 'conversation' });
    port.emit({ type: 'input', data: 'pasted line\r' });
    emitEvent?.({ type: 'generating', generating: true });
    port.emit({ type: 'input', data: 'queued\r', origin: 'conversation' });
    port.emit({ type: 'input', data: 'steer now\x1b\r', origin: 'conversation' });
    await tick();

    expect(inputs).toEqual(['hello', '\r', 'pasted line\r', 'queued', '\x1b\r', 'steer now', '\r']);
  });

  it('swaps a trailing submit only for Conversation-origin chunks while generating', async () => {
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
        setSkillPresentation: () => undefined,
        stop: () => Promise.resolve(),
        removeQueuedMessage: () => Promise.resolve(false),
      });
    };
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    emitEvent?.({ type: 'generating', generating: true });
    port.emit({ type: 'input', data: 'hello\x1b\r', origin: 'conversation' });
    port.emit({ type: 'input', data: 'pasted line\r' });
    await tick();

    expect(inputs).toEqual(['hello', '\r', 'pasted line\r']);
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

  it('forwards talk Conversation messages in order and ignores blank text', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    const request = session.options.requestConversationMessage;
    if (request === undefined) {
      throw new Error('worker did not pass a Conversation message requester to pi');
    }
    port.sent.length = 0;

    request('  First update.  ');
    request('   ');
    request('Closing message.');

    const messages = port.sent.filter((message) => message.type === 'conversation-message');
    expect(messages).toHaveLength(2);
    const records = messages.map((message) => message.record);
    expect(records.map((record) => record.kind)).toEqual(['agentMessage', 'agentMessage']);
    expect(records.map((record) => record.text)).toEqual(['First update.', 'Closing message.']);
    for (const record of records) {
      expect(record.id.trim().length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(record.createdAt))).toBe(false);
    }
  });

  it('posts a neutral silent-turn message when a turn ends without a Conversation message', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }
    port.sent.length = 0;

    session.onEvent?.({ type: 'generating', generating: true });
    expect(port.sent.at(-1)).toEqual({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: [] },
    });
    port.sent.length = 0;

    session.onEvent?.({ type: 'generating', generating: false });
    const silent = port.sent.filter((message) => message.type === 'conversation-message');
    expect(silent).toHaveLength(1);
    const record = silent[0]?.type === 'conversation-message' ? silent[0].record : null;
    expect(record).toMatchObject({ kind: 'silentTurn', text: CONVERSATION_SILENT_TURN_TEXT });
    expect(record?.id.trim().length ?? 0).toBeGreaterThan(0);
    expect(port.sent.at(-1)).toEqual({
      type: 'state',
      generating: false,
      queue: { steering: [], followUp: [] },
    });

    session.onEvent?.({ type: 'generating', generating: false });
    expect(port.sent.filter((message) => message.type === 'conversation-message')).toHaveLength(1);
  });

  it('suppresses the silent-turn message when the agent sent a Conversation message', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({ type: 'generating', generating: true });
    session.options.requestConversationMessage?.('All done.');
    port.sent.length = 0;
    session.onEvent?.({ type: 'generating', generating: false });

    expect(port.sent.filter((message) => message.type === 'conversation-message')).toEqual([]);
    expect(port.sent.at(-1)).toMatchObject({ type: 'state', generating: false });
  });

  it('suppresses the silent-turn message while a blocking Questionnaire is pending', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({ type: 'generating', generating: true });
    void session.options.requestQuestionnaire?.({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    port.sent.length = 0;
    session.onEvent?.({ type: 'generating', generating: false });

    expect(port.sent.filter((message) => message.type === 'conversation-message')).toEqual([]);
    expect(port.sent.at(-1)).toMatchObject({ type: 'state', generating: false });
  });

  it('posts the silent-turn line once when a turn is stopped mid-flight', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({ type: 'generating', generating: true });
    port.sent.length = 0;
    port.emit({ type: 'stop' });
    await tick();

    const messages = port.sent.filter((message) => message.type === 'conversation-message');
    expect(messages).toHaveLength(1);
    expect(messages[0]?.type === 'conversation-message' ? messages[0].record.kind : null).toBe(
      'silentTurn',
    );
    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
  });

  it('does not post the silent-turn line on stop when a Questionnaire is pending', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }

    session.onEvent?.({ type: 'generating', generating: true });
    void session.options.requestQuestionnaire?.({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    port.sent.length = 0;
    port.emit({ type: 'stop' });
    await tick();

    expect(port.sent.filter((message) => message.type === 'conversation-message')).toEqual([]);
    expect(port.sent.some((message) => message.type === 'questionnaire-stale')).toBe(true);
  });

  it('still delivers a Conversation message posted after the worker finished', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('worker did not start a session');
    }
    port.emit({ type: 'stop' });
    await tick();
    expect(exits).toEqual([0]);
    port.sent.length = 0;

    session.options.requestConversationMessage?.('Late closing message.');

    const messages = port.sent.filter((message) => message.type === 'conversation-message');
    expect(messages).toHaveLength(1);
    expect(messages[0]?.type === 'conversation-message' ? messages[0].record.text : '').toBe(
      'Late closing message.',
    );
  });

  it('forwards Conversation stats events', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const meter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1234,
    };
    port.sent.length = 0;
    sessions[0]?.onEvent?.({ type: 'stats', meter });
    expect(port.sent).toEqual([{ type: 'conversation-stats', meter }]);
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

  it('pushes live Project context to pi and re-evaluates the reader after updates', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();

    const readContext = sessions[0]?.options.projectContext;
    if (readContext === undefined) {
      throw new Error('worker did not pass a Project context reader to pi');
    }
    expect(readContext()).toBeNull();

    const acme: ProjectSummary = {
      id: 'p_acme',
      name: 'Acme',
      archived: false,
      directory: null,
      branch: null,
    };
    port.emit({ type: 'project-context', project: acme });
    expect(readContext()).toEqual(acme);

    const renamed: ProjectSummary = {
      id: 'p_acme',
      name: 'Acme Labs',
      archived: false,
      directory: null,
      branch: null,
    };
    port.emit({ type: 'project-context', project: renamed });
    expect(readContext()).toEqual(renamed);

    port.emit({ type: 'project-context', project: null });
    expect(readContext()).toBeNull();

    port.emit({
      type: 'project-context',
      project: { id: '', name: 'Bad' },
    } as unknown as MainToWorkerMessage);
    expect(readContext()).toBeNull();
    expect(sessions).toHaveLength(1);
  });

  it('round-trips a correlated projects-state request and response payload', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const requestProjectState = sessions[0]?.options.requestProjectState;
    if (requestProjectState === undefined) {
      throw new Error('worker did not pass a project state requester to pi');
    }

    const first = requestProjectState();
    const second = requestProjectState();
    const requests = port.sent.flatMap((message) =>
      message.type === 'projects-state-request' ? [message] : [],
    );
    expect(requests).toHaveLength(2);
    const [firstRequest, secondRequest] = requests;
    if (firstRequest === undefined || secondRequest === undefined) {
      throw new Error('expected projects-state requests');
    }
    expect(firstRequest.requestId).toBeGreaterThan(0);
    expect(secondRequest.requestId).toBeGreaterThan(firstRequest.requestId);

    port.emit({
      type: 'projects-state-response',
      requestId: secondRequest.requestId,
      payload: '{"projects":[{"id":"p_2","name":"Beta"}],"sessions":[]}',
    });
    await expect(second).resolves.toBe('{"projects":[{"id":"p_2","name":"Beta"}],"sessions":[]}');

    port.emit({
      type: 'projects-state-response',
      requestId: firstRequest.requestId,
      payload: '{"projects":[{"id":"p_1","name":"Acme"}],"sessions":[]}',
    });
    await expect(first).resolves.toBe('{"projects":[{"id":"p_1","name":"Acme"}],"sessions":[]}');
  });

  it('forwards an optional projectId filter on projects-state requests', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const requestProjectState = sessions[0]?.options.requestProjectState;
    if (requestProjectState === undefined) {
      throw new Error('worker did not pass a project state requester to pi');
    }

    const all = requestProjectState();
    const allRequest = port.sent.find(
      (message) => message.type === 'projects-state-request' && !('projectId' in message),
    );
    if (allRequest?.type !== 'projects-state-request') {
      throw new Error('expected an unfiltered projects-state request');
    }
    expect(allRequest.projectId).toBeUndefined();

    const filtered = requestProjectState({ projectId: '  p_1  ' });
    const filteredRequest = port.sent.find(
      (message) =>
        message.type === 'projects-state-request' && message.requestId > allRequest.requestId,
    );
    if (filteredRequest?.type !== 'projects-state-request') {
      throw new Error('expected a filtered projects-state request');
    }
    expect(filteredRequest.projectId).toBe('p_1');

    port.emit({
      type: 'projects-state-response',
      requestId: filteredRequest.requestId,
      payload: '{"projects":[],"sessions":[]}',
    });
    await expect(filtered).resolves.toBe('{"projects":[],"sessions":[]}');
    port.emit({
      type: 'projects-state-response',
      requestId: allRequest.requestId,
      payload: '{"projects":[],"sessions":[]}',
    });
    await expect(all).resolves.toBe('{"projects":[],"sessions":[]}');
  });

  it('rejects a projects-state request on a bounded timeout', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({
      port,
      startSession,
      exitProcess: () => undefined,
      projectStateTimeoutMs: 5,
    });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectState?.();

    await expect(pending).rejects.toThrow(PROJECT_STATE_UNAVAILABLE_TEXT);
    expect(port.sent.filter((message) => message.type === 'projects-state-request')).toHaveLength(
      1,
    );
  });

  it('rejects a pending projects-state request on a malformed response', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectState?.();
    const request = port.sent.find((message) => message.type === 'projects-state-request');
    if (request?.type !== 'projects-state-request') {
      throw new Error('expected a projects-state request');
    }

    port.emit({
      type: 'projects-state-response',
      requestId: request.requestId,
      payload: '',
    } as unknown as MainToWorkerMessage);

    await expect(pending).rejects.toThrow(PROJECT_STATE_UNAVAILABLE_TEXT);
  });

  it('rejects pending and later projects-state requests after the worker stops or exits', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestProjectState = sessions[0]?.options.requestProjectState;
    if (requestProjectState === undefined) {
      throw new Error('worker did not pass a project state requester to pi');
    }
    const pending = requestProjectState();

    port.emit({ type: 'stop' });
    await expect(pending).rejects.toThrow(PROJECT_STATE_UNAVAILABLE_TEXT);
    await tick();
    expect(exits).toEqual([0]);

    await expect(requestProjectState()).rejects.toThrow(PROJECT_STATE_UNAVAILABLE_TEXT);
  });

  it('posts a pending Questionnaire and resolves it from a matching questionnaire-resolve message', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestQuestionnaire({
      context: 'Why we are asking',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    expect(pendingMessage.pending).toEqual({
      id: pendingMessage.pending.id,
      context: 'Why we are asking',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
      createdAt: pendingMessage.pending.createdAt,
    });
    expect(pendingMessage.pending.id.trim().length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(pendingMessage.pending.createdAt))).toBe(false);

    port.emit({
      type: 'questionnaire-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Answered',
      answers: ['  PostgreSQL  ', '   '],
      remarks: '  Ready when you are  ',
    });
    const record = await pendingPromise;
    expect(record).toEqual({
      id: pendingMessage.pending.id,
      status: 'Answered',
      context: 'Why we are asking',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: 'PostgreSQL',
        },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      remarks: 'Ready when you are',
      createdAt: pendingMessage.pending.createdAt,
      resolvedAt: record.resolvedAt,
    });
    expect(record.resolvedAt).toBeDefined();
    expect(Number.isNaN(Date.parse(record.resolvedAt ?? ''))).toBe(false);

    const secondPromise = requestQuestionnaire({
      questions: [{ prompt: 'Third?' }, { prompt: 'Fourth?' }],
    });
    const pendingMessages = port.sent.filter((message) => message.type === 'questionnaire-pending');
    expect(pendingMessages).toHaveLength(2);
    const secondPending = pendingMessages[1];
    if (secondPending?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the second pending Questionnaire');
    }
    port.emit({
      type: 'questionnaire-resolve',
      id: secondPending.pending.id,
      outcome: 'Dismissed',
    });
    expect((await secondPromise).status).toBe('Dismissed');
  });

  it('resolves a Dismissed Questionnaire without answers or remarks', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    port.emit({
      type: 'questionnaire-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Dismissed',
    });

    const record = await pendingPromise;
    expect(record).toEqual({
      id: pendingMessage.pending.id,
      status: 'Dismissed',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: pendingMessage.pending.createdAt,
      resolvedAt: record.resolvedAt,
    });
    expect(record.resolvedAt).toBeDefined();
  });

  it('settles a pending Questionnaire as Stale and posts questionnaire-stale on abort', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const controller = new AbortController();
    const pendingPromise = requestQuestionnaire(
      { questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
      controller.signal,
    );
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    port.sent.length = 0;

    controller.abort();
    const record = await pendingPromise;
    expect(record.status).toBe('Stale');
    expect(record.id).toBe(pendingMessage.pending.id);
    expect(record.resolvedAt).toBeDefined();
    expect(port.sent).toContainEqual({
      type: 'questionnaire-stale',
      id: pendingMessage.pending.id,
    });

    const nextPromise = requestQuestionnaire({
      questions: [{ prompt: 'Third?' }, { prompt: 'Fourth?' }],
    });
    const nextPending = port.sent.filter((message) => message.type === 'questionnaire-pending');
    expect(nextPending).toHaveLength(1);
    const nextMessage = nextPending[0];
    if (nextMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the next pending Questionnaire');
    }
    port.emit({
      type: 'questionnaire-resolve',
      id: nextMessage.pending.id,
      outcome: 'Dismissed',
    });
    await nextPromise;
  });

  it('rejects a second concurrent Questionnaire while one is pending without posting another', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const first = requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    await expect(
      requestQuestionnaire({ questions: [{ prompt: 'Third?' }, { prompt: 'Fourth?' }] }),
    ).rejects.toThrow(/already pending/i);
    expect(port.sent.filter((message) => message.type === 'questionnaire-pending')).toHaveLength(1);

    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    port.emit({
      type: 'questionnaire-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Dismissed',
    });
    await first;
  });

  it('posts a pending Retro and resolves it from a matching retro-resolve message', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestRetro = sessions[0]?.options.requestRetro;
    if (requestRetro === undefined) {
      throw new Error('worker did not pass a Retro requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestRetro({
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'retro-pending');
    if (pendingMessage?.type !== 'retro-pending') {
      throw new Error('worker did not post the pending Retro');
    }
    expect(pendingMessage.pending).toEqual({
      id: pendingMessage.pending.id,
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      createdAt: pendingMessage.pending.createdAt,
    });
    expect(pendingMessage.pending.id.trim().length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(pendingMessage.pending.createdAt))).toBe(false);

    port.emit({ type: 'retro-resolve', id: pendingMessage.pending.id, outcome: 'Dismissed' });
    const record = await pendingPromise;
    expect(record).toEqual({
      id: pendingMessage.pending.id,
      status: 'Dismissed',
      context: 'Wrap-up findings',
      items: pendingMessage.pending.items,
      createdAt: pendingMessage.pending.createdAt,
      resolvedAt: record.resolvedAt,
    });
    expect(Number.isNaN(Date.parse(record.resolvedAt ?? ''))).toBe(false);

    const secondPromise = requestRetro({ items: [{ title: 'Next', finding: 'Next finding.' }] });
    const pendingMessages = port.sent.filter((message) => message.type === 'retro-pending');
    expect(pendingMessages).toHaveLength(2);
    const secondPending = pendingMessages[1];
    if (secondPending?.type !== 'retro-pending') {
      throw new Error('worker did not post the second pending Retro');
    }
    port.emit({ type: 'retro-resolve', id: secondPending.pending.id, outcome: 'Dismissed' });
    expect((await secondPromise).status).toBe('Dismissed');
  });

  it('resolves a pending Retro as Redone with fixes, Remarks and Retro Additions', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestRetro = sessions[0]?.options.requestRetro;
    if (requestRetro === undefined) {
      throw new Error('worker did not pass a Retro requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestRetro({
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'retro-pending');
    if (pendingMessage?.type !== 'retro-pending') {
      throw new Error('worker did not post the pending Retro');
    }

    port.emit({
      type: 'retro-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Redone',
      fixes: ['  Ship the seam  ', ''],
      remarks: 'Please redo',
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
    });
    const record = await pendingPromise;

    expect(record).toEqual({
      id: pendingMessage.pending.id,
      status: 'Redone',
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          recommendation: 'Move ownership into the store.',
          acceptedFix: 'Ship the seam',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      additions: [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }],
      remarks: 'Please redo',
      createdAt: pendingMessage.pending.createdAt,
      resolvedAt: record.resolvedAt,
    });

    const followUpPromise = requestRetro({
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Follow-up evidence.',
          acceptedFix: 'Ship the seam',
        },
      ],
    });
    const followUpPending = port.sent.filter((message) => message.type === 'retro-pending')[1];
    if (followUpPending?.type !== 'retro-pending') {
      throw new Error('worker did not post the follow-up pending Retro');
    }
    expect(followUpPending.pending.items).toEqual([
      { title: 'Tighten the seam', finding: 'Follow-up evidence.', acceptedFix: 'Ship the seam' },
    ]);
    port.emit({ type: 'retro-resolve', id: followUpPending.pending.id, outcome: 'Dismissed' });
    expect((await followUpPromise).status).toBe('Dismissed');
  });

  it('resolves a pending Retro as Submitted with fixes and Remarks for the agent', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestRetro = sessions[0]?.options.requestRetro;
    if (requestRetro === undefined) {
      throw new Error('worker did not pass a Retro requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestRetro({
      context: 'Wrap-up findings',
      items: [
        { title: 'Tighten the seam', finding: 'Two modules own the same state.' },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'retro-pending');
    if (pendingMessage?.type !== 'retro-pending') {
      throw new Error('worker did not post the pending Retro');
    }

    port.emit({
      type: 'retro-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Submitted',
      fixes: ['  Ship the seam  ', ''],
      remarks: '  About to ship  ',
    });
    const record = await pendingPromise;

    expect(record).toEqual({
      id: pendingMessage.pending.id,
      status: 'Submitted',
      context: 'Wrap-up findings',
      items: [
        {
          title: 'Tighten the seam',
          finding: 'Two modules own the same state.',
          acceptedFix: 'Ship the seam',
        },
        { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
      ],
      remarks: 'About to ship',
      createdAt: pendingMessage.pending.createdAt,
      resolvedAt: record.resolvedAt,
    });
    expect(port.sent.filter((message) => message.type === 'retro-pending')).toHaveLength(1);
  });

  it('settles a pending Retro as Stale and posts retro-stale on abort and stop', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestRetro = sessions[0]?.options.requestRetro;
    if (requestRetro === undefined) {
      throw new Error('worker did not pass a Retro requester to pi');
    }
    port.sent.length = 0;

    const controller = new AbortController();
    const pendingPromise = requestRetro(
      { items: [{ title: 'First', finding: 'First finding.' }] },
      controller.signal,
    );
    const pendingMessage = port.sent.find((message) => message.type === 'retro-pending');
    if (pendingMessage?.type !== 'retro-pending') {
      throw new Error('worker did not post the pending Retro');
    }
    port.sent.length = 0;

    controller.abort();
    const record = await pendingPromise;
    expect(record.status).toBe('Stale');
    expect(record.id).toBe(pendingMessage.pending.id);
    expect(port.sent).toContainEqual({ type: 'retro-stale', id: pendingMessage.pending.id });

    const secondPromise = requestRetro({
      items: [{ title: 'Second', finding: 'Second finding.' }],
    });
    const secondPending = port.sent.filter((message) => message.type === 'retro-pending').at(-1);
    if (secondPending?.type !== 'retro-pending') {
      throw new Error('worker did not post the second pending Retro');
    }
    port.sent.length = 0;
    port.emit({ type: 'stop' });
    expect((await secondPromise).status).toBe('Stale');
    expect(port.sent).toContainEqual({ type: 'retro-stale', id: secondPending.pending.id });
  });

  it('rejects a second concurrent Retro while one is pending without posting another', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestRetro = sessions[0]?.options.requestRetro;
    if (requestRetro === undefined) {
      throw new Error('worker did not pass a Retro requester to pi');
    }
    port.sent.length = 0;

    const first = requestRetro({ items: [{ title: 'First', finding: 'First finding.' }] });
    await expect(
      requestRetro({ items: [{ title: 'Second', finding: 'Second finding.' }] }),
    ).rejects.toThrow(/already pending/i);
    expect(port.sent.filter((message) => message.type === 'retro-pending')).toHaveLength(1);

    const pendingMessage = port.sent.find((message) => message.type === 'retro-pending');
    if (pendingMessage?.type !== 'retro-pending') {
      throw new Error('worker did not post the pending Retro');
    }
    port.emit({ type: 'retro-resolve', id: pendingMessage.pending.id, outcome: 'Dismissed' });
    await first;
  });

  it('ignores a questionnaire-resolve message whose id does not match the pending Questionnaire', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    const settled: QuestionnaireRecord[] = [];
    void pendingPromise.then((record) => {
      settled.push(record);
    });

    port.emit({
      type: 'questionnaire-resolve',
      id: 'some-other-id',
      outcome: 'Answered',
      answers: ['One', 'Two'],
    });
    await tick();
    expect(settled).toEqual([]);

    port.emit({
      type: 'questionnaire-resolve',
      id: pendingMessage.pending.id,
      outcome: 'Dismissed',
    });
    const record = await pendingPromise;
    expect(record.status).toBe('Dismissed');
  });

  it('settles a pending Questionnaire as Stale before awaiting handle.stop', async () => {
    const port = createFakePort();
    let releaseStop: () => void = () => undefined;
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const { startSession, sessions } = createStarter({ onStop: () => stopGate });
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }
    port.sent.length = 0;
    const settled: QuestionnaireRecord[] = [];
    void pendingPromise.then((record) => {
      settled.push(record);
    });

    port.emit({ type: 'stop' });
    await tick();

    expect(settled[0]?.status).toBe('Stale');
    expect(port.sent).toContainEqual({
      type: 'questionnaire-stale',
      id: pendingMessage.pending.id,
    });
    expect(sessions[0]?.stopped).toBe(true);
    expect(port.sent.some((message) => message.type === 'exited')).toBe(false);

    releaseStop();
    await tick();
    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
    expect(exits).toEqual([0]);
  });

  it('settles a pending Questionnaire as Stale when the worker runtime is disposed', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    const worker = runSessionWorker({
      port,
      startSession,
      exitProcess: (code) => exits.push(code),
    });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.sent.length = 0;

    const pendingPromise = requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });
    const pendingMessage = port.sent.find((message) => message.type === 'questionnaire-pending');
    if (pendingMessage?.type !== 'questionnaire-pending') {
      throw new Error('worker did not post the pending Questionnaire');
    }

    await worker.dispose();
    const record = await pendingPromise;
    expect(record.status).toBe('Stale');
    expect(port.sent).toContainEqual({
      type: 'questionnaire-stale',
      id: pendingMessage.pending.id,
    });
    expect(port.sent).toContainEqual({ type: 'exited', code: 0 });
    expect(exits).toEqual([0]);
  });

  it('returns a Stale record immediately for a Questionnaire requested after stop without posting pending', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestQuestionnaire = sessions[0]?.options.requestQuestionnaire;
    if (requestQuestionnaire === undefined) {
      throw new Error('worker did not pass a Questionnaire requester to pi');
    }
    port.emit({ type: 'stop' });
    await tick();
    port.sent.length = 0;

    const record = await requestQuestionnaire({
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
    });

    expect(record.status).toBe('Stale');
    expect(record.resolvedAt).toBeDefined();
    expect(port.sent.filter((message) => message.type === 'questionnaire-pending')).toEqual([]);
    expect(exits).toEqual([0]);
  });

  it('round-trips a correlated project-notes request and response payload', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const requestProjectNotes = sessions[0]?.options.requestProjectNotes;
    if (requestProjectNotes === undefined) {
      throw new Error('worker did not pass a project_notes requester to pi');
    }

    const first = requestProjectNotes();
    const second = requestProjectNotes();
    const requests = port.sent.flatMap((message) =>
      message.type === 'project-notes-request' ? [message] : [],
    );
    expect(requests).toHaveLength(2);
    const [firstRequest, secondRequest] = requests;
    if (firstRequest === undefined || secondRequest === undefined) {
      throw new Error('expected project-notes requests');
    }
    expect(firstRequest.requestId).toBeGreaterThan(0);
    expect(secondRequest.requestId).toBeGreaterThan(firstRequest.requestId);

    port.emit({
      type: 'project-notes-response',
      requestId: secondRequest.requestId,
      payload: '{"status":"ungrouped"}',
    });
    await expect(second).resolves.toBe('{"status":"ungrouped"}');

    const projectPayload =
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"notes":"Ship small PRs."}';
    port.emit({
      type: 'project-notes-response',
      requestId: firstRequest.requestId,
      payload: projectPayload,
    });
    await expect(first).resolves.toBe(projectPayload);
  });

  it('rejects a project-notes request on a bounded timeout', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({
      port,
      startSession,
      exitProcess: () => undefined,
      projectNotesTimeoutMs: 5,
    });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectNotes?.();

    await expect(pending).rejects.toThrow(PROJECT_NOTES_UNAVAILABLE_TEXT);
    expect(port.sent.filter((message) => message.type === 'project-notes-request')).toHaveLength(1);
  });

  it('rejects a pending project-notes request on a malformed response', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectNotes?.();
    const request = port.sent.find((message) => message.type === 'project-notes-request');
    if (request?.type !== 'project-notes-request') {
      throw new Error('expected a project-notes request');
    }

    port.emit({
      type: 'project-notes-response',
      requestId: request.requestId,
      payload: '',
    } as unknown as MainToWorkerMessage);

    await expect(pending).rejects.toThrow(PROJECT_NOTES_UNAVAILABLE_TEXT);
  });

  it('rejects pending and later project-notes requests after the worker stops or exits', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestProjectNotes = sessions[0]?.options.requestProjectNotes;
    if (requestProjectNotes === undefined) {
      throw new Error('worker did not pass a project_notes requester to pi');
    }
    const pending = requestProjectNotes();
    const request = port.sent.find((message) => message.type === 'project-notes-request');
    if (request?.type !== 'project-notes-request') {
      throw new Error('expected a project-notes request');
    }
    port.emit({
      type: 'project-notes-response',
      requestId: request.requestId + 1,
      payload: '{"status":"ungrouped"}',
    });

    port.emit({ type: 'stop' });
    await expect(pending).rejects.toThrow(PROJECT_NOTES_UNAVAILABLE_TEXT);
    await tick();
    expect(exits).toEqual([0]);

    await expect(requestProjectNotes()).rejects.toThrow(PROJECT_NOTES_UNAVAILABLE_TEXT);
  });
  it('round-trips a correlated project-tldr request and response payload', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const requestProjectTldr = sessions[0]?.options.requestProjectTldr;
    if (requestProjectTldr === undefined) {
      throw new Error('worker did not pass a project_tldr requester to pi');
    }

    const first = requestProjectTldr();
    const second = requestProjectTldr();
    const requests = port.sent.flatMap((message) =>
      message.type === 'project-tldr-request' ? [message] : [],
    );
    expect(requests).toHaveLength(2);
    const [firstRequest, secondRequest] = requests;
    if (firstRequest === undefined || secondRequest === undefined) {
      throw new Error('expected project-tldr requests');
    }
    expect(firstRequest.requestId).toBeGreaterThan(0);
    expect(secondRequest.requestId).toBeGreaterThan(firstRequest.requestId);

    port.emit({
      type: 'project-tldr-response',
      requestId: secondRequest.requestId,
      payload: '{"status":"ungrouped"}',
    });
    await expect(second).resolves.toBe('{"status":"ungrouped"}');

    const projectPayload =
      '{"status":"project","project":{"id":"p_1","name":"Acme"},"paragraph":"Ships the ledger sync."}';
    port.emit({
      type: 'project-tldr-response',
      requestId: firstRequest.requestId,
      payload: projectPayload,
    });
    await expect(first).resolves.toBe(projectPayload);
  });

  it('rejects a project-tldr request on a bounded timeout', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({
      port,
      startSession,
      exitProcess: () => undefined,
      projectTldrTimeoutMs: 5,
    });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectTldr?.();

    await expect(pending).rejects.toThrow(PROJECT_TLDR_UNAVAILABLE_TEXT);
    expect(port.sent.filter((message) => message.type === 'project-tldr-request')).toHaveLength(1);
  });

  it('rejects a pending project-tldr request on a malformed response', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestProjectTldr?.();
    const request = port.sent.find((message) => message.type === 'project-tldr-request');
    if (request?.type !== 'project-tldr-request') {
      throw new Error('expected a project-tldr request');
    }

    port.emit({
      type: 'project-tldr-response',
      requestId: request.requestId,
      payload: '',
    } as unknown as MainToWorkerMessage);

    await expect(pending).rejects.toThrow(PROJECT_TLDR_UNAVAILABLE_TEXT);
  });

  it('rejects pending and later project-tldr requests after the worker stops or exits', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestProjectTldr = sessions[0]?.options.requestProjectTldr;
    if (requestProjectTldr === undefined) {
      throw new Error('worker did not pass a project_tldr requester to pi');
    }
    const pending = requestProjectTldr();
    const request = port.sent.find((message) => message.type === 'project-tldr-request');
    if (request?.type !== 'project-tldr-request') {
      throw new Error('expected a project-tldr request');
    }
    port.emit({
      type: 'project-tldr-response',
      requestId: request.requestId + 1,
      payload: '{"status":"ungrouped"}',
    });

    port.emit({ type: 'stop' });
    await expect(pending).rejects.toThrow(PROJECT_TLDR_UNAVAILABLE_TEXT);
    await tick();
    expect(exits).toEqual([0]);

    await expect(requestProjectTldr()).rejects.toThrow(PROJECT_TLDR_UNAVAILABLE_TEXT);
  });

  it('rejects a project-tldr request when the worker has already exited', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    sessions[0]?.resolveDone();
    await tick();
    port.sent.length = 0;

    await expect(sessions[0]?.options.requestProjectTldr?.()).rejects.toThrow(
      PROJECT_TLDR_UNAVAILABLE_TEXT,
    );
    expect(port.sent.filter((message) => message.type === 'project-tldr-request')).toEqual([]);
  });

  it('round-trips a correlated set-project-tldr request and response payload', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const requestSetProjectTldr = sessions[0]?.options.requestSetProjectTldr;
    if (requestSetProjectTldr === undefined) {
      throw new Error('worker did not pass a set_project_tldr requester to pi');
    }

    const first = requestSetProjectTldr('Ledger sync ships reconciliations.');
    const second = requestSetProjectTldr('Marker CLI renders board snapshots.');
    const requests = port.sent.flatMap((message) =>
      message.type === 'set-project-tldr-request' ? [message] : [],
    );
    expect(requests).toHaveLength(2);
    const [firstRequest, secondRequest] = requests;
    if (firstRequest === undefined || secondRequest === undefined) {
      throw new Error('expected set-project-tldr requests');
    }
    expect(firstRequest.requestId).toBeGreaterThan(0);
    expect(secondRequest.requestId).toBeGreaterThan(firstRequest.requestId);
    expect(firstRequest.paragraph).toBe('Ledger sync ships reconciliations.');
    expect(secondRequest.paragraph).toBe('Marker CLI renders board snapshots.');

    port.emit({
      type: 'set-project-tldr-response',
      requestId: secondRequest.requestId,
      payload: '{"status":"saved"}',
    });
    await expect(second).resolves.toBe('{"status":"saved"}');

    port.emit({
      type: 'set-project-tldr-response',
      requestId: firstRequest.requestId,
      payload: '{"status":"failed"}',
    });
    await expect(first).resolves.toBe('{"status":"failed"}');
  });

  it('rejects a set-project-tldr request on a bounded timeout', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({
      port,
      startSession,
      exitProcess: () => undefined,
      setProjectTldrTimeoutMs: 5,
    });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestSetProjectTldr?.(
      'Ledger sync ships reconciliations.',
    );

    await expect(pending).rejects.toThrow(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
    expect(port.sent.filter((message) => message.type === 'set-project-tldr-request')).toHaveLength(
      1,
    );
  });

  it('rejects a pending set-project-tldr request on a malformed response', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    port.sent.length = 0;
    const pending = sessions[0]?.options.requestSetProjectTldr?.(
      'Ledger sync ships reconciliations.',
    );
    const request = port.sent.find((message) => message.type === 'set-project-tldr-request');
    if (request?.type !== 'set-project-tldr-request') {
      throw new Error('expected a set-project-tldr request');
    }

    port.emit({
      type: 'set-project-tldr-response',
      requestId: request.requestId,
      payload: '',
    } as unknown as MainToWorkerMessage);

    await expect(pending).rejects.toThrow(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
  });

  it('rejects pending and later set-project-tldr requests after the worker stops or exits', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    const exits: number[] = [];
    runSessionWorker({ port, startSession, exitProcess: (code) => exits.push(code) });
    port.emit(startMessage());
    await tick();
    const requestSetProjectTldr = sessions[0]?.options.requestSetProjectTldr;
    if (requestSetProjectTldr === undefined) {
      throw new Error('worker did not pass a set_project_tldr requester to pi');
    }
    const pending = requestSetProjectTldr('Ledger sync ships reconciliations.');
    const request = port.sent.find((message) => message.type === 'set-project-tldr-request');
    if (request?.type !== 'set-project-tldr-request') {
      throw new Error('expected a set-project-tldr request');
    }
    port.emit({
      type: 'set-project-tldr-response',
      requestId: request.requestId + 1,
      payload: '{"status":"saved"}',
    });

    port.emit({ type: 'stop' });
    await expect(pending).rejects.toThrow(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
    await tick();
    expect(exits).toEqual([0]);

    await expect(requestSetProjectTldr('Ledger sync ships reconciliations.')).rejects.toThrow(
      PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
    );
  });

  it('rejects a set-project-tldr request when the worker has already exited', async () => {
    const port = createFakePort();
    const { startSession, sessions } = createStarter();
    runSessionWorker({ port, startSession, exitProcess: () => undefined });
    port.emit(startMessage());
    await tick();
    sessions[0]?.resolveDone();
    await tick();
    port.sent.length = 0;

    await expect(
      sessions[0]?.options.requestSetProjectTldr?.('Ledger sync ships reconciliations.'),
    ).rejects.toThrow(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT);
    expect(port.sent.filter((message) => message.type === 'set-project-tldr-request')).toEqual([]);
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
