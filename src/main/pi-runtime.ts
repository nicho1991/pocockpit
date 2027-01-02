import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type {
  CreateAgentSessionRuntimeFactory,
  InteractiveMode,
  PackageSource,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import type { Terminal } from '@earendil-works/pi-tui';

import { ARTIFACT_HARNESS_NOTE, createArtifactExtension } from './artifact-extension';
import { PROJECT_TLDR_HARNESS_NOTE, createProjectExtension } from './project-extension';
import {
  QUESTIONNAIRE_HARNESS_NOTE,
  QUESTIONNAIRE_UNAVAILABLE_TEXT,
  createQuestionnaireExtension,
} from './questionnaire-extension';
import { TALK_HARNESS_NOTE, createConversationExtension } from './conversation-extension';
import { metersEqual } from '../shared/conversation';
import type { ConversationMeter } from '../shared/conversation';
import type { QuestionnaireInput, QuestionnaireRecord } from '../shared/questionnaire';
import {
  RETRO_HARNESS_NOTE,
  RETRO_UNAVAILABLE_TEXT,
  createRetroExtension,
} from './retro-extension';
import type { RetroInput, RetroRecord } from '../shared/retro';
import type { ProjectSummary } from '../shared/project';
import {
  PROJECT_NOTES_UNAVAILABLE_TEXT,
  PROJECT_STATE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT,
  PROJECT_TLDR_UNAVAILABLE_TEXT,
} from '../shared/project-context';
import type { ProjectStateFilter } from '../shared/project-context';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../shared/sandbox-agent';
import { prepareSandboxAgentDir } from './sandbox-agent-dir';
import type { SandboxAgentDir } from './sandbox-agent-dir';
import { createSandboxExtension } from './sandbox-extension';
import { EMPTY_DRAFT_COMMANDS, normalizeDraftCommandAlias } from '../shared/draft-command';
import type { DraftCommand } from '../shared/draft-command';
import type { Artifact } from '../shared/artifact';
import { removeQueuedMessageFromQueue } from '../shared/queue';
import type { QueueKind, SessionQueueState } from '../shared/queue';
import { errorMessage } from './error-message';
import { createPiInteractiveAdapter } from './pi-interactive-adapter';
import type { PiInteractiveAdapter } from './pi-interactive-adapter';
import { interceptProcessExit } from './process-exit';
import { createSkillAutocompleteExtension } from './skill-autocomplete-extension';
import { normalizeSkillPresentation } from '../shared/skills';
import type { SkillPresentation } from '../shared/skills';

const PI_CODING_AGENT_PACKAGE = '@earendil-works/pi-coding-agent';
const PI_SUBAGENTS_PACKAGE = 'pi-subagents';
// pi-subagents resolves the host pi package for background runners and spawns through this variable.
const PI_SUBAGENTS_PACKAGE_ROOT_ENV = 'PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT';

export const SUBMIT_PROMPT_INIT_TIMEOUT_MS = 20_000;

export type PiSessionEvent =
  | {
      readonly type: 'session';
      readonly sessionId: string;
      readonly sessionFile: string | undefined;
      readonly agentTempDir?: string;
    }
  | { readonly type: 'commands'; readonly commands: readonly DraftCommand[] }
  | { readonly type: 'transcript-appended'; readonly sessionFile?: string }
  | { readonly type: 'artifact'; readonly artifact: Artifact }
  | { readonly type: 'generating'; readonly generating: boolean }
  | {
      readonly type: 'queue';
      readonly steering: readonly string[];
      readonly followUp: readonly string[];
    }
  | { readonly type: 'stats'; readonly meter: ConversationMeter };

export interface StartPiSessionOptions {
  readonly cwd: string;
  readonly terminal: Terminal;
  readonly resumeFile?: string;
  readonly sessionId?: string;
  readonly onEvent?: (event: PiSessionEvent) => void;
  readonly sandboxSnapshot?: () => WorkerSandboxSnapshot;
  readonly projectContext?: () => ProjectSummary | null;
  readonly requestProjectState?: (filter?: ProjectStateFilter) => Promise<string>;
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
}

export interface PiSessionHandle {
  readonly done: Promise<void>;
  submitPrompt(text: string): Promise<void>;
  setSessionName(name: string): void;
  setSkillPresentation(presentation: SkillPresentation): void;
  stop(): Promise<void>;
  removeQueuedMessage(kind: QueueKind, index: number, text: string): Promise<boolean>;
}

export function preparePiEnvironment(): void {
  process.env['PI_SKIP_VERSION_CHECK'] = '1';
  // GUI launches have no TERM/COLORTERM, so pi's capability detection needs xterm.js defaults.
  process.env['COLORTERM'] ??= 'truecolor';
  process.env['PI_HYPERLINKS'] ??= '1';
  process.env['PI_IMAGE_PROTOCOL'] ??= 'none';
  const piPackageRoot = resolvePackageRoot(PI_CODING_AGENT_PACKAGE);
  if (piPackageRoot !== undefined) {
    process.env[PI_SUBAGENTS_PACKAGE_ROOT_ENV] = piPackageRoot;
  }
  // Harness selectors belong to Pocockpit's own Harness calls, never the agent shell.
  delete process.env['KDE_SANDBOX_NAME'];
}

export async function startPiSession(options: StartPiSessionOptions): Promise<PiSessionHandle> {
  preparePiEnvironment();
  const pi = await import('@earendil-works/pi-coding-agent');
  const agentDir = pi.getAgentDir();
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(agentDir, 'sessions'), { recursive: true });
  let sandboxAgentDir: SandboxAgentDir | null = null;
  try {
    sandboxAgentDir = prepareSandboxAgentDir({
      sourceAgentDir: agentDir,
      cwd: options.cwd,
    });
  } catch (error) {
    console.error('[pocockpit] Sandbox subagent tool planning is unavailable:', error);
  }
  if (sandboxAgentDir !== null) {
    options.onAgentTempDir?.(sandboxAgentDir.path);
  }
  const childExtensionPath = resolveSandboxChildExtensionPath();
  const readSandboxSnapshot = options.sandboxSnapshot ?? (() => EMPTY_WORKER_SANDBOX_SNAPSHOT);
  const requestQuestionnaire =
    options.requestQuestionnaire ??
    (() => Promise.reject(new Error(QUESTIONNAIRE_UNAVAILABLE_TEXT)));
  const requestConversationMessage = options.requestConversationMessage ?? ((): void => undefined);
  const requestRetro =
    options.requestRetro ?? (() => Promise.reject(new Error(RETRO_UNAVAILABLE_TEXT)));
  let skillPresentation = normalizeSkillPresentation(options.skillPreferences);

  const createRuntime: CreateAgentSessionRuntimeFactory = async ({
    cwd,
    agentDir: runtimeAgentDir,
    sessionManager,
    sessionStartEvent,
  }) => {
    const settingsManager = pi.SettingsManager.create(cwd, runtimeAgentDir);
    const additionalExtensionPaths = resolveBundledExtensionPaths(settingsManager);
    const services = await pi.createAgentSessionServices({
      cwd,
      agentDir: runtimeAgentDir,
      settingsManager,
      resourceLoaderOptions: {
        extensionFactories: [
          pi.createCodemodeExtension(),
          pi.createToolSearchExtension(),
          pi.createMcpExtension(),
          createArtifactExtension(cwd, (artifact) => {
            options.onEvent?.({ type: 'artifact', artifact });
          }),
          createProjectExtension({
            readProjectContext: options.projectContext ?? (() => null),
            requestProjectState:
              options.requestProjectState ??
              (() => Promise.reject(new Error(PROJECT_STATE_UNAVAILABLE_TEXT))),
            requestProjectNotes:
              options.requestProjectNotes ??
              (() => Promise.reject(new Error(PROJECT_NOTES_UNAVAILABLE_TEXT))),
            requestProjectTldr:
              options.requestProjectTldr ??
              (() => Promise.reject(new Error(PROJECT_TLDR_UNAVAILABLE_TEXT))),
            requestSetProjectTldr:
              options.requestSetProjectTldr ??
              (() => Promise.reject(new Error(PROJECT_TLDR_SAVE_UNAVAILABLE_TEXT))),
          }),
          createQuestionnaireExtension({ requestQuestionnaire }),
          createConversationExtension({
            requestMessage: requestConversationMessage,
            requestQuestionnaire,
          }),
          createRetroExtension({ requestRetro }),
          createSandboxExtension({
            readSnapshot: readSandboxSnapshot,
            ...(childExtensionPath !== undefined ? { childExtensionPath } : {}),
          }),
          createSkillAutocompleteExtension({
            readPresentation: () => skillPresentation,
          }),
        ],
        skillsOverride: (base) => {
          const disabled = new Set(skillPresentation.disabledSkills);
          return {
            skills: base.skills.filter((skill) => !disabled.has(skill.name)),
            diagnostics: base.diagnostics,
          };
        },
        appendSystemPrompt: [
          ARTIFACT_HARNESS_NOTE,
          QUESTIONNAIRE_HARNESS_NOTE,
          TALK_HARNESS_NOTE,
          RETRO_HARNESS_NOTE,
          PROJECT_TLDR_HARNESS_NOTE,
        ],
        ...(additionalExtensionPaths.length > 0 ? { additionalExtensionPaths } : {}),
      },
    });
    // Runtime-only overrides: keep the scrollbar visible, and pin the terminal autocomplete viewport to five rows.
    services.settingsManager.applyOverrides({
      fullscreenScrollbar: 'always',
      autocompleteMaxVisible: 5,
    });
    const created = await pi.createAgentSessionFromServices({
      services,
      sessionManager,
      ...(sessionStartEvent !== undefined ? { sessionStartEvent } : {}),
    });
    return { ...created, services, diagnostics: services.diagnostics };
  };

  const runtime = await pi.createAgentSessionRuntime(createRuntime, {
    cwd: options.cwd,
    agentDir,
    sessionManager:
      options.resumeFile !== undefined
        ? pi.SessionManager.open(options.resumeFile)
        : pi.SessionManager.create(
            options.cwd,
            // No custom sessionDir: pi's default per-cwd folder is what listAll() rediscovers.
            undefined,
            options.sessionId !== undefined ? { id: options.sessionId } : undefined,
          ),
  });
  const diagnostics = runtime.takeUnreportedDiagnostics();
  const modelFallbackMessage = runtime.modelFallbackMessage;
  const disposeRuntime = runtime.dispose.bind(runtime);
  // pi's shutdown awaits dispose before process.exit(0); a rejection must not strand the TUI.
  runtime.dispose = async (): Promise<void> => {
    try {
      await disposeRuntime();
    } catch (error) {
      console.error('[pocockpit] failed to dispose pi runtime:', error);
    }
  };
  const unsubscribeSessionEvents = subscribePiSessionEvents(
    runtime,
    options.onEvent,
    sandboxAgentDir?.path,
  );
  let interactiveMode: InteractiveMode;
  try {
    interactiveMode = new pi.InteractiveMode(runtime, {
      terminal: options.terminal,
      startupDiagnostics: diagnostics,
      ...(modelFallbackMessage !== undefined ? { modelFallbackMessage } : {}),
    });
  } catch (error) {
    unsubscribeSessionEvents();
    await runtime.dispose();
    sandboxAgentDir?.dispose();
    throw error;
  }

  let settled = false;
  let resolveDone: () => void = () => undefined;
  let rejectDone: (reason: unknown) => void = () => undefined;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  // A crash can land before the bridge attaches its handler; keep that rejection observed.
  void done.catch(() => undefined);

  let runtimeDisposed = false;
  let stopping = false;
  let failed = false;
  let interactiveAdapter: PiInteractiveAdapter | null = null;
  let commandCatalog: readonly DraftCommand[] = EMPTY_DRAFT_COMMANDS;
  let resolveInitialized: () => void = () => undefined;
  let rejectInitialized: (reason: Error) => void = () => undefined;
  const initialized = new Promise<void>((resolve, reject) => {
    resolveInitialized = resolve;
    rejectInitialized = reject;
  });
  void initialized.catch(() => undefined);
  let signalUnavailable: () => void = () => undefined;
  const unavailableSignal = new Promise<void>((resolve) => {
    signalUnavailable = resolve;
  });
  let lastUncaughtError: string | null = null;
  const recordUncaughtError = (error: unknown): void => {
    lastUncaughtError = errorMessage(error);
  };
  process.on('uncaughtExceptionMonitor', recordUncaughtError);
  const clearUncaughtMonitor = (): void => {
    process.off('uncaughtExceptionMonitor', recordUncaughtError);
  };

  const settleClean = (): void => {
    if (settled) {
      return;
    }
    settled = true;
    clearUncaughtMonitor();
    signalUnavailable();
    resolveDone();
  };

  const settleCrash = (error: unknown): void => {
    if (settled) {
      return;
    }
    settled = true;
    failed = true;
    clearUncaughtMonitor();
    rejectInitialized(error instanceof Error ? error : new Error(errorMessage(error)));
    signalUnavailable();
    rejectDone(error);
  };

  const exitInterception = interceptProcessExit((code) => {
    if (code === 0) {
      // pi disposes the runtime and stops the TUI before its shutdown path calls process.exit(0).
      runtimeDisposed = true;
      settleClean();
      return;
    }
    settleCrash(new Error(lastUncaughtError ?? `pi exited with code ${String(code)}`));
  });

  void (async (): Promise<void> => {
    try {
      await interactiveMode.init();
      const adapter = createPiInteractiveAdapter(interactiveMode);
      interactiveAdapter = adapter;
      commandCatalog = adapter.commands;
      resolveInitialized();
      options.onEvent?.({ type: 'commands', commands: commandCatalog });
      await interactiveMode.run();
      settleClean();
    } catch (error) {
      settleCrash(error instanceof Error ? error : new Error(errorMessage(error)));
    }
  })();

  let stoppingPromise: Promise<void> | null = null;

  return {
    done,
    async submitPrompt(text: string): Promise<void> {
      const normalized = text.trim();
      if (normalized.length === 0) {
        return;
      }
      await awaitInitialized(initialized, unavailableSignal, SUBMIT_PROMPT_INIT_TIMEOUT_MS);
      if (stopping || runtimeDisposed || failed) {
        throw new Error('Pi session is not accepting input');
      }
      const adapter = interactiveAdapter;
      if (adapter === null) {
        throw new Error('Pi interactive adapter is unavailable');
      }
      adapter.submitPrompt(normalizeDraftCommandAlias(normalized, commandCatalog));
    },
    setSessionName(name: string): void {
      if (stopping || runtimeDisposed || failed) {
        throw new Error('Pi session is unavailable');
      }
      const session = (runtime as unknown as { readonly session?: SessionNamingApi }).session;
      if (typeof session?.setSessionName !== 'function') {
        throw new Error('Pi session is unavailable');
      }
      session.setSessionName(name);
    },
    setSkillPresentation(presentation: SkillPresentation): void {
      skillPresentation = normalizeSkillPresentation(presentation);
    },
    async removeQueuedMessage(kind: QueueKind, index: number, text: string): Promise<boolean> {
      const session = (runtime as unknown as { readonly session?: SessionQueueApi }).session;
      if (session === undefined) {
        return false;
      }
      const { clearQueue, steer, followUp } = session;
      if (
        typeof clearQueue !== 'function' ||
        typeof steer !== 'function' ||
        typeof followUp !== 'function'
      ) {
        return false;
      }
      const current: SessionQueueState = {
        steering: [...(session.getSteeringMessages?.() ?? [])],
        followUp: [...(session.getFollowUpMessages?.() ?? [])],
      };
      const remaining = removeQueuedMessageFromQueue(current, { kind, index, text });
      if (remaining === null) {
        return false;
      }
      const restoreSteer =
        typeof session._queueSteer === 'function'
          ? session._queueSteer.bind(session)
          : steer.bind(session);
      const restoreFollowUp =
        typeof session._queueFollowUp === 'function'
          ? session._queueFollowUp.bind(session)
          : followUp.bind(session);
      clearQueue.call(session);
      // Restore already-expanded queue text verbatim so templates and input handlers do not run twice.
      for (const message of remaining.steering) {
        await restoreSteer(message);
      }
      for (const message of remaining.followUp) {
        await restoreFollowUp(message);
      }
      return true;
    },
    stop(): Promise<void> {
      stoppingPromise ??= (async (): Promise<void> => {
        stopping = true;
        signalUnavailable();
        try {
          if (!runtimeDisposed) {
            interactiveMode.stop();
            await runtime.dispose();
            runtimeDisposed = true;
          }
        } finally {
          unsubscribeSessionEvents();
          exitInterception.restore();
          clearUncaughtMonitor();
          sandboxAgentDir?.dispose();
        }
      })();
      return stoppingPromise;
    },
  };
}

async function awaitInitialized(
  initialized: Promise<void>,
  unavailableSignal: Promise<void>,
  timeoutMs: number,
): Promise<void> {
  const timeoutHandle: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
  try {
    await Promise.race([
      initialized,
      unavailableSignal,
      new Promise<never>((_resolve, reject) => {
        const handle = setTimeout(() => {
          reject(new Error('Timed out waiting for pi interactive mode to initialize'));
        }, timeoutMs);
        handle.unref();
        timeoutHandle.timer = handle;
      }),
    ]);
  } finally {
    if (timeoutHandle.timer !== null) {
      clearTimeout(timeoutHandle.timer);
    }
  }
}

interface SessionManagerSource {
  getSessionFile?: () => string | undefined;
  getSessionId?: () => string;
  getLeafId?: () => string | null;
  getEntryCount?: () => number;
}

interface SessionSubscriptionEvent {
  readonly type: string;
  readonly steering?: readonly string[];
  readonly followUp?: readonly string[];
}

interface SessionEventSource {
  readonly isStreaming?: boolean;
  readonly sessionManager?: SessionManagerSource;
  readonly model?: unknown;
  readonly routedModel?: { readonly model?: unknown };
  getSessionFile?: () => string | undefined;
  getSessionId?: () => string;
  getSessionStats?: () => unknown;
  getContextUsage?: () => unknown;
  getSteeringMessages?: () => readonly string[];
  getFollowUpMessages?: () => readonly string[];
  subscribe?: (listener: (event: SessionSubscriptionEvent) => void) => () => void;
}

interface SessionRuntimeRebindSource {
  readonly session?: SessionEventSource;
  setRebindSession?: (rebind?: (session: SessionEventSource) => Promise<void>) => void;
}

function sessionFileOf(session: SessionEventSource): string | undefined {
  return session.getSessionFile?.() ?? session.sessionManager?.getSessionFile?.();
}

function sessionIdOf(session: SessionEventSource): string {
  return session.getSessionId?.() ?? session.sessionManager?.getSessionId?.() ?? '';
}

function safely<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

const sessionIdentityIds = new WeakMap<object, number>();
let nextSessionIdentity = 1;

function sessionIdentityOf(session: SessionEventSource): number {
  const existing = sessionIdentityIds.get(session);
  if (existing !== undefined) {
    return existing;
  }
  const id = nextSessionIdentity;
  nextSessionIdentity += 1;
  sessionIdentityIds.set(session, id);
  return id;
}

function modelIdentityOf(session: SessionEventSource): string {
  const model = safely(() => session.routedModel?.model ?? session.model);
  if (typeof model === 'string') {
    return model;
  }
  if (isRecord(model)) {
    const provider = typeof model['provider'] === 'string' ? model['provider'] : '';
    const rawId = model['id'] ?? model['modelId'];
    const id = typeof rawId === 'string' ? rawId : '';
    return `${provider}:${id}`;
  }
  return '';
}

function statsKeyOf(session: SessionEventSource): string {
  const manager = session.sessionManager;
  const sessionId = safely(() => session.getSessionId?.() ?? manager?.getSessionId?.()) ?? '';
  const leafId = safely(() => manager?.getLeafId?.() ?? null) ?? '';
  const entryCount = safely(() => manager?.getEntryCount?.() ?? null) ?? '';
  return `${String(sessionIdentityOf(session))}:${sessionId}:${leafId}:${String(entryCount)}:${modelIdentityOf(session)}`;
}

function nullableCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function meterFromSession(session: SessionEventSource): ConversationMeter {
  const stats = safely(() => session.getSessionStats?.());
  let usage: unknown = safely(() => session.getContextUsage?.());
  if (!isRecord(usage) && isRecord(stats) && isRecord(stats['contextUsage'])) {
    usage = stats['contextUsage'];
  }
  let sessionTokens = 0;
  if (isRecord(stats)) {
    const tokens = stats['tokens'];
    if (isRecord(tokens)) {
      const total = tokens['total'];
      if (typeof total === 'number' && Number.isFinite(total) && total >= 0) {
        sessionTokens = total;
      }
    }
  }
  if (isRecord(usage)) {
    return {
      contextTokens: nullableCount(usage['tokens']),
      contextWindow: nullableCount(usage['contextWindow']),
      contextPercent: nullableCount(usage['percent']),
      sessionTokens,
    };
  }
  return {
    contextTokens: null,
    contextWindow: null,
    contextPercent: null,
    sessionTokens,
  };
}

interface SessionNamingApi {
  setSessionName?: (name: string) => void;
}

interface SessionQueueApi extends SessionEventSource {
  clearQueue?: () => { readonly steering: string[]; readonly followUp: string[] };
  steer?: (text: string) => Promise<unknown>;
  followUp?: (text: string) => Promise<unknown>;
  _queueSteer?: (text: string) => Promise<unknown>;
  _queueFollowUp?: (text: string) => Promise<unknown>;
}

function subscribePiSessionEvents(
  runtime: unknown,
  onEvent: ((event: PiSessionEvent) => void) | undefined,
  agentTempDir: string | undefined,
): () => void {
  if (onEvent === undefined) {
    return () => undefined;
  }
  const runtimeSource = runtime as SessionRuntimeRebindSource;
  let active = true;
  let currentSession: SessionEventSource | undefined;
  let unsubscribeCurrent: (() => void) | undefined;
  let lastSession: SessionEventSource | undefined;
  let lastFile: string | undefined;
  let cachedStatsKey: string | null = null;
  let lastEmittedMeter: ConversationMeter | null = null;

  const emitSession = (session: SessionEventSource, force: boolean): void => {
    const sessionFile = sessionFileOf(session);
    if (!force && session === lastSession && sessionFile === lastFile) {
      return;
    }
    lastSession = session;
    lastFile = sessionFile;
    onEvent({
      type: 'session',
      sessionId: sessionIdOf(session),
      sessionFile,
      ...(agentTempDir !== undefined ? { agentTempDir } : {}),
    });
  };

  const refreshStats = (session: SessionEventSource, force = false): void => {
    const key = statsKeyOf(session);
    if (!force && key === cachedStatsKey) {
      return;
    }
    cachedStatsKey = key;
    const meter = meterFromSession(session);
    if (lastEmittedMeter !== null && metersEqual(lastEmittedMeter, meter)) {
      return;
    }
    lastEmittedMeter = meter;
    onEvent({ type: 'stats', meter });
  };

  const emitQueueAndGenerating = (session: SessionEventSource): void => {
    onEvent({
      type: 'queue',
      steering: [...(session.getSteeringMessages?.() ?? [])],
      followUp: [...(session.getFollowUpMessages?.() ?? [])],
    });
    onEvent({ type: 'generating', generating: session.isStreaming === true });
  };

  const handleEvent = (session: SessionEventSource, event: SessionSubscriptionEvent): void => {
    if (!active || session !== currentSession) {
      return;
    }
    if (event.type === 'agent_start') {
      onEvent({ type: 'generating', generating: true });
      return;
    }
    if (event.type === 'agent_settled') {
      refreshStats(session);
      onEvent({ type: 'generating', generating: false });
      return;
    }
    if (event.type === 'queue_update') {
      onEvent({
        type: 'queue',
        steering: [...(event.steering ?? [])],
        followUp: [...(event.followUp ?? [])],
      });
      return;
    }
    if (
      event.type === 'entry_appended' ||
      event.type === 'message_end' ||
      event.type === 'turn_end'
    ) {
      emitSession(session, false);
      const rawSessionFile = sessionFileOf(session);
      const sessionFile =
        rawSessionFile !== undefined && rawSessionFile.length > 0 ? rawSessionFile : undefined;
      onEvent({
        type: 'transcript-appended',
        ...(sessionFile !== undefined ? { sessionFile } : {}),
      });
      refreshStats(session);
      return;
    }
    if (event.type === 'compaction_end') {
      refreshStats(session, true);
    }
  };

  const attach = (session: SessionEventSource): void => {
    unsubscribeCurrent?.();
    unsubscribeCurrent = undefined;
    currentSession = session;
    lastSession = undefined;
    unsubscribeCurrent =
      session.subscribe?.((event) => {
        handleEvent(session, event);
      }) ?? undefined;
    emitSession(session, true);
    emitQueueAndGenerating(session);
    refreshStats(session, true);
  };

  const initial = runtimeSource.session;
  if (initial !== undefined) {
    attach(initial);
  }
  const setRebind = runtimeSource.setRebindSession;
  if (typeof setRebind === 'function') {
    try {
      setRebind.call(runtimeSource, (nextSession) => {
        if (!active) {
          return Promise.resolve();
        }
        attach(nextSession);
        return Promise.resolve();
      });
    } catch {
      // A runtime without rebind support keeps the initial subscription only.
    }
  }

  return () => {
    if (!active) {
      return;
    }
    active = false;
    unsubscribeCurrent?.();
    unsubscribeCurrent = undefined;
    currentSession = undefined;
    const clearRebind = runtimeSource.setRebindSession;
    if (typeof clearRebind === 'function') {
      try {
        clearRebind.call(runtimeSource, undefined);
      } catch {
        // Ignore cleanup failures on a disposed runtime.
      }
    }
  };
}

function resolveSandboxChildExtensionPath(): string | undefined {
  const candidate = join(__dirname, 'sandbox-child-extension.js');
  return existsSync(candidate) ? candidate : undefined;
}

function resolveBundledExtensionPaths(settingsManager: SettingsManager): string[] {
  if (settingsConfigurePackage(settingsManager, PI_SUBAGENTS_PACKAGE)) {
    return [];
  }
  const subagentsRoot = resolvePackageRoot(PI_SUBAGENTS_PACKAGE);
  if (subagentsRoot === undefined) {
    console.error('[pocockpit] bundled pi-subagents package was not found');
    return [];
  }
  return [subagentsRoot];
}

function settingsConfigurePackage(settingsManager: SettingsManager, packageName: string): boolean {
  const packages: PackageSource[] = [
    ...(settingsManager.getGlobalSettings().packages ?? []),
    ...(settingsManager.getProjectSettings().packages ?? []),
  ];
  return packages.some((entry) => packageSourceName(entry) === packageName);
}

function packageSourceName(entry: PackageSource): string | undefined {
  const source = typeof entry === 'string' ? entry : entry.source;
  if (source.startsWith('npm:')) {
    const spec = source.slice('npm:'.length).trim();
    if (spec.startsWith('@')) {
      const versionIndex = spec.indexOf('@', 1);
      return versionIndex === -1 ? spec : spec.slice(0, versionIndex);
    }
    const versionIndex = spec.indexOf('@');
    return versionIndex === -1 ? spec : spec.slice(0, versionIndex);
  }
  const trimmed = source.replace(/\/+$/, '').replace(/\.git$/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

function resolvePackageRoot(packageName: string): string | undefined {
  let directory = __dirname;
  for (;;) {
    const candidate = join(directory, 'node_modules', packageName);
    const manifestPath = join(candidate, 'package.json');
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown;
        if (isRecord(manifest) && manifest['name'] === packageName) {
          return candidate;
        }
      } catch {
        return undefined;
      }
    }
    const parent = dirname(directory);
    if (parent === directory) {
      return undefined;
    }
    directory = parent;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
