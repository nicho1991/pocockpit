import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionAPI, ExtensionToolContext } from '@earendil-works/pi-coding-agent';
import type { Terminal } from '@earendil-works/pi-tui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ARTIFACT_HARNESS_NOTE, PRESENT_ARTIFACT_TOOL_NAME } from '../src/main/artifact-extension';
import {
  PROJECT_TLDR_HARNESS_NOTE,
  PROJECT_TLDR_SET_SAVED_TEXT,
} from '../src/main/project-extension';
import { SUBMIT_PROMPT_INIT_TIMEOUT_MS, startPiSession } from '../src/main/pi-runtime';
import {
  QUESTIONNAIRE_HARNESS_NOTE,
  QUESTIONNAIRE_TOOL_NAME,
} from '../src/main/questionnaire-extension';
import { TALK_HARNESS_NOTE, TALK_TOOL_NAME } from '../src/main/conversation-extension';
import type { ConversationMeter } from '../src/shared/conversation';
import {
  RETRO_HARNESS_NOTE,
  RETRO_UNAVAILABLE_TEXT,
  createRetroExtension,
  RETRO_TOOL_NAME,
} from '../src/main/retro-extension';
import type { RetroInput, RetroRecord } from '../src/shared/retro';
import type { QuestionnaireInput, QuestionnaireRecord } from '../src/shared/questionnaire';
import { SANDBOX_PROMPT_TEXT, SANDBOX_TOOL_NAMES } from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import type { PiSessionEvent, PiSessionHandle } from '../src/main/pi-runtime';
import type { Artifact } from '../src/shared/artifact';
import type { ProjectSummary } from '../src/shared/project';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_NOTES_UNGROUPED_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
  projectPromptContext,
} from '../src/shared/project-context';
import { createFakeExtensionApi } from './fake-extension-api';
import type { FakeExtensionApi } from './fake-extension-api';

function artifactExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) => typeof candidate === 'function' && candidate.name === 'artifactExtension',
  );
  if (factory === undefined) {
    throw new Error('artifact extension factory was not registered');
  }
  return factory;
}

function sandboxExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) => typeof candidate === 'function' && candidate.name === 'sandboxExtension',
  );
  if (factory === undefined) {
    throw new Error('sandbox extension factory was not registered');
  }
  return factory;
}

function questionnaireExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) => typeof candidate === 'function' && candidate.name === 'questionnaireExtension',
  );
  if (factory === undefined) {
    throw new Error('Questionnaire extension factory was not registered');
  }
  return factory;
}

function talkExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) => typeof candidate === 'function' && candidate.name === 'talkExtension',
  );
  if (factory === undefined) {
    throw new Error('talk extension factory was not registered');
  }
  return factory;
}

function projectExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) => typeof candidate === 'function' && candidate.name === 'projectExtension',
  );
  if (factory === undefined) {
    throw new Error('Project extension factory was not registered');
  }
  return factory;
}

function skillAutocompleteExtensionFactory(): unknown {
  const factories = piState.resourceLoaderOptions?.extensionFactories ?? [];
  const factory = factories.find(
    (candidate) =>
      typeof candidate === 'function' && candidate.name === 'skillAutocompleteExtension',
  );
  if (factory === undefined) {
    throw new Error('Skill autocomplete extension factory was not registered');
  }
  return factory;
}

async function runArtifactFactory(fake: FakeExtensionApi): Promise<void> {
  await (artifactExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
}

interface FakeSession {
  file: string | undefined;
  streaming: boolean;
  queue: { steering: string[]; followUp: string[] };
  queueCalls: string[];
  renamed: string[];
  sessionManager?: {
    getSessionFile?: () => string | undefined;
    getSessionId?: () => string;
    getLeafId?: () => string | null;
    getEntryCount?: () => number;
  };
  model?: unknown;
  routedModel?: { readonly model?: unknown };
  getSessionStats?: () => unknown;
  getContextUsage?: () => unknown;
  emit(event: { readonly type: string; [key: string]: unknown }): void;
}

interface FakeRuntime {
  readonly diagnostics: string[];
  readonly modelFallbackMessage: string | undefined;
  session?: FakeSession;
  rebindSession?: ((session: FakeSession) => Promise<void>) | undefined;
  rebindCalls: number;
  setRebindSession(rebind?: (session: FakeSession) => Promise<void>): void;
  triggerRebind(session: FakeSession): Promise<void>;
  takeUnreportedDiagnostics(): string[];
  dispose(): Promise<void>;
}

interface PiMockState {
  agentDir: string;
  runtime: FakeRuntime | null;
  interactiveRuntime: FakeRuntime | null;
  interactiveOptions: Record<string, unknown> | null;
  runtimeOptions: { readonly cwd: string; readonly agentDir: string } | null;
  createdCwd: string | null;
  createdSessionDir: unknown;
  createdOptions: { readonly id?: string } | null;
  openedPath: string | null;
  stopCalls: number;
  disposeCalls: number;
  throwOnConstruct: Error | null;
  initImpl: () => Promise<void>;
  runImpl: () => Promise<void>;
  editorTexts: string[];
  editorSubmits: number;
  providerCommands: unknown;
  interactiveSession: unknown;
  resourceLoaderOptions: ResourceLoaderOptionsCapture | null;
  applyOverridesCalls: Record<string, unknown>[];
}

interface ResourceLoaderOptionsCapture {
  readonly extensionFactories?: readonly unknown[];
  readonly appendSystemPrompt?: readonly string[];
  readonly skillsOverride?: (base: {
    readonly skills: readonly { readonly name: string }[];
    readonly diagnostics: readonly unknown[];
  }) => {
    readonly skills: readonly { readonly name: string }[];
    readonly diagnostics: readonly unknown[];
  };
}

const piState = vi.hoisted((): PiMockState => ({
  agentDir: '',
  runtime: null,
  interactiveRuntime: null,
  interactiveOptions: null,
  runtimeOptions: null,
  createdCwd: null,
  createdSessionDir: null,
  createdOptions: null,
  openedPath: null,
  stopCalls: 0,
  disposeCalls: 0,
  throwOnConstruct: null,
  initImpl: () => Promise.resolve(),
  runImpl: () => Promise.resolve(),
  editorTexts: [],
  editorSubmits: 0,
  providerCommands: [],
  interactiveSession: null,
  resourceLoaderOptions: null,
  applyOverridesCalls: [],
}));

vi.mock('@earendil-works/pi-coding-agent', () => {
  class InteractiveMode {
    readonly defaultEditor: {
      setText(value: string): void;
      submitValue(): void;
    };

    constructor(runtime: FakeRuntime, options: Record<string, unknown>) {
      piState.interactiveRuntime = runtime;
      piState.interactiveOptions = options;
      if (piState.throwOnConstruct !== null) {
        throw piState.throwOnConstruct;
      }
      this.defaultEditor = {
        setText: (value) => {
          piState.editorTexts.push(value);
        },
        submitValue: () => {
          piState.editorSubmits += 1;
        },
      };
    }

    async init(): Promise<void> {
      await piState.initImpl();
    }

    async run(): Promise<void> {
      await piState.runImpl();
    }

    get session(): unknown {
      return piState.interactiveSession;
    }

    createBaseAutocompleteProvider(): { commands: unknown } {
      return { commands: piState.providerCommands };
    }

    stop(): void {
      piState.stopCalls += 1;
    }
  }

  return {
    getAgentDir: (): string => piState.agentDir,
    SettingsManager: {
      create: () => ({
        getGlobalSettings: () => ({}),
        getProjectSettings: () => ({}),
        applyOverrides: () => undefined,
      }),
    },
    SessionManager: {
      create: (cwd: string, sessionDir?: unknown, options?: { readonly id?: string }) => {
        piState.createdCwd = cwd;
        piState.createdSessionDir = sessionDir;
        piState.createdOptions = options ?? null;
        return { cwd };
      },
      open: (sessionPath: string) => {
        piState.openedPath = sessionPath;
        return { path: sessionPath };
      },
    },
    createCodemodeExtension: () => ({}),
    createToolSearchExtension: () => ({}),
    createMcpExtension: () => ({}),
    createAgentSessionServices: (options: {
      readonly resourceLoaderOptions?: ResourceLoaderOptionsCapture;
    }) => {
      piState.resourceLoaderOptions = options.resourceLoaderOptions ?? null;
      return Promise.resolve({
        settingsManager: {
          applyOverrides: (overrides: Record<string, unknown>) => {
            piState.applyOverridesCalls.push(overrides);
          },
        },
        diagnostics: [],
      });
    },
    createAgentSessionFromServices: () => Promise.resolve({}),
    createAgentSessionRuntime: (
      createRuntime: (args: {
        readonly cwd: string;
        readonly agentDir: string;
      }) => Promise<unknown>,
      options: { readonly cwd: string; readonly agentDir: string },
    ): Promise<FakeRuntime> => {
      piState.runtimeOptions = options;
      const runtime = piState.runtime;
      if (runtime === null) {
        return Promise.reject(new Error('fake pi runtime is not configured'));
      }
      return createRuntime({ cwd: options.cwd, agentDir: options.agentDir }).then(() => runtime);
    },
    InteractiveMode,
  };
});

interface ProcessExitSlot {
  exit: (code?: number | string | null) => unknown;
}

const exitSlot = process as unknown as ProcessExitSlot;
const originalExit = exitSlot.exit;
const projectDirectory = '/home/user/pi-project';
const terminalStub = {} as unknown as Terminal;
const activeSessions: PiSessionHandle[] = [];
let agentRoot = '';
let sentinelExitCalls: (number | string | null | undefined)[] = [];

function expectExitRestored(): void {
  sentinelExitCalls = [];
  exitSlot.exit(0);
  expect(sentinelExitCalls).toEqual([0]);
}

function createFakeSession(
  file = '/pi/a1.jsonl',
  initialQueue: { steering: string[]; followUp: string[] } = {
    steering: ['steer-1'],
    followUp: ['follow-1'],
  },
): FakeSession {
  const listeners = new Set<(event: { readonly type: string }) => void>();
  const session: FakeSession = {
    file,
    streaming: false,
    queue: { steering: [...initialQueue.steering], followUp: [...initialQueue.followUp] },
    queueCalls: [],
    renamed: [],
    emit(event) {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
  };
  const emitQueue = (): void => {
    session.emit({ type: 'queue_update', ...session.queue });
  };
  return Object.assign(session, {
    getSessionFile: () => session.file,
    getSessionId: () => 'a1',
    get isStreaming() {
      return session.streaming;
    },
    getSteeringMessages: () => session.queue.steering,
    getFollowUpMessages: () => session.queue.followUp,
    clearQueue: () => {
      const cleared = {
        steering: [...session.queue.steering],
        followUp: [...session.queue.followUp],
      };
      session.queue.steering = [];
      session.queue.followUp = [];
      session.queueCalls.push('clearQueue');
      emitQueue();
      return cleared;
    },
    steer: (text: string) => {
      session.queue.steering.push(text);
      session.queueCalls.push(`steer:${text}`);
      emitQueue();
      return Promise.resolve('queued');
    },
    followUp: (text: string) => {
      session.queue.followUp.push(text);
      session.queueCalls.push(`followUp:${text}`);
      emitQueue();
      return Promise.resolve('queued');
    },
    setSessionName: (name: string) => {
      session.renamed.push(name);
    },
    subscribe: (listener: (event: { readonly type: string }) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
}

function createFakeRuntime(
  options: {
    readonly diagnostics?: string[];
    readonly modelFallbackMessage?: string;
    readonly disposeError?: Error;
    readonly session?: FakeSession;
  } = {},
): FakeRuntime {
  const diagnostics = options.diagnostics ?? [];
  const runtime: FakeRuntime = {
    diagnostics,
    modelFallbackMessage: options.modelFallbackMessage,
    ...(options.session !== undefined ? { session: options.session } : {}),
    rebindSession: undefined,
    rebindCalls: 0,
    setRebindSession(rebind) {
      runtime.rebindSession = rebind;
    },
    triggerRebind(session) {
      runtime.session = session;
      runtime.rebindCalls += 1;
      return runtime.rebindSession?.(session) ?? Promise.resolve();
    },
    takeUnreportedDiagnostics: () => diagnostics,
    dispose: (): Promise<void> => {
      piState.disposeCalls += 1;
      if (options.disposeError !== undefined) {
        return Promise.reject(options.disposeError);
      }
      return Promise.resolve();
    },
  };
  return runtime;
}

function requireInteractiveRuntime(): FakeRuntime {
  const runtime = piState.interactiveRuntime;
  if (runtime === null) {
    throw new Error('InteractiveMode was not constructed with a runtime');
  }
  return runtime;
}

function requireInteractiveOptions(): Record<string, unknown> {
  const options = piState.interactiveOptions;
  if (options === null) {
    throw new Error('InteractiveMode was not constructed with options');
  }
  return options;
}

async function startSession(): Promise<PiSessionHandle> {
  const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
  activeSessions.push(session);
  return session;
}

beforeEach(() => {
  agentRoot = mkdtempSync(path.join(tmpdir(), 'pocockpit-pi-'));
  sentinelExitCalls = [];
  exitSlot.exit = (code?: number | string | null) => {
    sentinelExitCalls.push(code);
    return undefined;
  };
  piState.agentDir = path.join(agentRoot, 'agent');
  piState.runtime = createFakeRuntime();
  piState.interactiveRuntime = null;
  piState.interactiveOptions = null;
  piState.runtimeOptions = null;
  piState.createdCwd = null;
  piState.createdSessionDir = null;
  piState.createdOptions = null;
  piState.openedPath = null;
  piState.stopCalls = 0;
  piState.disposeCalls = 0;
  piState.throwOnConstruct = null;
  piState.initImpl = () => Promise.resolve();
  piState.runImpl = () => Promise.resolve();
  piState.editorTexts = [];
  piState.editorSubmits = 0;
  piState.providerCommands = [];
  piState.interactiveSession = null;
  piState.resourceLoaderOptions = null;
  piState.applyOverridesCalls = [];
});

afterEach(async () => {
  for (const session of activeSessions.splice(0)) {
    try {
      await session.stop();
    } catch {
      // A failed test may already have restored the exit interception.
    }
  }
  exitSlot.exit = originalExit;
  vi.restoreAllMocks();
  rmSync(agentRoot, { recursive: true, force: true });
});

describe('preparePiEnvironment', () => {
  it('sets pi environment defaults and preserves explicit overrides', async () => {
    const keys = [
      'PI_SKIP_VERSION_CHECK',
      'COLORTERM',
      'PI_HYPERLINKS',
      'PI_IMAGE_PROTOCOL',
      'PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT',
    ] as const;
    const saved = new Map<string, string | undefined>(keys.map((key) => [key, process.env[key]]));
    try {
      delete process.env['PI_SKIP_VERSION_CHECK'];
      delete process.env['COLORTERM'];
      delete process.env['PI_HYPERLINKS'];
      delete process.env['PI_IMAGE_PROTOCOL'];
      delete process.env['PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT'];

      const { preparePiEnvironment } = await import('../src/main/pi-runtime');
      preparePiEnvironment();

      expect(process.env['PI_SKIP_VERSION_CHECK']).toBe('1');
      expect(process.env['COLORTERM']).toBe('truecolor');
      expect(process.env['PI_HYPERLINKS']).toBe('1');
      expect(process.env['PI_IMAGE_PROTOCOL']).toBe('none');
      const packageRoot = process.env['PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT'];
      expect(packageRoot).toBeDefined();
      expect(existsSync(path.join(packageRoot ?? '', 'package.json'))).toBe(true);

      process.env['COLORTERM'] = 'custom';
      preparePiEnvironment();
      expect(process.env['COLORTERM']).toBe('custom');
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) {
          Reflect.deleteProperty(process.env, key);
        } else {
          process.env[key] = value;
        }
      }
    }
  });
});

describe('startPiSession', () => {
  it('creates the agent directory and passes options to the pi runtime', async () => {
    piState.runtime = createFakeRuntime({
      diagnostics: ['startup diagnostic'],
      modelFallbackMessage: 'fallback model',
    });

    const session = await startSession();

    expect(existsSync(piState.agentDir)).toBe(true);
    expect(piState.runtimeOptions?.cwd).toBe(projectDirectory);
    expect(piState.runtimeOptions?.agentDir).toBe(piState.agentDir);
    const options = requireInteractiveOptions();
    expect(options['terminal']).toBe(terminalStub);
    expect(options['startupDiagnostics']).toEqual(['startup diagnostic']);
    expect(options['modelFallbackMessage']).toBe('fallback model');

    await session.stop();
  });

  it('registers the Artifact extension and harness note in the resource loader', async () => {
    const session = await startSession();

    expect(piState.resourceLoaderOptions?.appendSystemPrompt).toEqual([
      ARTIFACT_HARNESS_NOTE,
      QUESTIONNAIRE_HARNESS_NOTE,
      TALK_HARNESS_NOTE,
      RETRO_HARNESS_NOTE,
      PROJECT_TLDR_HARNESS_NOTE,
    ]);
    const artifactFactory = artifactExtensionFactory();
    const fakePi = createFakeExtensionApi();
    await (artifactFactory as (pi: ExtensionAPI) => void | Promise<void>)(fakePi.api);
    expect(fakePi.registered.map((tool) => tool.name)).toEqual([PRESENT_ARTIFACT_TOOL_NAME]);

    await session.stop();
  });

  it('filters disabled skills, pins the five-row autocomplete cap, and updates live presentation', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      skillPreferences: { order: 'commands', disabledSkills: ['hidden', 'grill-me'] },
    });
    activeSessions.push(session);

    expect(piState.applyOverridesCalls).toContainEqual({
      fullscreenScrollbar: 'always',
      autocompleteMaxVisible: 5,
    });
    const skillsOverride = piState.resourceLoaderOptions?.skillsOverride;
    if (skillsOverride === undefined) {
      throw new Error('skillsOverride was not registered');
    }
    const diagnostics = [{ type: 'warning', message: 'keep me' }];
    expect(
      skillsOverride({
        skills: [{ name: 'grill-me' }, { name: 'hidden' }, { name: 'notes' }],
        diagnostics,
      }),
    ).toEqual({ skills: [{ name: 'notes' }], diagnostics });

    const fake = createFakeExtensionApi();
    await (skillAutocompleteExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(
      fake.api,
    );
    const wrappers: ((current: unknown) => unknown)[] = [];
    const ctx = {
      ui: {
        addAutocompleteProvider: (factory: (current: unknown) => unknown) => {
          wrappers.push(factory);
        },
      },
    };
    await fake.startHandler?.({ type: 'session_start', reason: 'startup' }, ctx);
    expect(wrappers).toHaveLength(1);
    const baseProvider = {
      getSuggestions: () =>
        Promise.resolve({
          items: [
            { value: 'model', label: 'model', description: 'Select a model' },
            { value: 'skill:grill-me', label: 'skill:grill-me', description: '[skill] Grill' },
            { value: 'skill:notes', label: 'skill:notes', description: '[u] Notes' },
          ],
          prefix: '/',
        }),
      applyCompletion: () => ({ lines: [], cursorLine: 0, cursorCol: 0 }),
    };
    const wrapper = wrappers[0]?.(baseProvider) as {
      getSuggestions(
        lines: string[],
        cursorLine: number,
        cursorCol: number,
        options: { signal: AbortSignal },
      ): Promise<{ items: { value: string; description?: string }[] } | null>;
    };
    const signal = new AbortController().signal;
    const initial = await wrapper.getSuggestions(['/'], 0, 1, { signal });
    expect(initial?.items.map((item) => item.value)).toEqual(['model', 'skill:notes']);

    session.setSkillPresentation({ order: 'skills', disabledSkills: ['notes'] });
    const updated = await wrapper.getSuggestions(['/'], 0, 1, { signal });
    expect(updated?.items.map((item) => item.value)).toEqual(['skill:grill-me', 'model']);
    expect(updated?.items[0]?.description).toBe('Skill — Grill');
    expect(
      skillsOverride({
        skills: [{ name: 'grill-me' }, { name: 'notes' }],
        diagnostics: [],
      }).skills.map((skill) => skill.name),
    ).toEqual(['grill-me']);
    await session.stop();
  });

  it('registers the Questionnaire extension and harness note in the resource loader', async () => {
    const inputs: QuestionnaireInput[] = [];
    const record: QuestionnaireRecord = {
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: 'One' },
        { prompt: 'Second?', answer: '' },
      ],
      createdAt: '2026-12-30T10:00:00.000Z',
      resolvedAt: '2026-12-30T10:05:00.000Z',
    };
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      requestQuestionnaire: (input) => {
        inputs.push(input);
        return Promise.resolve(record);
      },
    });
    activeSessions.push(session);

    expect(piState.resourceLoaderOptions?.appendSystemPrompt).toEqual([
      ARTIFACT_HARNESS_NOTE,
      QUESTIONNAIRE_HARNESS_NOTE,
      TALK_HARNESS_NOTE,
      RETRO_HARNESS_NOTE,
      PROJECT_TLDR_HARNESS_NOTE,
    ]);
    const fake = createFakeExtensionApi();
    await (questionnaireExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    expect(fake.registered.map((tool) => tool.name)).toEqual([QUESTIONNAIRE_TOOL_NAME]);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('questionnaire tool was not registered');
    }
    const result = await tool.execute(
      'call-1',
      { questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(inputs).toEqual([{ questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] }]);
    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ id: 'q-1', status: 'Answered' });
    await session.stop();
  });

  it('rejects questionnaire calls with a clear error when no worker requester is passed', async () => {
    const session = await startSession();
    const fake = createFakeExtensionApi();
    await (questionnaireExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('questionnaire tool was not registered');
    }

    const result = await tool.execute(
      'call-1',
      { questions: [{ prompt: 'First?' }, { prompt: 'Second?' }] },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );

    expect(result.isError).toBe(true);
    expect(
      result.content.map((entry) => (entry.type === 'text' ? entry.text : '')).join(''),
    ).toContain('unavailable');
    await session.stop();
  });

  it('appends a Questionnaire harness note covering the two-Question rule, chat deferral, subagent wait, and optional recommendation', () => {
    const note = QUESTIONNAIRE_HARNESS_NOTE.toLowerCase();
    expect(QUESTIONNAIRE_HARNESS_NOTE).toContain(QUESTIONNAIRE_TOOL_NAME);
    expect(note).toContain('two or more');
    expect(note).toContain('single questions stay in ordinary chat');
    expect(note).toContain('one questionnaire');
    expect(note).toContain('subagent');
    expect(note).toContain('wait');
    expect(note).toContain('de-duplicate');
    expect(note).toContain('recommendation');
    expect(note).toContain('partial');
    expect(note).toContain('terminal tui');
  });

  it('registers the Conversation talk extension and harness note, forwarding message calls', async () => {
    const messages: string[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      requestConversationMessage: (text) => {
        messages.push(text);
      },
    });
    activeSessions.push(session);

    expect(piState.resourceLoaderOptions?.appendSystemPrompt).toEqual([
      ARTIFACT_HARNESS_NOTE,
      QUESTIONNAIRE_HARNESS_NOTE,
      TALK_HARNESS_NOTE,
      RETRO_HARNESS_NOTE,
      PROJECT_TLDR_HARNESS_NOTE,
    ]);
    const fake = createFakeExtensionApi();
    await (talkExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    expect(fake.registered.map((tool) => tool.name)).toEqual([TALK_TOOL_NAME]);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('talk tool was not registered');
    }
    const result = await tool.execute(
      'call-1',
      { mode: 'message', text: 'Working on it.' },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(result.isError).toBe(false);
    expect(messages).toEqual(['Working on it.']);
    await session.stop();
  });

  it('registers the Retro extension and harness note in the resource loader', async () => {
    const inputs: RetroInput[] = [];
    const record: RetroRecord = {
      id: 'r-1',
      status: 'Dismissed',
      context: 'Wrap-up findings',
      items: [{ title: 'Tighten the seam', finding: 'Two modules own the same state.' }],
      createdAt: '2026-12-30T10:00:00.000Z',
      resolvedAt: '2026-12-30T10:05:00.000Z',
    };
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      requestRetro: (input) => {
        inputs.push(input);
        return Promise.resolve(record);
      },
    });
    activeSessions.push(session);

    expect(piState.resourceLoaderOptions?.appendSystemPrompt).toEqual([
      ARTIFACT_HARNESS_NOTE,
      QUESTIONNAIRE_HARNESS_NOTE,
      TALK_HARNESS_NOTE,
      RETRO_HARNESS_NOTE,
      PROJECT_TLDR_HARNESS_NOTE,
    ]);
    const retroFactory = piState.resourceLoaderOptions?.extensionFactories?.find(
      (candidate) => typeof candidate === 'function' && candidate.name === 'retroExtension',
    );
    if (retroFactory === undefined) {
      throw new Error('retro extension factory was not registered');
    }
    const fake = createFakeExtensionApi();
    await (retroFactory as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    expect(fake.registered.map((tool) => tool.name)).toEqual([RETRO_TOOL_NAME]);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('retro tool was not registered');
    }
    const result = await tool.execute(
      'call-1',
      { items: [{ title: 'Tighten the seam', finding: 'Two modules own the same state.' }] },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(inputs).toEqual([
      { items: [{ title: 'Tighten the seam', finding: 'Two modules own the same state.' }] },
    ]);
    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({ id: 'r-1', status: 'Dismissed' });
    await session.stop();
  });

  it('rejects retro calls with a clear error when no worker requester is passed', async () => {
    const session = await startSession();
    const fake = createFakeExtensionApi();
    await createRetroExtension({
      requestRetro: () => Promise.reject(new Error(RETRO_UNAVAILABLE_TEXT)),
    })(fake.api);
    const tool = fake.registered[0];
    if (tool === undefined) {
      throw new Error('retro tool was not registered');
    }

    const result = await tool.execute(
      'call-1',
      { items: [{ title: 'Tighten the seam', finding: 'Two modules own the same state.' }] },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );

    expect(result.isError).toBe(true);
    expect(
      result.content.map((entry) => (entry.type === 'text' ? entry.text : '')).join(''),
    ).toContain('unavailable');
    await session.stop();
  });

  it('appends a Retro harness note covering the tool and the severity-order rule', () => {
    const note = RETRO_HARNESS_NOTE.toLowerCase();
    expect(RETRO_HARNESS_NOTE).toContain(RETRO_TOOL_NAME);
    expect(note).toContain('retro items stay in the order you present them');
    expect(note).toContain('severity order');
    expect(note).toContain('subagent');
    expect(note).toContain('recommendation');
  });

  it('registers the Project extension with live prompt context, current_project, all_projects, project_notes, set_project_tldr and project_tldr tools', async () => {
    let project: ProjectSummary | null = { id: 'p_acme', name: 'Acme', archived: false };
    let payload = '{"projects":[{"id":"p_acme","name":"Acme"}],"sessions":[]}';
    let notesPayload =
      '{"status":"project","project":{"id":"p_acme","name":"Acme"},"notes":"Ship small PRs."}';
    const tldrParagraph =
      'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
    let tldrPayload = JSON.stringify({
      status: 'project',
      project: { id: 'p_acme', name: 'Acme' },
      paragraph: tldrParagraph,
    });
    let requests = 0;
    const filters: ({ readonly projectId?: string } | undefined)[] = [];
    let notesRequests = 0;
    let tldrRequests = 0;
    const setTldrCalls: string[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      projectContext: () => project,
      requestProjectState: (filter) => {
        requests += 1;
        filters.push(filter);
        return Promise.resolve(payload);
      },
      requestProjectNotes: () => {
        notesRequests += 1;
        return Promise.resolve(notesPayload);
      },
      requestProjectTldr: () => {
        tldrRequests += 1;
        return Promise.resolve(tldrPayload);
      },
      requestSetProjectTldr: (paragraph) => {
        setTldrCalls.push(paragraph);
        return Promise.resolve('{"status":"saved"}');
      },
    });
    activeSessions.push(session);
    const fake = createFakeExtensionApi();
    await (projectExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);

    expect(fake.registered.map((tool) => tool.name)).toEqual([
      'current_project',
      'all_projects',
      'project_notes',
      'set_project_tldr',
      'project_tldr',
    ]);
    expect(piState.resourceLoaderOptions?.appendSystemPrompt).toEqual([
      ARTIFACT_HARNESS_NOTE,
      QUESTIONNAIRE_HARNESS_NOTE,
      TALK_HARNESS_NOTE,
      RETRO_HARNESS_NOTE,
      PROJECT_TLDR_HARNESS_NOTE,
    ]);
    const event = {
      type: 'before_agent_start',
      systemPrompt: 'base',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    const result = await fake.beforeAgentStartHandler?.(event, {});
    expect(result).toBeUndefined();
    expect(event.systemPrompt).toBe('base');
    expect(event.systemPromptOptions.sections['projects']).toBe(
      projectPromptContext({ id: 'p_acme', name: 'Acme', archived: false }),
    );
    expect(event.systemPromptOptions.sections['projects']).not.toContain(tldrParagraph);
    expect(tldrRequests).toBe(0);

    project = { id: 'p_acme', name: 'Acme Labs', archived: false };
    const renamed = {
      type: 'before_agent_start',
      systemPrompt: 'base',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    await fake.beforeAgentStartHandler?.(renamed, {});
    expect(renamed.systemPromptOptions.sections['projects']).toBe(
      projectPromptContext({ id: 'p_acme', name: 'Acme Labs', archived: false }),
    );
    expect(Object.keys(renamed.systemPromptOptions)).not.toContain('forceSystemPrompt');

    const currentTool = fake.registered.find((candidate) => candidate.name === 'current_project');
    if (currentTool === undefined) {
      throw new Error('current_project was not registered');
    }
    const toolResult = await currentTool.execute(
      'call-1',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(requests).toBe(1);
    expect(filters).toEqual([{ projectId: 'p_acme' }]);
    expect(toolResult.content).toEqual([{ type: 'text', text: payload }]);
    payload = '{"projects":[],"sessions":[]}';
    const allTool = fake.registered.find((candidate) => candidate.name === 'all_projects');
    if (allTool === undefined) {
      throw new Error('all_projects was not registered');
    }
    const nextResult = await allTool.execute(
      'call-2',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(nextResult.content).toEqual([{ type: 'text', text: payload }]);
    expect(requests).toBe(2);
    expect(filters).toEqual([{ projectId: 'p_acme' }, undefined]);

    const notesTool = fake.registered.find((candidate) => candidate.name === 'project_notes');
    if (notesTool === undefined) {
      throw new Error('project_notes was not registered');
    }
    const notesResult = await notesTool.execute(
      'call-3',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(notesRequests).toBe(1);
    expect(notesResult.content).toEqual([
      { type: 'text', text: 'Project: Acme\nNotes:\nShip small PRs.' },
    ]);
    notesPayload = '{"status":"ungrouped"}';
    const ungrouped = await notesTool.execute(
      'call-4',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(ungrouped.content).toEqual([{ type: 'text', text: PROJECT_NOTES_UNGROUPED_TEXT }]);
    expect(notesRequests).toBe(2);

    const setTldrTool = fake.registered.find((candidate) => candidate.name === 'set_project_tldr');
    if (setTldrTool === undefined) {
      throw new Error('set_project_tldr was not registered');
    }
    const saved = await setTldrTool.execute(
      'call-5',
      { paragraph: tldrParagraph },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(setTldrCalls).toEqual([tldrParagraph]);
    expect(saved.content).toEqual([{ type: 'text', text: PROJECT_TLDR_SET_SAVED_TEXT }]);

    const tldrTool = fake.registered.find((candidate) => candidate.name === 'project_tldr');
    if (tldrTool === undefined) {
      throw new Error('project_tldr was not registered');
    }
    const tldrResult = await tldrTool.execute(
      'call-5',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(tldrRequests).toBe(1);
    expect(tldrResult.content).toEqual([
      { type: 'text', text: `Project: Acme\nTL;DR:\n${tldrParagraph}` },
    ]);
    tldrPayload = '{"status":"ungrouped"}';
    const ungroupedTldr = await tldrTool.execute(
      'call-6',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(tldrRequests).toBe(2);
    expect(ungroupedTldr.content).toEqual([
      {
        type: 'text',
        text: 'This Session is not in a Project (Ungrouped); there is no Project TLDR.',
      },
    ]);
    await session.stop();
  });

  it('fails set_project_tldr closed when the runtime has no TLDR setter', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      projectContext: () => ({ id: 'p_acme', name: 'Acme', archived: false }),
    });
    activeSessions.push(session);
    const fake = createFakeExtensionApi();
    await (projectExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);

    const tool = fake.registered.find((candidate) => candidate.name === 'set_project_tldr');
    if (tool === undefined) {
      throw new Error('set_project_tldr was not registered');
    }
    const result = await tool.execute(
      'call-1',
      { paragraph: 'Payout reconciliation matches Stripe payouts against the internal ledger.' },
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(result.isError).toBe(true);
    expect(result.details).toEqual({ ok: false });
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT }]);
    await session.stop();
  });

  it('fails project_tldr closed when the runtime has no TLDR requester', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
    });
    activeSessions.push(session);
    const fake = createFakeExtensionApi();
    await (projectExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);

    const tool = fake.registered.find((candidate) => candidate.name === 'project_tldr');
    if (tool === undefined) {
      throw new Error('project_tldr was not registered');
    }
    const result = await tool.execute(
      'call-1',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_TLDR_UNAVAILABLE_TEXT }]);
    await session.stop();
  });

  it('fails project_notes closed when the runtime has no notes requester', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
    });
    activeSessions.push(session);
    const fake = createFakeExtensionApi();
    await (projectExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);

    const tool = fake.registered.find((candidate) => candidate.name === 'project_notes');
    if (tool === undefined) {
      throw new Error('project_notes was not registered');
    }
    const result = await tool.execute(
      'call-1',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: PROJECT_NOTES_UNAVAILABLE_TEXT }]);
    await session.stop();
  });

  it('registers the Sandbox extension with the stable prompt section and live snapshot tools', async () => {
    let snapshot: WorkerSandboxSnapshot = {
      attachedName: 'alpha-abc123',
      state: 'live',
      startError: null,
      outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
      harnessPath: '/repo/tools/kde-sandbox/kde-harness',
      harnessReason: null,
      environment: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
    };
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      sandboxSnapshot: () => snapshot,
    });
    activeSessions.push(session);
    const fake = createFakeExtensionApi();
    const factory = sandboxExtensionFactory();
    await (factory as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    expect(fake.registered.map((tool) => tool.name)).toEqual([...SANDBOX_TOOL_NAMES]);

    const event = {
      type: 'before_agent_start',
      systemPrompt: 'base',
      systemPromptOptions: { sections: {} as Record<string, string> },
    };
    await fake.beforeAgentStartHandler?.(event, {});
    expect(`<sandbox>\n${event.systemPromptOptions.sections['sandbox'] ?? ''}\n</sandbox>`).toBe(
      SANDBOX_PROMPT_TEXT,
    );

    const status = fake.registered.find((tool) => tool.name === 'sandbox_status');
    if (status === undefined) {
      throw new Error('sandbox_status was not registered');
    }
    const context = {} as unknown as ExtensionToolContext;
    const usable = await status.execute('call-1', {}, undefined, undefined, context);
    expect(
      usable.content.map((entry) => (entry.type === 'text' ? entry.text : '')).join(''),
    ).toContain('usable: yes');
    snapshot = { ...snapshot, state: 'stopped' };
    const stopped = await status.execute('call-2', {}, undefined, undefined, context);
    expect(stopped.content.map((entry) => (entry.type === 'text' ? entry.text : '')).join('')).toBe(
      'usable: no\nreason: stopped\nsandbox: alpha-abc123',
    );

    await session.stop();
  });

  it('scrubs KDE_SANDBOX_NAME from the worker and agent environment', async () => {
    const saved = process.env['KDE_SANDBOX_NAME'];
    process.env['KDE_SANDBOX_NAME'] = 'ambient-sandbox';
    try {
      const session = await startSession();
      expect(process.env['KDE_SANDBOX_NAME']).toBeUndefined();
      await session.stop();
    } finally {
      if (saved === undefined) {
        delete process.env['KDE_SANDBOX_NAME'];
      } else {
        process.env['KDE_SANDBOX_NAME'] = saved;
      }
    }
  });

  it('defaults the Sandbox extension to no attached Sandbox', async () => {
    const session = await startSession();
    const fake = createFakeExtensionApi();
    await (sandboxExtensionFactory() as (pi: ExtensionAPI) => void | Promise<void>)(fake.api);
    const status = fake.registered.find((tool) => tool.name === 'sandbox_status');
    if (status === undefined) {
      throw new Error('sandbox_status was not registered');
    }
    const result = await status.execute(
      'call-1',
      {},
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );
    expect(result.content.map((entry) => (entry.type === 'text' ? entry.text : '')).join('')).toBe(
      'usable: no\nreason: no sandbox attached',
    );
    await session.stop();
  });

  it('forwards published Artifacts through Session events without writing a transcript entry', async () => {
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);
    const fakePi = createFakeExtensionApi();
    await runArtifactFactory(fakePi);
    const tool = fakePi.registered[0];
    if (tool === undefined) {
      throw new Error('present_artifact tool was not registered');
    }
    const params = { kind: 'file', title: 'Report', ref: 'reports/report.csv' };
    await tool.execute(
      'call-1',
      params,
      undefined,
      undefined,
      {} as unknown as ExtensionToolContext,
    );

    const expected: Artifact = {
      kind: 'file',
      title: 'Report',
      ref: '/home/user/pi-project/reports/report.csv',
    };
    expect(events).toContainEqual({ type: 'artifact', artifact: expected });
    expect(fakePi.appended).toEqual([]);
    await session.stop();
  });

  it('ignores legacy Artifact transcript custom entries on session_start', async () => {
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);
    const fakePi = createFakeExtensionApi();
    await runArtifactFactory(fakePi);

    expect(fakePi.startHandler).toBeUndefined();
    expect(events.filter((event) => event.type === 'artifact')).toEqual([]);
    await session.stop();
  });

  it('creates a new Session with the requested id and submits through the pi editor', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      sessionId: 'new-session-1',
    });
    activeSessions.push(session);

    expect(piState.createdCwd).toBe(projectDirectory);
    expect(piState.createdSessionDir).toBeUndefined();
    expect(piState.createdOptions).toEqual({ id: 'new-session-1' });
    expect(piState.openedPath).toBeNull();
    expect(requireInteractiveOptions()['initialMessage']).toBeUndefined();

    await session.submitPrompt('  Fix the failing test  ');
    expect(piState.editorTexts).toEqual(['Fix the failing test']);
    expect(piState.editorSubmits).toBe(1);
    await session.stop();
  });

  it('waits for initialization before submitting and exposes commands after init', async () => {
    let releaseInit: () => void = () => undefined;
    piState.initImpl = () =>
      new Promise<void>((resolve) => {
        releaseInit = resolve;
      });
    piState.interactiveSession = {
      promptTemplates: [],
      extensionRunner: {
        getRegisteredCommands: () => [
          { name: 'extension-command', invocationName: 'extension-command' },
        ],
      },
      resourceLoader: { getSkills: () => ({ skills: [{ name: 'grill-with-docs' }] }) },
    };
    piState.providerCommands = [
      { name: 'model', description: 'Select a model', argumentHint: '<model>' },
      { name: 'skill:grill-with-docs', description: '[skill] Grill with docs' },
      { value: 'extension-command', description: '[extension] Run it' },
      { name: '' },
      null,
    ];
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);

    const pending = session.submitPrompt('Fix it');
    await Promise.resolve();
    expect(piState.editorTexts).toEqual([]);
    expect(events.some((event) => event.type === 'commands')).toBe(false);

    releaseInit();
    await pending;
    expect(piState.editorTexts).toEqual(['Fix it']);
    expect(piState.editorSubmits).toBe(1);
    expect(events).toContainEqual({
      type: 'commands',
      commands: [
        {
          name: 'model',
          description: 'Select a model',
          argumentHint: '<model>',
          kind: 'command',
          commandType: 'builtin',
        },
        {
          name: 'skill:grill-with-docs',
          description: '[skill] Grill with docs',
          kind: 'skill',
        },
        {
          name: 'extension-command',
          description: '[extension] Run it',
          kind: 'command',
          commandType: 'extension',
        },
      ],
    });
    await session.stop();
  });

  it('normalizes exact bare skill aliases against the cached command catalog before submitting', async () => {
    piState.providerCommands = [
      { name: 'skill:grill-with-docs', description: '[skill] Grill with docs' },
      { name: 'model', description: 'Select a model' },
    ];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
    });
    activeSessions.push(session);

    await session.submitPrompt('  /grill-with-docs please review  ');
    expect(piState.editorTexts).toEqual(['/skill:grill-with-docs please review']);
    expect(piState.editorSubmits).toBe(1);
    await session.stop();
  });

  it('bounds waiting for initialization with a timeout', async () => {
    vi.useFakeTimers();
    try {
      piState.initImpl = () => new Promise<void>(() => undefined);
      const session = await startPiSession({
        cwd: projectDirectory,
        terminal: terminalStub,
      });
      activeSessions.push(session);

      const pending = session.submitPrompt('Fix it');
      const assertion = expect(pending).rejects.toThrow(
        'Timed out waiting for pi interactive mode',
      );
      await vi.advanceTimersByTimeAsync(SUBMIT_PROMPT_INIT_TIMEOUT_MS);
      await assertion;
      expect(piState.editorTexts).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects submitPrompt once the session is stopping or disposed', async () => {
    const session = await startSession();
    await session.stop();

    await expect(session.submitPrompt('Fix it')).rejects.toThrow('not accepting input');
    expect(piState.editorTexts).toEqual([]);
    expect(piState.editorSubmits).toBe(0);
  });

  it('does not send an initial prompt for resumed Sessions', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      resumeFile: '/pi/a1.jsonl',
    });
    activeSessions.push(session);

    expect(requireInteractiveOptions()['initialMessage']).toBeUndefined();
    await session.stop();
  });

  it('reports Session identity through AgentSession.sessionManager', async () => {
    const listeners: ((event: { readonly type: string }) => void)[] = [];
    const sdkSession = {
      isStreaming: false,
      sessionManager: {
        getSessionFile: () => '/pi/sdk-session.jsonl',
        getSessionId: () => 'sdk-1',
      },
      getSteeringMessages: () => [],
      getFollowUpMessages: () => [],
      subscribe: (listener: (event: { readonly type: string }) => void) => {
        listeners.push(listener);
        return () => undefined;
      },
    };
    piState.runtime = createFakeRuntime({ session: sdkSession as unknown as FakeSession });
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);

    const sessionEvent = events.find((event) => event.type === 'session');
    expect(sessionEvent).toMatchObject({
      type: 'session',
      sessionId: 'sdk-1',
      sessionFile: '/pi/sdk-session.jsonl',
    });
    expect(sessionEvent?.type === 'session' ? sessionEvent.agentTempDir : undefined).toMatch(
      /\/pocockpit-agent-[A-Za-z0-9]+$/u,
    );
    expect(sessionEvent?.type === 'session' && existsSync(sessionEvent.agentTempDir ?? '')).toBe(
      true,
    );
    await session.stop();
  });

  it('reports the sandbox agent temp dir before the pi runtime is created', async () => {
    const reports: { readonly dir: string; readonly runtimeCreated: boolean }[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onAgentTempDir: (dir) => {
        reports.push({ dir, runtimeCreated: piState.runtimeOptions !== null });
      },
    });
    activeSessions.push(session);

    expect(reports).toHaveLength(1);
    expect(reports[0]?.dir).toMatch(/\/pocockpit-agent-[A-Za-z0-9]+$/u);
    expect(reports[0]?.runtimeCreated).toBe(false);
    expect(existsSync(reports[0]?.dir ?? '')).toBe(true);
    await session.stop();
  });

  it('opens a resumed transcript file instead of creating one', async () => {
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      resumeFile: '/pi/a1.jsonl',
    });
    activeSessions.push(session);

    expect(piState.openedPath).toBe('/pi/a1.jsonl');
    expect(piState.createdCwd).toBeNull();
    await session.stop();
  });

  it('forwards session identity, generating and queue events', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);

    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'session',
        sessionId: 'a1',
        sessionFile: '/pi/a1.jsonl',
      }),
    );
    expect(events).toContainEqual({ type: 'generating', generating: false });
    expect(events).toContainEqual({
      type: 'queue',
      steering: ['steer-1'],
      followUp: ['follow-1'],
    });

    fakeSession.streaming = true;
    fakeSession.emit({ type: 'agent_start' });
    expect(events).toContainEqual({ type: 'generating', generating: true });

    fakeSession.streaming = false;
    fakeSession.emit({ type: 'agent_settled' });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: false });
    expect(events).not.toContainEqual({ type: 'turn-complete' });

    fakeSession.emit({ type: 'queue_update', steering: ['s'], followUp: ['f'] });
    expect(events.at(-1)).toEqual({ type: 'queue', steering: ['s'], followUp: ['f'] });

    await session.stop();
  });

  it('emits transcript-appended events whenever the transcript grows', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);
    events.length = 0;

    fakeSession.emit({ type: 'entry_appended', entry: {} });
    fakeSession.emit({ type: 'message_end' });
    fakeSession.emit({ type: 'turn_end' });

    expect(events.filter((event) => event.type === 'transcript-appended')).toEqual([
      { type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' },
      { type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' },
      { type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' },
    ]);
    expect(events.filter((event) => event.type === 'session')).toEqual([]);
    await session.stop();
  });

  it('forwards Session token and context stats at boundaries and only when changed', async () => {
    interface StatsState {
      sessionId: string;
      leafId: string;
      entryCount: number;
      sessionTokens: number;
      usage:
        | {
            readonly tokens: number | null;
            readonly contextWindow: number;
            readonly percent: number | null;
          }
        | undefined;
      calls: number;
    }
    const state: StatsState = {
      sessionId: 'a1',
      leafId: 'e1',
      entryCount: 1,
      sessionTokens: 1234,
      usage: { tokens: 38200, contextWindow: 200000, percent: 19.1 },
      calls: 0,
    };
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    Object.assign(fakeSession, {
      sessionManager: {
        getSessionFile: () => fakeSession.file,
        getSessionId: () => state.sessionId,
        getLeafId: () => state.leafId,
        getEntryCount: () => state.entryCount,
      },
      getSessionId: () => state.sessionId,
      getSessionStats: () => {
        state.calls += 1;
        return { tokens: { total: state.sessionTokens } };
      },
      getContextUsage: () => state.usage,
    });
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);

    const initialMeter: ConversationMeter = {
      contextTokens: 38200,
      contextWindow: 200000,
      contextPercent: 19.1,
      sessionTokens: 1234,
    };
    expect(events).toContainEqual({ type: 'stats', meter: initialMeter });
    expect(state.calls).toBe(1);

    fakeSession.emit({ type: 'agent_settled' });
    fakeSession.emit({ type: 'message_end' });
    fakeSession.emit({ type: 'entry_appended', entry: {} });
    expect(state.calls).toBe(1);
    expect(events.filter((event) => event.type === 'stats')).toHaveLength(1);

    state.entryCount = 2;
    state.leafId = 'e2';
    state.sessionTokens = 2000;
    state.usage = { tokens: 39000, contextWindow: 200000, percent: 19.5 };
    fakeSession.emit({ type: 'turn_end' });
    expect(state.calls).toBe(2);
    state.entryCount = 3;
    state.leafId = 'e3';
    state.sessionTokens = 2500;
    fakeSession.emit({ type: 'entry_appended', entry: {} });
    expect(state.calls).toBe(3);
    expect(events.filter((event) => event.type === 'stats').at(-1)).toEqual({
      type: 'stats',
      meter: {
        contextTokens: 39000,
        contextWindow: 200000,
        contextPercent: 19.5,
        sessionTokens: 2500,
      },
    });

    fakeSession.emit({ type: 'message_end' });
    expect(state.calls).toBe(3);
    expect(events.filter((event) => event.type === 'stats')).toHaveLength(3);

    // After compaction pi reports null context tokens and percent until the next response.
    state.entryCount = 3;
    state.usage = { tokens: null, contextWindow: 200000, percent: null };
    fakeSession.emit({ type: 'compaction_end' });
    expect(events.filter((event) => event.type === 'stats').at(-1)).toEqual({
      type: 'stats',
      meter: {
        contextTokens: null,
        contextWindow: 200000,
        contextPercent: null,
        sessionTokens: 2500,
      },
    });

    // Missing context usage maps to nulls and a missing stats method to zero session tokens.
    state.entryCount = 4;
    state.usage = undefined;
    fakeSession.emit({ type: 'agent_settled' });
    expect(events.filter((event) => event.type === 'stats').at(-1)).toEqual({
      type: 'stats',
      meter: {
        contextTokens: null,
        contextWindow: null,
        contextPercent: null,
        sessionTokens: 2500,
      },
    });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: false });

    await session.stop();
  });

  it('rebinds session subscriptions and stats after pi replaces the Session', async () => {
    const fakeA = createFakeSession('/pi/a1.jsonl');
    Object.assign(fakeA, {
      sessionManager: {
        getSessionFile: () => '/pi/a1.jsonl',
        getSessionId: () => 'a1',
        getLeafId: () => 'e1',
        getEntryCount: () => 1,
      },
      getSessionStats: () => ({ tokens: { total: 100 } }),
      getContextUsage: () => ({ tokens: 1000, contextWindow: 10000, percent: 10 }),
    });
    const runtime = createFakeRuntime({ session: fakeA });
    piState.runtime = runtime;
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);
    expect(runtime.rebindSession).toBeTypeOf('function');
    const beforeRebind = events.length;

    const fakeB = createFakeSession('/pi/b2.jsonl');
    Object.assign(fakeB, {
      sessionManager: {
        getSessionFile: () => '/pi/b2.jsonl',
        getSessionId: () => 'b2',
        getLeafId: () => 'f1',
        getEntryCount: () => 5,
      },
      getSessionId: () => 'b2',
      getSessionStats: () => ({ tokens: { total: 5000 } }),
      getContextUsage: () => ({ tokens: 10000, contextWindow: 100000, percent: 10 }),
    });
    await runtime.triggerRebind(fakeB);

    const rebindEvents = events.slice(beforeRebind);
    expect(rebindEvents).toContainEqual(
      expect.objectContaining({ type: 'session', sessionId: 'b2', sessionFile: '/pi/b2.jsonl' }),
    );
    expect(rebindEvents).toContainEqual({
      type: 'stats',
      meter: {
        contextTokens: 10000,
        contextWindow: 100000,
        contextPercent: 10,
        sessionTokens: 5000,
      },
    });
    expect(rebindEvents).toContainEqual({
      type: 'queue',
      steering: ['steer-1'],
      followUp: ['follow-1'],
    });
    expect(rebindEvents).toContainEqual({ type: 'generating', generating: false });

    const afterRebind = events.length;
    fakeA.emit({ type: 'agent_start' });
    expect(events.length).toBe(afterRebind);
    fakeB.streaming = true;
    fakeB.emit({ type: 'agent_start' });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: true });

    await session.stop();
    expect(runtime.rebindSession).toBeUndefined();
    const afterStop = events.length;
    fakeB.emit({ type: 'agent_start' });
    expect(events.length).toBe(afterStop);
  });

  it('settles generating deterministically on agent_start and agent_settled regardless of isStreaming', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const events: PiSessionEvent[] = [];
    const session = await startPiSession({
      cwd: projectDirectory,
      terminal: terminalStub,
      onEvent: (event) => events.push(event),
    });
    activeSessions.push(session);

    fakeSession.streaming = true;
    fakeSession.emit({ type: 'agent_start' });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: true });

    fakeSession.emit({ type: 'agent_end' });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: true });

    fakeSession.emit({ type: 'agent_settled' });
    expect(events.at(-1)).toEqual({ type: 'generating', generating: false });
    expect(events).not.toContainEqual({ type: 'turn-complete' });

    await session.stop();
  });

  it('restores queued survivors verbatim without re-running public steer handlers', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl', {
      steering: ['now'],
      followUp: ['first', 'middle', 'last'],
    });
    const rawSession = Object.assign(fakeSession, {
      _queueSteer: (text: string) => {
        fakeSession.queue.steering.push(text);
        fakeSession.queueCalls.push(`rawSteer:${text}`);
        fakeSession.emit({ type: 'queue_update', ...fakeSession.queue });
        return Promise.resolve();
      },
      _queueFollowUp: (text: string) => {
        fakeSession.queue.followUp.push(text);
        fakeSession.queueCalls.push(`rawFollowUp:${text}`);
        fakeSession.emit({ type: 'queue_update', ...fakeSession.queue });
        return Promise.resolve();
      },
    });
    piState.runtime = createFakeRuntime({ session: rawSession });
    const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
    activeSessions.push(session);

    expect(await session.removeQueuedMessage('followUp', 1, 'middle')).toBe(true);

    expect(fakeSession.queueCalls).toEqual([
      'clearQueue',
      'rawSteer:now',
      'rawFollowUp:first',
      'rawFollowUp:last',
    ]);
    expect(fakeSession.queue).toEqual({ steering: ['now'], followUp: ['first', 'last'] });

    await session.stop();
  });

  it('renames the live pi session through pi session naming API', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
    activeSessions.push(session);

    session.setSessionName('Release notes');

    expect(fakeSession.renamed).toEqual(['Release notes']);

    await session.stop();
  });

  it('fails to rename when the live pi runtime exposes no session', async () => {
    const session = await startSession();

    expect(() => {
      session.setSessionName('Release notes');
    }).toThrow('Pi session is unavailable');

    await session.stop();
  });

  it('fails to rename after the pi session stops', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl');
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
    activeSessions.push(session);
    await session.stop();

    expect(() => {
      session.setSessionName('Release notes');
    }).toThrow('Pi session is unavailable');
    expect(fakeSession.renamed).toEqual([]);
  });

  it('removes only the targeted queued message through pi clear and ordered re-enqueue', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl', {
      steering: ['now'],
      followUp: ['first', 'middle', 'last'],
    });
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
    activeSessions.push(session);

    expect(await session.removeQueuedMessage('followUp', 1, 'middle')).toBe(true);

    expect(fakeSession.queueCalls).toEqual([
      'clearQueue',
      'steer:now',
      'followUp:first',
      'followUp:last',
    ]);
    expect(fakeSession.queue).toEqual({ steering: ['now'], followUp: ['first', 'last'] });

    await session.stop();
  });

  it('rejects a stale or out-of-range queued message removal without clearing pi queues', async () => {
    const fakeSession = createFakeSession('/pi/a1.jsonl', {
      steering: [],
      followUp: ['first', 'last'],
    });
    piState.runtime = createFakeRuntime({ session: fakeSession });
    const session = await startPiSession({ cwd: projectDirectory, terminal: terminalStub });
    activeSessions.push(session);

    expect(await session.removeQueuedMessage('followUp', 0, 'stale')).toBe(false);
    expect(await session.removeQueuedMessage('followUp', 2, 'last')).toBe(false);
    expect(await session.removeQueuedMessage('followUp', 0, 'last')).toBe(false);
    expect(await session.removeQueuedMessage('steering', 0, 'first')).toBe(false);
    expect(fakeSession.queueCalls).toEqual([]);
    expect(fakeSession.queue).toEqual({ steering: [], followUp: ['first', 'last'] });

    await session.stop();
  });

  it('disposes the runtime and rethrows when InteractiveMode construction fails', async () => {
    const constructionError = new Error('tui init failed');
    piState.throwOnConstruct = constructionError;

    await expect(startPiSession({ cwd: projectDirectory, terminal: terminalStub })).rejects.toBe(
      constructionError,
    );

    expect(piState.disposeCalls).toBe(1);
    expectExitRestored();
  });

  it('swallows runtime dispose failures and logs them', async () => {
    const disposeError = new Error('dispose failed');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    piState.runtime = createFakeRuntime({ disposeError });
    const session = await startSession();

    const runtime = requireInteractiveRuntime();
    await expect(runtime.dispose()).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      '[pocockpit] failed to dispose pi runtime:',
      disposeError,
    );
    expect(piState.disposeCalls).toBe(1);

    await session.stop();
    expect(piState.stopCalls).toBe(1);
    expect(piState.disposeCalls).toBe(2);
    expectExitRestored();
  });

  it('resolves done when pi exits cleanly after disposing the runtime', async () => {
    piState.runImpl = async () => {
      await requireInteractiveRuntime().dispose();
      process.exit(0);
    };
    const session = await startSession();

    await expect(session.done).resolves.toBeUndefined();
    expect(piState.disposeCalls).toBe(1);

    await session.stop();
    expect(piState.stopCalls).toBe(0);
    expect(piState.disposeCalls).toBe(1);
    expectExitRestored();
  });

  it('rejects done when pi exits with a non-zero code', async () => {
    piState.runImpl = () => {
      process.exit(2);
      return Promise.resolve();
    };
    const session = await startSession();

    await expect(session.done).rejects.toThrow('pi exited with code 2');

    await session.stop();
    expect(piState.stopCalls).toBe(1);
    expectExitRestored();
  });

  it('rejects done with the last uncaught error on a non-zero exit', async () => {
    piState.runImpl = () => {
      const emitter = process as unknown as { emit(event: string, ...args: unknown[]): boolean };
      emitter.emit('uncaughtExceptionMonitor', new Error('kaboom'), 'uncaughtException');
      process.exit(1);
      return Promise.resolve();
    };
    const session = await startSession();

    await expect(session.done).rejects.toThrow('kaboom');

    await session.stop();
    expectExitRestored();
  });

  it('rejects done when interactive mode run throws', async () => {
    piState.runImpl = () => Promise.reject(new Error('run exploded'));
    const session = await startSession();

    await expect(session.done).rejects.toThrow('run exploded');

    await session.stop();
  });

  it('rejects done when interactive mode init rejects with a non-Error value', async () => {
    // pi can reject with a non-Error value; the runtime must still settle with its message.
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    piState.initImpl = () => Promise.reject('plain failure');
    const session = await startSession();

    await expect(session.done).rejects.toThrow('plain failure');

    await session.stop();
  });

  it('stops the interactive mode and disposes the runtime once when stop is repeated', async () => {
    piState.runImpl = () => new Promise<void>(() => undefined);
    const session = await startSession();

    await session.stop();
    await session.stop();

    expect(piState.stopCalls).toBe(1);
    expect(piState.disposeCalls).toBe(1);
    expectExitRestored();
  });
});
