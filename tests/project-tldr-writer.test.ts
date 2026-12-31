import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createProjectTldrWriterRunner,
  defaultProjectTldrWriterRunner,
} from '../src/main/project-tldr-writer-host';
import type { ProjectTldrWriterProcess } from '../src/main/project-tldr-writer-host';
import {
  parseProjectTldrWriterResponseMessage,
  parseProjectTldrWriterRunMessage,
  unwrapUtilityMessage,
} from '../src/main/project-tldr-writer-protocol';
import {
  runProjectTldrWriterPrompt,
  startProjectTldrWriter,
} from '../src/main/project-tldr-writer';

interface MockPiState {
  agentDir: string;
  resourceLoaderOptions: unknown;
  settingsCreateCalls: { readonly cwd: string; readonly agentDir: string }[];
  inMemoryCwds: string[];
  sessionOptions: unknown;
  promptCalls: { readonly prompt: string; readonly options: unknown }[];
  reloadCalls: number;
  disposeCalls: number;
  lastText: string | undefined;
  promptError: Error | null;
}

const mockState = vi.hoisted((): { fork: ReturnType<typeof vi.fn>; pi: MockPiState } => ({
  fork: vi.fn(),
  pi: {
    agentDir: '',
    resourceLoaderOptions: null,
    settingsCreateCalls: [],
    inMemoryCwds: [],
    sessionOptions: null,
    promptCalls: [],
    reloadCalls: 0,
    disposeCalls: 0,
    lastText: undefined,
    promptError: null,
  },
}));

vi.mock('electron', () => ({
  utilityProcess: { fork: mockState.fork },
}));

vi.mock('@earendil-works/pi-coding-agent', () => {
  class DefaultResourceLoader {
    constructor(options: unknown) {
      mockState.pi.resourceLoaderOptions = options;
    }

    reload(): Promise<void> {
      mockState.pi.reloadCalls += 1;
      return Promise.resolve();
    }
  }

  const SettingsManager = {
    create(cwd: string, agentDir: string): { readonly cwd: string; readonly agentDir: string } {
      const settings = { cwd, agentDir };
      mockState.pi.settingsCreateCalls.push(settings);
      return settings;
    },
  };

  const SessionManager = {
    inMemory(cwd: string): { readonly inMemory: true; readonly cwd: string } {
      mockState.pi.inMemoryCwds.push(cwd);
      return { inMemory: true, cwd };
    },
  };

  function createAgentSession(options: unknown): {
    readonly session: {
      prompt(text: string, promptOptions: unknown): Promise<void>;
      getLastAssistantText(): string | undefined;
      dispose(): void;
    };
  } {
    mockState.pi.sessionOptions = options;
    return {
      session: {
        prompt(text: string, promptOptions: unknown): Promise<void> {
          mockState.pi.promptCalls.push({ prompt: text, options: promptOptions });
          if (mockState.pi.promptError !== null) {
            return Promise.reject(mockState.pi.promptError);
          }
          return Promise.resolve();
        },
        getLastAssistantText: () => mockState.pi.lastText,
        dispose: () => {
          mockState.pi.disposeCalls += 1;
        },
      },
    };
  }

  return {
    getAgentDir: (): string => mockState.pi.agentDir,
    DefaultResourceLoader,
    SettingsManager,
    SessionManager,
    createAgentSession,
  };
});

const cleanups: (() => void)[] = [];

beforeEach(() => {
  mockState.fork.mockReset();
  mockState.pi.resourceLoaderOptions = null;
  mockState.pi.settingsCreateCalls = [];
  mockState.pi.inMemoryCwds = [];
  mockState.pi.sessionOptions = null;
  mockState.pi.promptCalls = [];
  mockState.pi.reloadCalls = 0;
  mockState.pi.disposeCalls = 0;
  mockState.pi.lastText = 'Ledger sync ships payouts now.';
  mockState.pi.promptError = null;
  const agentDir = mkdtempSync(path.join(tmpdir(), 'pocockpit-writer-agent-'));
  cleanups.push(() => {
    rmSync(agentDir, { recursive: true, force: true });
  });
  mockState.pi.agentDir = agentDir;
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

async function tick(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 500): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('timed out waiting for condition');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

interface FakeWriterProcess {
  readonly process: ProjectTldrWriterProcess;
  readonly posted: unknown[];
  emitMessage(message: unknown): void;
  emitExit(code: number): void;
  isKilled(): boolean;
}

function createFakeWriterProcess(): FakeWriterProcess {
  const posted: unknown[] = [];
  const messageListeners: ((message: unknown) => void)[] = [];
  const exitListeners: ((code: number) => void)[] = [];
  let killed = false;
  const process = {
    postMessage: (message: unknown): void => {
      posted.push(message);
    },
    on: (event: string, listener: (arg: never) => void): void => {
      if (event === 'message') {
        messageListeners.push(listener as (message: unknown) => void);
      }
      if (event === 'exit') {
        exitListeners.push(listener as (code: number) => void);
      }
    },
    kill: (): void => {
      killed = true;
    },
  } as unknown as ProjectTldrWriterProcess;
  return {
    process,
    posted,
    emitMessage: (message) => {
      for (const listener of messageListeners) {
        listener(message);
      }
    },
    emitExit: (code) => {
      for (const listener of exitListeners) {
        listener(code);
      }
    },
    isKilled: () => killed,
  };
}

function runnerRequest(overrides: { readonly signal?: AbortSignal } = {}) {
  return {
    projectId: 'p_acme',
    cwd: '/work/acme',
    prompt: 'Write the Project TLDR.',
    signal: overrides.signal ?? new AbortController().signal,
  };
}

describe('Project TLDR writer process message protocol', () => {
  it('unwraps parent-port { data } envelopes and plain messages', () => {
    const plain = { type: 'run', prompt: 'Write it', cwd: null };
    expect(unwrapUtilityMessage(plain)).toBe(plain);
    expect(unwrapUtilityMessage({ data: plain })).toBe(plain);
    expect(unwrapUtilityMessage('raw')).toBe('raw');
    expect(unwrapUtilityMessage(null)).toBeNull();
  });

  it('parses valid run messages and rejects malformed ones', () => {
    expect(
      parseProjectTldrWriterRunMessage({ type: 'run', prompt: 'Write it', cwd: '/work' }),
    ).toEqual({
      type: 'run',
      prompt: 'Write it',
      cwd: '/work',
    });
    expect(parseProjectTldrWriterRunMessage({ type: 'run', prompt: 'Write it' })).toEqual({
      type: 'run',
      prompt: 'Write it',
      cwd: null,
    });
    for (const value of [
      null,
      'text',
      [],
      { type: 'other', prompt: 'Write it' },
      { type: 'run' },
      { type: 'run', prompt: '   ', cwd: null },
      { type: 'run', prompt: 'Write it', cwd: 7 },
    ]) {
      expect(parseProjectTldrWriterRunMessage(value)).toBeNull();
    }
  });

  it('parses result and error messages and falls back for an empty error message', () => {
    expect(parseProjectTldrWriterResponseMessage({ type: 'result', text: 'Answer' })).toEqual({
      type: 'result',
      text: 'Answer',
    });
    expect(parseProjectTldrWriterResponseMessage({ type: 'error', message: 'model down' })).toEqual(
      { type: 'error', message: 'model down' },
    );
    expect(parseProjectTldrWriterResponseMessage({ type: 'error' })).toEqual({
      type: 'error',
      message: 'Project TLDR writer failed.',
    });
    for (const value of [null, 'text', [], { type: 'result' }, { type: 'other' }]) {
      expect(parseProjectTldrWriterResponseMessage(value)).toBeNull();
    }
  });
});

describe('defaultProjectTldrWriterRunner process handling', () => {
  it('forks the bundled writer entry with the Project service name and posts the run prompt', async () => {
    const fake = createFakeWriterProcess();
    mockState.fork.mockResolvedValue(fake.process);
    const promise = defaultProjectTldrWriterRunner(runnerRequest());
    await tick();
    expect(mockState.fork).toHaveBeenCalledWith(
      expect.stringMatching(/project-tldr-writer\.js$/u),
      [],
      { serviceName: 'pocockpit-tldr-p_acme' },
    );
    expect(fake.posted).toEqual([
      { type: 'run', prompt: 'Write the Project TLDR.', cwd: '/work/acme' },
    ]);
    fake.emitMessage({ data: { type: 'result', text: 'Ledger sync ships payouts now.' } });
    await expect(promise).resolves.toBe('Ledger sync ships payouts now.');
    expect(fake.isKilled()).toBe(true);
  });

  it('rejects on an error message, a process exit and a launch failure', async () => {
    const errorFake = createFakeWriterProcess();
    const errorPromise = createProjectTldrWriterRunner(() => Promise.resolve(errorFake.process))(
      runnerRequest(),
    );
    await tick();
    errorFake.emitMessage({ data: { type: 'error', message: 'model down' } });
    await expect(errorPromise).rejects.toThrow('model down');
    expect(errorFake.isKilled()).toBe(true);

    const exitFake = createFakeWriterProcess();
    const exitPromise = createProjectTldrWriterRunner(() => Promise.resolve(exitFake.process))(
      runnerRequest(),
    );
    await tick();
    exitFake.emitExit(7);
    await expect(exitPromise).rejects.toThrow('Project TLDR writer exited with code 7.');
    expect(exitFake.isKilled()).toBe(true);

    const launchPromise = createProjectTldrWriterRunner(() =>
      Promise.reject(new Error('utilityProcess unavailable')),
    )(runnerRequest());
    await expect(launchPromise).rejects.toThrow('utilityProcess unavailable');
  });

  it('rejects when aborted before launch and kills the child when aborted in flight', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const fork = vi.fn();
    await expect(
      createProjectTldrWriterRunner(fork)(runnerRequest({ signal: preAborted.signal })),
    ).rejects.toThrow('Project TLDR writer cancelled.');
    expect(fork).not.toHaveBeenCalled();

    const fake = createFakeWriterProcess();
    const controller = new AbortController();
    const promise = createProjectTldrWriterRunner(() => Promise.resolve(fake.process))(
      runnerRequest({ signal: controller.signal }),
    );
    await tick();
    controller.abort();
    await expect(promise).rejects.toThrow('Project TLDR writer cancelled.');
    expect(fake.isKilled()).toBe(true);
    fake.emitMessage({ type: 'result', text: 'Late answer.' });
  });
});

describe('Project TLDR writer pi session setup', () => {
  it('runs one in-memory, tool-less prompt and disposes the session', async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'pocockpit-writer-work-'));
    cleanups.push(() => {
      rmSync(workDir, { recursive: true, force: true });
    });
    const result = await runProjectTldrWriterPrompt('Write the Project TLDR.', workDir);
    expect(result).toBe('Ledger sync ships payouts now.');
    expect(mockState.pi.settingsCreateCalls).toEqual([
      { cwd: workDir, agentDir: mockState.pi.agentDir },
    ]);
    expect(mockState.pi.resourceLoaderOptions).toEqual({
      cwd: workDir,
      agentDir: mockState.pi.agentDir,
      settingsManager: { cwd: workDir, agentDir: mockState.pi.agentDir },
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPrompt: expect.stringContaining('Project TLDR') as unknown,
    });
    expect(mockState.pi.reloadCalls).toBe(1);
    expect(mockState.pi.inMemoryCwds).toEqual([workDir]);
    expect(mockState.pi.sessionOptions).toEqual({
      cwd: workDir,
      agentDir: mockState.pi.agentDir,
      settingsManager: { cwd: workDir, agentDir: mockState.pi.agentDir },
      resourceLoader: expect.anything() as unknown,
      sessionManager: { inMemory: true, cwd: workDir },
      noTools: 'all',
    });
    expect(mockState.pi.promptCalls).toEqual([
      { prompt: 'Write the Project TLDR.', options: { expandPromptTemplates: false } },
    ]);
    expect(mockState.pi.disposeCalls).toBe(1);
  });

  it('disposes the session and rejects when the model returns no text or errors', async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), 'pocockpit-writer-work-'));
    cleanups.push(() => {
      rmSync(workDir, { recursive: true, force: true });
    });
    mockState.pi.lastText = '   ';
    await expect(runProjectTldrWriterPrompt('Write it.', workDir)).rejects.toThrow(
      'Project TLDR writer returned no response.',
    );
    expect(mockState.pi.disposeCalls).toBe(1);

    mockState.pi.promptError = new Error('model unavailable');
    await expect(runProjectTldrWriterPrompt('Write it.', workDir)).rejects.toThrow(
      'model unavailable',
    );
    expect(mockState.pi.disposeCalls).toBe(2);
  });
});

describe('project-tldr-writer utility entry', () => {
  function createFakePort(): {
    readonly port: {
      postMessage(message: unknown): void;
      on(event: 'message', listener: (event: unknown) => void): void;
    };
    readonly posted: unknown[];
    emit(event: unknown): void;
  } {
    const posted: unknown[] = [];
    const listeners: ((event: unknown) => void)[] = [];
    return {
      port: {
        postMessage: (message) => {
          posted.push(message);
        },
        on: (_event, listener) => {
          listeners.push(listener);
        },
      },
      posted,
      emit: (event) => {
        for (const listener of listeners) {
          listener(event);
        }
      },
    };
  }

  it('posts the result, exits 0 and accepts a nested data envelope run message', async () => {
    const fake = createFakePort();
    const calls: { readonly prompt: string; readonly cwd: string | null }[] = [];
    const exits: number[] = [];
    startProjectTldrWriter(fake.port, {
      runPrompt: (prompt, cwd) => {
        calls.push({ prompt, cwd });
        return Promise.resolve('Ledger sync ships payouts now.');
      },
      exit: (code) => exits.push(code),
    });
    fake.emit({ data: { type: 'run', prompt: 'Write it', cwd: '/work/acme' } });
    await tick();
    expect(calls).toEqual([{ prompt: 'Write it', cwd: '/work/acme' }]);
    expect(fake.posted).toEqual([{ type: 'result', text: 'Ledger sync ships payouts now.' }]);
    await waitFor(() => exits.length > 0);
    expect(exits).toEqual([0]);
  });

  it('posts the error message and exits 1 when the prompt fails', async () => {
    const fake = createFakePort();
    const exits: number[] = [];
    startProjectTldrWriter(fake.port, {
      runPrompt: () => Promise.reject(new Error('model down')),
      exit: (code) => exits.push(code),
    });
    fake.emit({ type: 'run', prompt: 'Write it', cwd: null });
    await tick();
    expect(fake.posted).toEqual([{ type: 'error', message: 'model down' }]);
    await waitFor(() => exits.length > 0);
    expect(exits).toEqual([1]);
  });

  it('ignores malformed run messages', async () => {
    const fake = createFakePort();
    const runPrompt = vi.fn(() => Promise.resolve('Should not run.'));
    const exits: number[] = [];
    startProjectTldrWriter(fake.port, {
      runPrompt,
      exit: (code) => exits.push(code),
    });
    for (const event of [
      null,
      'text',
      { type: 'other', prompt: 'Write it' },
      { type: 'run', prompt: '' },
      { type: 'run', prompt: 'Write it', cwd: 7 },
      { data: { type: 'run', prompt: '   ' } },
    ]) {
      fake.emit(event);
    }
    await tick();
    expect(runPrompt).not.toHaveBeenCalled();
    expect(fake.posted).toEqual([]);
    expect(exits).toEqual([]);
  });
});
