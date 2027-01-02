import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SessionManager as PiSessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';

import { APP_STATE_FILENAME, createStateStore, readAppState } from '../src/main/app-state';
import { createAttachmentStore } from '../src/main/attachment-store';
import type { AttachmentStore } from '../src/main/attachment-store';
import { createQuestionnaireStore } from '../src/main/questionnaire-store';
import type { QuestionnaireStore } from '../src/main/questionnaire-store';
import { createRetroStore } from '../src/main/retro-store';
import type { RetroStore } from '../src/main/retro-store';
import { createRetroHandoffWriter } from '../src/main/retro-handoff-writer';
import type { RetroHandoffWriter } from '../src/main/retro-handoff-writer';
import { createSessionManager } from '../src/main/session-manager';
import type {
  SessionManager,
  SessionWorker,
  SessionWorkerStart,
  TerminalOutputEvent,
} from '../src/main/session-manager';
import type { CommandResult, CommandRunner, ProjectRepoDeps } from '../src/main/project-repos';
import { createSessionStore } from '../src/main/session-store';
import type { DiscoveredSession, SessionStore } from '../src/main/session-store';
import type { SessionArtifact } from '../src/shared/bridge';
import { EMPTY_WORKER_SANDBOX_SNAPSHOT } from '../src/shared/sandbox-agent';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import { projectSidebar } from '../src/shared/sidebar';
import {
  PROJECT_DIRECTORY_INVALID_ERROR,
  PROJECT_TARGET_UNAVAILABLE_ERROR,
} from '../src/shared/project';
import type { DraftCommand } from '../src/shared/draft-command';
import type {
  MainToWorkerMessage,
  WorkerToMainMessage,
} from '../src/shared/session-worker-protocol';
import { QUESTIONNAIRES_STATE_VERSION } from '../src/shared/questionnaire';
import type { PendingQuestionnaire, QuestionnaireRecord } from '../src/shared/questionnaire';
import { RETROS_STATE_VERSION } from '../src/shared/retro';
import type { PendingRetro, RetroRecord } from '../src/shared/retro';
import type { SkillPresentation } from '../src/shared/skills';
import { writePiTranscript } from './helpers/pi-transcript';
import {
  PROJECT_BRANCH_ANIMALS,
  PROJECT_BRANCH_CITIES,
  PROJECT_BRANCH_COLORS,
} from '../src/shared/project-branch';

interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  killed: boolean;
  autoExitOnStop: boolean;
  failRenamePost: boolean;
  failQuestionnairePost: boolean;
  failRetroSubmitPost: boolean;
  emit(message: WorkerToMainMessage): void;
  emitExit(code: number): void;
}

class FakeWorkers {
  readonly spawned: { readonly start: SessionWorkerStart; readonly worker: FakeWorker }[] = [];
  autoExitOnStop = true;

  readonly factory = (start: SessionWorkerStart): SessionWorker => {
    const worker = this.createWorker();
    this.spawned.push({ start, worker });
    return worker;
  };

  createWorker(): FakeWorker {
    const sent: MainToWorkerMessage[] = [];
    const messageListeners: ((message: unknown) => void)[] = [];
    const exitListeners: ((code: number) => void)[] = [];
    let exited = false;
    const emitExit = (code: number): void => {
      if (exited) {
        return;
      }
      exited = true;
      for (const listener of exitListeners) {
        listener(code);
      }
    };
    const worker: FakeWorker = {
      sent,
      killed: false,
      autoExitOnStop: this.autoExitOnStop,
      failRenamePost: false,
      failQuestionnairePost: false,
      failRetroSubmitPost: false,
      postMessage(message) {
        if (worker.failRenamePost && message.type === 'rename') {
          throw new Error('worker channel is closed');
        }
        if (worker.failQuestionnairePost && message.type === 'questionnaire-resolve') {
          throw new Error('worker channel is closed');
        }
        if (
          worker.failRetroSubmitPost &&
          message.type === 'retro-resolve' &&
          message.outcome === 'Submitted'
        ) {
          throw new Error('worker channel is closed');
        }
        sent.push(message);
        if (message.type === 'stop' && worker.autoExitOnStop) {
          queueMicrotask(() => {
            emitExit(0);
          });
        }
      },
      onMessage(listener) {
        messageListeners.push(listener);
      },
      onExit(listener) {
        exitListeners.push(listener);
      },
      kill() {
        worker.killed = true;
        emitExit(0);
      },
      emit(message) {
        for (const listener of messageListeners) {
          listener(message);
        }
      },
      emitExit,
    };
    return worker;
  }
}

interface ArchiveConfirmation {
  readonly sessionId: string;
  readonly title: string;
}

interface ProjectArchiveConfirmation {
  readonly projectId: string;
  readonly name: string;
  readonly generatingCount: number;
}

interface Harness {
  readonly manager: SessionManager;
  readonly workers: FakeWorkers;
  readonly store: SessionStore;
  readonly questionnaires: QuestionnaireStore;
  readonly retros: RetroStore;
  readonly statePath: string;
  readonly attachments: AttachmentStore;
  readonly handoffsDir: string;
  setNow(value: string): void;
  readonly catalogs: number;
  readonly outputs: TerminalOutputEvent[];
  readonly artifacts: SessionArtifact[];
  readonly directories: Set<string>;
  readonly confirmations: ArchiveConfirmation[];
  readonly projectConfirmations: ProjectArchiveConfirmation[];
  readonly transcriptActivity: {
    readonly sessionId: string;
    readonly sessionFile: string | undefined;
  }[];
  confirmProjectArchiveResult: boolean;
  confirmArchiveResult: boolean;
  deferConfirmations: boolean;
  resolveConfirmation(value: boolean): void;
  notifyCount(): number;
}

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

const defaultSkillPreferences: SkillPresentation = { order: 'skills', disabledSkills: [] };

const discoveredAlpha: DiscoveredSession = {
  id: 'a1',
  path: '/pi/a1.jsonl',
  workingDirectory: '/work/alpha',
  name: 'Alpha work',
  modifiedAt: '2025-01-02T00:00:00.000Z',
};

const discoveredBeta: DiscoveredSession = {
  id: 'b1',
  path: '/pi/b1.jsonl',
  workingDirectory: '/work/beta',
  firstMessage: 'Beta work',
  modifiedAt: '2025-01-01T00:00:00.000Z',
};

const discoveredSessions: readonly DiscoveredSession[] = [discoveredAlpha, discoveredBeta];

function tempDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'pocockpit-session-manager-'));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function createHarness(
  options: {
    readonly draftIdleTimeoutMs?: number;
    readonly discovered?: readonly DiscoveredSession[];
    readonly promoteDraftSandbox?: (draftId: string, sessionId: string) => boolean;
    readonly sandboxSnapshotFor?: (sessionId: string) => WorkerSandboxSnapshot;
    readonly seedState?: (statePath: string) => void;
    readonly now?: string;
    readonly repoDeps?: ProjectRepoDeps;
    readonly random?: () => number;
    readonly retroHandoffWriter?: (handoffsDir: string, now: () => string) => RetroHandoffWriter;
    readonly getSkillPreferences?: () => SkillPresentation;
  } = {},
): Harness {
  const directory = tempDirectory();
  const handoffsDir = path.join(tempDirectory(), 'handoffs');
  const statePath = path.join(directory, APP_STATE_FILENAME);
  options.seedState?.(statePath);
  const appState = createStateStore(statePath, () => undefined);
  const attachments = createAttachmentStore({ appState, logError: () => undefined });
  let currentNow = options.now ?? '2025-02-01T00:00:00.000Z';
  const questionnaires = createQuestionnaireStore({
    appState,
    now: () => currentNow,
    logError: () => undefined,
  });
  const retros = createRetroStore({
    appState,
    now: () => currentNow,
    logError: () => undefined,
  });
  const retroHandoffWriter = options.retroHandoffWriter
    ? options.retroHandoffWriter(handoffsDir, () => currentNow)
    : createRetroHandoffWriter({ handoffsDir, now: () => currentNow });
  const store = createSessionStore({
    appState,
    discover: () => Promise.resolve(options.discovered ?? discoveredSessions),
    logError: () => undefined,
  });
  const workers = new FakeWorkers();
  const outputs: TerminalOutputEvent[] = [];
  const artifacts: SessionArtifact[] = [];
  const directories = new Set(['/work/alpha', '/work/beta']);
  let nextSession = 1;
  const confirmations: ArchiveConfirmation[] = [];
  const projectConfirmations: ProjectArchiveConfirmation[] = [];
  const transcriptActivity: {
    readonly sessionId: string;
    readonly sessionFile: string | undefined;
  }[] = [];
  const pendingConfirmations: ((value: boolean) => void)[] = [];
  const harness: Harness = {
    manager: undefined as unknown as SessionManager,
    workers,
    store,
    questionnaires,
    retros,
    statePath,
    attachments,
    handoffsDir,
    setNow(value) {
      currentNow = value;
    },
    catalogs: 0,
    outputs,
    artifacts,
    directories,
    confirmations,
    projectConfirmations,
    transcriptActivity,
    confirmProjectArchiveResult: true,
    confirmArchiveResult: true,
    deferConfirmations: false,
    resolveConfirmation(value) {
      const resolve = pendingConfirmations.shift();
      resolve?.(value);
    },
    notifyCount: () => catalogNotifications,
  };
  let catalogNotifications = 0;
  const manager = createSessionManager({
    store,
    attachments,
    questionnaires,
    retros,
    retroHandoffWriter,
    spawnWorker: workers.factory,
    directoryExists: (projectPath) => directories.has(projectPath),
    stopTimeoutMs: 50,
    readyTimeoutMs: 100,
    ...(options.draftIdleTimeoutMs !== undefined
      ? { draftIdleTimeoutMs: options.draftIdleTimeoutMs }
      : {}),
    ...(options.promoteDraftSandbox !== undefined
      ? { promoteDraftSandbox: options.promoteDraftSandbox }
      : {}),
    ...(options.sandboxSnapshotFor !== undefined
      ? { sandboxSnapshotFor: options.sandboxSnapshotFor }
      : {}),
    ...(options.repoDeps !== undefined ? { repoDeps: options.repoDeps } : {}),
    ...(options.random !== undefined ? { random: options.random } : {}),
    ...(options.getSkillPreferences !== undefined
      ? { getSkillPreferences: options.getSkillPreferences }
      : {}),
    createSessionId: () => `new-${String(nextSession++)}`,
    now: () => new Date(currentNow),
    confirmArchive: (request) => {
      confirmations.push({ sessionId: request.sessionId, title: request.title });
      if (!harness.deferConfirmations) {
        return Promise.resolve(harness.confirmArchiveResult);
      }
      return new Promise<boolean>((resolve) => {
        pendingConfirmations.push(resolve);
      });
    },
    onTranscriptActivity: (sessionId, sessionFile) => {
      transcriptActivity.push({ sessionId, sessionFile });
    },
    confirmArchiveProject: (request) => {
      projectConfirmations.push({
        projectId: request.projectId,
        name: request.name,
        generatingCount: request.generatingCount,
      });
      if (!harness.deferConfirmations) {
        return Promise.resolve(harness.confirmProjectArchiveResult);
      }
      return new Promise<boolean>((resolve) => {
        pendingConfirmations.push(resolve);
      });
    },
  });
  manager.onCatalogChanged(() => {
    catalogNotifications += 1;
  });
  manager.onTerminalOutput((event) => {
    outputs.push(event);
  });
  manager.onArtifactPublished((event) => {
    artifacts.push(event);
  });
  return Object.assign(harness, { manager });
}

async function refreshHarness(harness: Harness): Promise<void> {
  await harness.store.refresh();
}

function sessionOf(harness: Harness, sessionId: string) {
  return harness.manager.snapshot().sessions.find((session) => session.id === sessionId);
}

let projectFixtureIndex = 0;

function nextFixtureBranch(): string {
  const index = projectFixtureIndex;
  projectFixtureIndex += 1;
  const color = PROJECT_BRANCH_COLORS[index % PROJECT_BRANCH_COLORS.length] ?? 'teal';
  const city =
    PROJECT_BRANCH_CITIES[
      Math.floor(index / PROJECT_BRANCH_COLORS.length) % PROJECT_BRANCH_CITIES.length
    ] ?? 'kyoto';
  const animal =
    PROJECT_BRANCH_ANIMALS[
      Math.floor(index / (PROJECT_BRANCH_COLORS.length * PROJECT_BRANCH_CITIES.length)) %
        PROJECT_BRANCH_ANIMALS.length
    ] ?? 'otter';
  return `feat/${color}-${city}-${animal}`;
}

async function createProjectFixture(harness: Harness, name: string, directory = '/work/alpha') {
  const result = await harness.manager.createProjectWithDetails({
    name,
    directory,
    branch: nextFixtureBranch(),
    note: '',
  });
  if (!result.ok) {
    throw new Error(`failed to create fixture Project: ${result.error}`);
  }
  return result.project;
}

const QUESTIONNAIRE_CREATED_AT = '2025-01-15T10:00:00.000Z';

function pendingQuestionnaire(
  overrides: {
    readonly id?: string;
    readonly context?: string;
    readonly createdAt?: string;
  } = {},
): PendingQuestionnaire {
  return {
    id: overrides.id ?? 'q-1',
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    questions: [
      { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
      { prompt: 'Which deployment target?' },
    ],
    createdAt: overrides.createdAt ?? QUESTIONNAIRE_CREATED_AT,
  };
}

function pendingRecordOf(
  overrides: {
    readonly id?: string;
    readonly context?: string;
    readonly createdAt?: string;
  } = {},
): QuestionnaireRecord {
  const pending = pendingQuestionnaire(overrides);
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    questions: pending.questions,
    createdAt: pending.createdAt,
  };
}

const RETRO_CREATED_AT = '2025-01-15T11:00:00.000Z';

function pendingRetro(
  overrides: { readonly id?: string; readonly context?: string; readonly createdAt?: string } = {},
): PendingRetro {
  return {
    id: overrides.id ?? 'r-1',
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    items: [
      {
        title: 'Tighten the seam',
        finding: 'Two modules own the same state.',
        recommendation: 'Move ownership into the store.',
      },
      { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
    ],
    createdAt: overrides.createdAt ?? RETRO_CREATED_AT,
  };
}

function pendingRetroRecordOf(
  overrides: { readonly id?: string; readonly context?: string; readonly createdAt?: string } = {},
): RetroRecord {
  const pending = pendingRetro(overrides);
  return {
    id: pending.id,
    status: 'Pending',
    ...(pending.context !== undefined ? { context: pending.context } : {}),
    items: pending.items,
    createdAt: pending.createdAt,
  };
}

describe('Session Manager Retros', () => {
  it('overlays a worker retro-pending onto the Session and records it in the store', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const pending = pendingRetro({ id: 'r-1', context: 'Wrap-up' });
    const notifications = harness.notifyCount();

    alpha?.emit({ type: 'retro-pending', pending });

    const record = pendingRetroRecordOf({ id: 'r-1', context: 'Wrap-up' });
    expect(harness.retros.snapshot('a1')).toEqual({ sessionId: 'a1', records: [record] });
    expect(harness.manager.getRetroSnapshot('a1')).toEqual({
      sessionId: 'a1',
      records: [record],
    });
    expect(harness.manager.getRetroSnapshot('b1')).toEqual({ sessionId: 'b1', records: [] });
    expect(sessionOf(harness, 'a1')?.pendingRetro).toEqual(pending);
    expect(sessionOf(harness, 'b1')?.pendingRetro).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
    const persisted = JSON.parse(readFileSync(harness.statePath, 'utf8')) as {
      readonly retros?: unknown;
      readonly questionnaires?: unknown;
    };
    expect(persisted.retros).toEqual({
      version: RETROS_STATE_VERSION,
      sessions: { a1: [record] },
    });
    expect(persisted.questionnaires).toBeUndefined();
  });

  it('ignores retro-pending from a Draft worker and rejects Draft dismissal', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/draft');
    const prepared = harness.manager.prepareDraft('/work/draft');
    const draftWorker = harness.workers.spawned.at(-1)?.worker;
    draftWorker?.emit({ type: 'ready', sessionId: 'new-1', sessionFile: '/pi/new-1.jsonl' });
    draftWorker?.emit({ type: 'commands', commands: [] });
    await expect(prepared).resolves.toEqual([]);

    draftWorker?.emit({ type: 'retro-pending', pending: pendingRetro() });

    expect(harness.retros.snapshot('new-1').records).toEqual([]);
    expect(harness.manager.dismissRetro('new-1', 'r-1')).toBe(false);
    expect(draftWorker?.sent.some((message) => message.type === 'retro-resolve')).toBe(false);
  });

  it('dismisses a pending Retro, tells the agent the human skipped it, and keeps a Dismissed record', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-1', context: 'Context' }),
    });
    harness.setNow('2025-02-02T03:04:05.000Z');
    const notifications = harness.notifyCount();

    expect(harness.manager.dismissRetro('a1', 'r-1')).toBe(true);

    expect(alpha?.sent.filter((message) => message.type === 'retro-resolve')).toEqual([
      { type: 'retro-resolve', id: 'r-1', outcome: 'Dismissed' },
    ]);
    expect(harness.retros.snapshot('a1').records).toEqual([
      {
        id: 'r-1',
        status: 'Dismissed',
        context: 'Context',
        items: pendingRetro({ id: 'r-1', context: 'Context' }).items,
        createdAt: RETRO_CREATED_AT,
        resolvedAt: '2025-02-02T03:04:05.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingRetro).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
  });

  it('sends Submit & redo to the agent, closes the record as Redone without a handoff, and links the follow-up', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-1', context: 'Context' }),
    });
    harness.setNow('2025-02-02T03:04:05.000Z');
    const additions = [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }];

    expect(
      harness.manager.redoRetro(
        'a1',
        'r-1',
        ['  Ship the seam  ', ''],
        '  Please redo  ',
        additions,
      ),
    ).toBe(true);

    expect(alpha?.sent.filter((message) => message.type === 'retro-resolve')).toEqual([
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Redone',
        fixes: ['  Ship the seam  ', ''],
        remarks: '  Please redo  ',
        additions,
      },
    ]);
    expect(harness.retros.snapshot('a1').records).toEqual([
      {
        id: 'r-1',
        status: 'Redone',
        context: 'Context',
        items: [
          {
            title: 'Tighten the seam',
            finding: 'Two modules own the same state.',
            recommendation: 'Move ownership into the store.',
            acceptedFix: 'Ship the seam',
          },
          { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
        ],
        additions,
        remarks: 'Please redo',
        createdAt: RETRO_CREATED_AT,
        resolvedAt: '2025-02-02T03:04:05.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingRetro).toBeUndefined();
    const persisted = readFileSync(harness.statePath, 'utf8');
    expect(persisted).not.toContain('handoff');

    harness.setNow('2025-02-02T03:05:00.000Z');
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-follow-up', createdAt: '2025-02-02T03:05:00.000Z' }),
    });
    expect(
      harness.retros
        .snapshot('a1')
        .records.map((record) => [record.id, record.status, record.followUpId]),
    ).toEqual([
      ['r-follow-up', 'Pending', undefined],
      ['r-1', 'Redone', 'r-follow-up'],
    ]);
  });

  it('writes the Retro Handoff on Submit, stores path and document, and tells the agent the human submitted', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-1', context: 'Context' }),
    });
    harness.setNow('2025-02-02T03:04:05.000Z');
    const notifications = harness.notifyCount();

    const result = harness.manager.submitRetro(
      'a1',
      'r-1',
      ['  Ship the seam  ', ''],
      '  About to ship  ',
    );

    expect(result).toEqual({ ok: true });
    const expectedPath = path.join(harness.handoffsDir, 'alpha-work.md');
    const records = harness.retros.snapshot('a1').records;
    expect(records).toHaveLength(1);
    const record = records[0];
    expect(record?.status).toBe('Submitted');
    expect(record?.handoffPath).toBe(expectedPath);
    expect(record?.remarks).toBe('About to ship');
    expect(record?.items[0]?.acceptedFix).toBe('Ship the seam');
    expect(record?.items[1]?.acceptedFix).toBeUndefined();
    expect(existsSync(expectedPath)).toBe(true);
    const document = readFileSync(expectedPath, 'utf8');
    expect(record?.handoffDocument).toBe(document);
    expect(document.split('\n')[0]).toBe(`/implement, read ${expectedPath}`);
    expect(document).toContain('## Remarks');
    expect(document).not.toContain('Drop dead copy');
    expect(alpha?.sent.filter((message) => message.type === 'retro-resolve')).toEqual([
      {
        type: 'retro-resolve',
        id: 'r-1',
        outcome: 'Submitted',
        fixes: ['  Ship the seam  ', ''],
        remarks: '  About to ship  ',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingRetro).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
  });

  it('slugs the Retro Handoff from the Project name when the Session belongs to a Project', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Pocockpit');
    harness.manager.moveSession('a1', project.id);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });

    const first = harness.manager.submitRetro('a1', 'r-1', ['Ship the seam', ''], '');
    expect(first).toEqual({ ok: true });
    const firstPath = harness.retros.snapshot('a1').records[0]?.handoffPath;
    expect(firstPath).toBe(path.join(harness.handoffsDir, 'pocockpit.md'));

    harness.setNow('2025-02-02T04:00:00.000Z');
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-2' }) });
    const second = harness.manager.submitRetro('a1', 'r-2', ['Ship the seam', ''], '');
    expect(second).toEqual({ ok: true });
    const records = harness.retros.snapshot('a1').records;
    expect(records.find((record) => record.id === 'r-2')?.handoffPath).toBe(
      path.join(harness.handoffsDir, 'pocockpit-2.md'),
    );
  });

  it('rejects a gated Submit without writing a handoff, resolving the Retro, or messaging the agent', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });

    expect(harness.manager.submitRetro('a1', 'r-1', ['', '   '], 'About to ship')).toEqual({
      ok: false,
      error: 'Accept at least one Retro Item to submit.',
    });
    expect(harness.manager.submitRetro('a1', 'wrong', ['Ship the seam', ''], '')).toEqual({
      ok: false,
      error: 'This Retro is no longer pending in this Session.',
    });
    expect(harness.manager.submitRetro('missing', 'r-1', ['Ship the seam', ''], '')).toEqual({
      ok: false,
      error: 'This Retro is no longer pending in this Session.',
    });

    expect(harness.retros.snapshot('a1').records).toHaveLength(1);
    expect(harness.retros.snapshot('a1').records[0]?.status).toBe('Pending');
    expect(harness.retros.snapshot('a1').records[0]?.handoffPath).toBeUndefined();
    expect(alpha?.sent.some((message) => message.type === 'retro-resolve')).toBe(false);
    expect(existsSync(harness.handoffsDir)).toBe(false);
  });

  it('keeps the Pending Retro actionable and returns the error when the handoff write fails', async () => {
    const harness = createHarness({
      retroHandoffWriter: (handoffsDir, now) =>
        createRetroHandoffWriter({
          handoffsDir,
          now,
          fileSystem: {
            ensureDir() {
              return undefined;
            },
            exists() {
              return false;
            },
            writeNew() {
              throw new Error('disk full');
            },
          },
        }),
    });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });

    expect(harness.manager.submitRetro('a1', 'r-1', ['Ship the seam', ''], '')).toEqual({
      ok: false,
      error: 'disk full',
    });

    expect(harness.retros.snapshot('a1').records).toEqual([pendingRetroRecordOf({ id: 'r-1' })]);
    expect(sessionOf(harness, 'a1')?.pendingRetro?.id).toBe('r-1');
    expect(alpha?.sent.some((message) => message.type === 'retro-resolve')).toBe(false);
    expect(existsSync(path.join(harness.handoffsDir, 'alpha-work.md'))).toBe(false);
  });

  it('removes the written handoff and keeps the Pending Retro when the Submit post fails', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });
    if (alpha !== undefined) {
      alpha.failRetroSubmitPost = true;
    }
    const handoffPath = path.join(harness.handoffsDir, 'alpha-work.md');

    expect(harness.manager.submitRetro('a1', 'r-1', ['Ship the seam', ''], '')).toEqual({
      ok: false,
      error: 'This Retro is no longer pending in this Session.',
    });

    expect(existsSync(handoffPath)).toBe(false);
    expect(harness.retros.snapshot('a1').records).toEqual([pendingRetroRecordOf({ id: 'r-1' })]);
    expect(sessionOf(harness, 'a1')?.pendingRetro?.id).toBe('r-1');
  });

  it('rejects Submit & redo without a matching active Pending Retro', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    expect(harness.manager.redoRetro('a1', 'r-1', [], '', [])).toBe(false);
    expect(harness.manager.redoRetro('missing', 'r-1', [], '', [])).toBe(false);

    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });
    expect(harness.manager.redoRetro('a1', 'r-wrong', [], '', [])).toBe(false);
    expect(harness.manager.redoRetro('b1', 'r-1', [], '', [])).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'retro-resolve')).toBe(false);
    expect(harness.retros.snapshot('a1').records).toEqual([pendingRetroRecordOf({ id: 'r-1' })]);
  });

  it('rejects dismiss without a matching active Pending Retro', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    expect(harness.manager.dismissRetro('a1', 'r-1')).toBe(false);
    expect(harness.manager.dismissRetro('missing', 'r-1')).toBe(false);

    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });
    expect(harness.manager.dismissRetro('a1', 'r-wrong')).toBe(false);
    expect(harness.manager.dismissRetro('b1', 'r-1')).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'retro-resolve')).toBe(false);
    expect(harness.retros.snapshot('a1').records).toEqual([pendingRetroRecordOf({ id: 'r-1' })]);
  });

  it('marks a Pending Retro Stale when the worker exits or the Session is archived', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-1', context: 'Context' }),
    });

    harness.setNow('2025-02-02T03:04:05.000Z');
    alpha?.emit({ type: 'exited', code: 1 });

    expect(harness.retros.snapshot('a1').records).toEqual([
      {
        ...pendingRetroRecordOf({ id: 'r-1', context: 'Context' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T03:04:05.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingRetro).toBeUndefined();
  });

  it('marks a Pending Retro Stale on archive, and a new Pending Retro supersedes an older one', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[2]?.worker ?? harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-old' }) });

    harness.setNow('2025-02-03T00:00:00.000Z');
    alpha?.emit({
      type: 'retro-pending',
      pending: pendingRetro({ id: 'r-new', createdAt: '2025-02-03T00:00:00.000Z' }),
    });
    let records = harness.retros.snapshot('a1').records;
    expect(records.map((record) => [record.id, record.status])).toEqual([
      ['r-new', 'Pending'],
      ['r-old', 'Stale'],
    ]);

    harness.setNow('2025-02-04T00:00:00.000Z');
    expect(await harness.manager.archiveSession('a1')).toBe(true);
    records = harness.retros.snapshot('a1').records;
    expect(records.map((record) => [record.id, record.status])).toEqual([
      ['r-new', 'Stale'],
      ['r-old', 'Stale'],
    ]);
  });

  it('marks pending Retros Stale when the worker stops or is replaced', async () => {
    const harness = createHarness();
    harness.workers.autoExitOnStop = false;
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const first = harness.workers.spawned[0]?.worker;
    first?.emit({ type: 'retro-pending', pending: pendingRetro({ id: 'r-1' }) });

    await harness.manager.shutdown();

    expect(harness.retros.snapshot('a1').records.map((record) => record.status)).toEqual(['Stale']);
  });

  it('normalizes a stored Pending Retro to Stale on load', async () => {
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            retros: {
              version: RETROS_STATE_VERSION,
              sessions: { a1: [pendingRetroRecordOf({ id: 'r-pending' })] },
            },
          }),
          'utf8',
        );
      },
    });
    await refreshHarness(harness);

    expect(harness.retros.snapshot('a1').records).toEqual([
      {
        ...pendingRetroRecordOf({ id: 'r-pending' }),
        status: 'Stale',
        resolvedAt: RETRO_CREATED_AT,
      },
    ]);
  });
});

describe('Session Manager lifecycle', () => {
  it('starts idle with no worker processes', async () => {
    const harness = createHarness();
    await refreshHarness(harness);

    expect(harness.workers.spawned).toHaveLength(0);
    expect(harness.manager.snapshot().sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
  });

  it('spawns exactly one worker when focusing a dormant Session', async () => {
    const harness = createHarness();
    await refreshHarness(harness);

    expect(harness.manager.focusSession('a1')).toBe(true);
    expect(harness.workers.spawned).toHaveLength(1);
    const start = harness.workers.spawned[0]?.start;
    expect(start).toEqual({
      sessionId: 'a1',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(harness.workers.spawned[0]?.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(sessionOf(harness, 'a1')?.running).toBe(true);
    expect(sessionOf(harness, 'a1')?.generating).toBe(false);
    expect(harness.manager.snapshot().focusedSessionId).toBe('a1');

    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(1);
  });

  it('forwards transcript append signals without reloading the Session', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'ready', sessionId: 'a1', sessionFile: '/pi/a1.jsonl' });
    const sentBefore = alpha?.sent.length ?? 0;

    alpha?.emit({ type: 'transcript-appended', sessionFile: '/pi/a1.jsonl' });
    alpha?.emit({ type: 'transcript-appended' });

    expect(harness.transcriptActivity).toEqual([
      { sessionId: 'a1', sessionFile: '/pi/a1.jsonl' },
      { sessionId: 'a1', sessionFile: undefined },
    ]);
    expect(harness.workers.spawned).toHaveLength(1);
    expect(alpha?.sent).toHaveLength(sentBefore);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('tracks the agent temp dirs of live workers for the Footprint', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    expect(harness.manager.runningAgentTempDirs()).toEqual([]);

    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'ready',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-aaa111',
    });
    expect(harness.manager.runningAgentTempDirs()).toEqual(['/tmp/pocockpit-agent-aaa111']);

    harness.manager.focusSession('b1');
    harness.workers.spawned[1]?.worker.emit({
      type: 'ready',
      sessionId: 'b1',
      sessionFile: '/pi/b1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-bbb222',
    });
    expect([...harness.manager.runningAgentTempDirs()].sort()).toEqual([
      '/tmp/pocockpit-agent-aaa111',
      '/tmp/pocockpit-agent-bbb222',
    ]);

    await harness.manager.archiveSession('a1');
    expect(harness.manager.runningAgentTempDirs()).toEqual(['/tmp/pocockpit-agent-bbb222']);
  });

  it('tracks the agent temp dir the worker creates before the Session is ready', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    alpha?.emit({ type: 'agent-temp', agentTempDir: '/tmp/pocockpit-agent-early1' });
    expect(harness.manager.runningAgentTempDirs()).toEqual(['/tmp/pocockpit-agent-early1']);

    alpha?.emit({
      type: 'ready',
      sessionId: 'a1',
      sessionFile: '/pi/a1.jsonl',
      agentTempDir: '/tmp/pocockpit-agent-early1',
    });
    expect(harness.manager.runningAgentTempDirs()).toEqual(['/tmp/pocockpit-agent-early1']);
  });

  it('keeps a stopping worker agent temp dir tracked until the worker exits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.workers.autoExitOnStop = false;
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'agent-temp', agentTempDir: '/tmp/pocockpit-agent-stopping1' });

    await harness.manager.archiveSession('a1');

    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.manager.runningAgentTempDirs()).toEqual(['/tmp/pocockpit-agent-stopping1']);

    alpha?.emitExit(0);
    expect(harness.manager.runningAgentTempDirs()).toEqual([]);
  });

  it('drops the agent temp dir once the worker exits unexpectedly', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'agent-temp', agentTempDir: '/tmp/pocockpit-agent-crashed1' });

    alpha?.emitExit(1);

    expect(harness.manager.runningAgentTempDirs()).toEqual([]);
  });

  it('routes terminal input, resize and output by Session identity', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;

    harness.manager.handleTerminalInput('a1', 'alpha-key');
    harness.manager.handleTerminalInput('b1', 'beta-key');
    harness.manager.handleTerminalResize('a1', { cols: 120, rows: 30 });
    harness.manager.handleTerminalInput('unknown', 'dropped');

    expect(alpha?.sent).toContainEqual({ type: 'input', data: 'alpha-key' });
    expect(alpha?.sent).toContainEqual({ type: 'resize', cols: 120, rows: 30 });
    expect(beta?.sent).toContainEqual({ type: 'input', data: 'beta-key' });
    expect(
      beta?.sent.some((message) => message.type === 'input' && message.data === 'alpha-key'),
    ).toBe(false);
    expect(beta?.sent.some((message) => message.type === 'resize')).toBe(false);
    expect(
      alpha?.sent.some((message) => message.type === 'input' && message.data === 'beta-key'),
    ).toBe(false);

    alpha?.emit({ type: 'output', data: 'alpha-out' });
    beta?.emit({ type: 'output', data: 'beta-out' });
    expect(harness.outputs).toEqual([
      { sessionId: 'a1', data: 'alpha-out' },
      { sessionId: 'b1', data: 'beta-out' },
    ]);
  });

  it('keeps earlier Sessions Running and streaming when focus switches', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });

    harness.manager.focusSession('b1');
    const beta = harness.workers.spawned[1]?.worker;

    expect(harness.workers.spawned).toHaveLength(2);
    expect(sessionOf(harness, 'a1')?.running).toBe(true);
    expect(sessionOf(harness, 'a1')?.generating).toBe(true);
    expect(sessionOf(harness, 'b1')?.running).toBe(true);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
    expect(alpha?.killed).toBe(false);

    alpha?.emit({ type: 'output', data: 'background-stream' });
    expect(harness.outputs).toEqual([{ sessionId: 'a1', data: 'background-stream' }]);
    expect(beta?.sent.some((message) => message.type === 'stop')).toBe(false);

    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(2);
  });

  it('sets an unread dot when a background Session finishes a reply and clears it on focus', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });

    harness.manager.focusSession('b1');
    alpha?.emit({ type: 'state', generating: false, queue: { steering: [], followUp: [] } });
    expect(sessionOf(harness, 'a1')?.unread).toBe(true);
    expect(sessionOf(harness, 'b1')?.unread).toBeUndefined();

    harness.manager.focusSession('a1');
    expect(sessionOf(harness, 'a1')?.unread).toBeUndefined();
  });

  it('does not set an unread dot when the Focused Session finishes a reply', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    alpha?.emit({ type: 'state', generating: false, queue: { steering: [], followUp: [] } });

    expect(sessionOf(harness, 'a1')?.unread).toBeUndefined();
  });
});

describe('Session Manager archiving', () => {
  it('archives a non-generating Session directly without asking for confirmation', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    const archived = await harness.manager.archiveSession('a1');

    expect(archived).toBe(true);
    expect(harness.confirmations).toEqual([]);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
  });

  it('asks for confirmation before archiving a generating Session and stops it once confirmed', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });

    const archived = await harness.manager.archiveSession('a1');

    expect(archived).toBe(true);
    expect(harness.confirmations).toEqual([{ sessionId: 'a1', title: 'Alpha work' }]);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.generating).toBeUndefined();
  });

  it('keeps a generating Session Running when archiving is declined', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    harness.confirmArchiveResult = false;

    const archived = await harness.manager.archiveSession('a1');

    expect(archived).toBe(false);
    expect(harness.confirmations).toHaveLength(1);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
    expect(alpha?.killed).toBe(false);
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(sessionOf(harness, 'a1')?.running).toBe(true);
    expect(sessionOf(harness, 'a1')?.generating).toBe(true);
    expect(harness.manager.snapshot().focusedSessionId).toBe('a1');
  });

  it('ignores a repeated archive request while confirmation is pending', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    harness.deferConfirmations = true;
    const first = harness.manager.archiveSession('a1');
    const repeated = await harness.manager.archiveSession('a1');

    expect(repeated).toBe(false);
    expect(harness.confirmations).toHaveLength(1);
    harness.resolveConfirmation(true);
    expect(await first).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
  });

  it('unlinks a Sandbox Attachment on archive without touching later unarchive', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    expect(harness.attachments.attachSandbox('a1', 'demo-aaaaaa')).toBe(true);
    harness.attachments.publishArtifact('a1', {
      kind: 'link',
      title: 'Pull request',
      ref: 'https://example.test/pr/1',
    });

    expect(await harness.manager.archiveSession('a1')).toBe(true);
    expect(harness.attachments.getSandboxName('a1')).toBeNull();
    expect(harness.attachments.getArtifacts('a1')).toHaveLength(1);

    harness.manager.unarchiveSession('a1');
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(harness.attachments.getSandboxName('a1')).toBeNull();
    await harness.attachments.flush();
  });

  it('keeps a Project visible and selected when its last active Session is archived', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    expect(harness.manager.moveSession('a1', project.id)).toBe(true);
    harness.manager.focusSession('a1');

    await harness.manager.archiveSession('a1');
    const snapshot = harness.manager.snapshot();
    const projection = projectSidebar(snapshot.projects, snapshot.sessions, {
      selectedProjectId: snapshot.selectedProjectId,
      archivedExpanded: true,
    });

    expect(projection.projects.map((item) => item.name)).toEqual(['Acme', 'Ungrouped']);
    expect(projection.projects[0]).toMatchObject({
      id: project.id,
      selected: true,
      sessionCount: 0,
      archivedCount: 1,
    });
    expect(projection.sessionList.project.id).toBe(project.id);
    expect(projection.sessionList.rows).toEqual([]);
    expect(projection.sessionList.archived.rows.map((row) => row.id)).toEqual(['a1']);
    expect(snapshot.selectedProjectId).toBe(project.id);

    harness.manager.unarchiveSession('a1');
    const restored = harness.manager.snapshot();
    const restoredProjection = projectSidebar(restored.projects, restored.sessions, {
      selectedProjectId: restored.selectedProjectId,
      archivedExpanded: true,
    });
    expect(restoredProjection.projects[0]).toMatchObject({
      id: project.id,
      sessionCount: 1,
      archivedCount: 0,
    });
    expect(restoredProjection.sessionList.archived.count).toBe(0);
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(sessionOf(harness, 'a1')?.projectId).toBe(project.id);
  });

  it('routes Artifacts from a resumed worker after an archived Session is unarchived', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const first = harness.workers.spawned[0]?.worker;
    const artifact = {
      kind: 'file' as const,
      title: 'Reconciliation report',
      ref: '/work/alpha/reports/reconciliation-2026-12.csv',
    };
    first?.emit({ type: 'artifact', artifact });
    expect(harness.artifacts).toEqual([{ sessionId: 'a1', artifact }]);

    await harness.manager.archiveSession('a1');
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(harness.workers.spawned).toHaveLength(1);

    harness.manager.unarchiveSession('a1');
    expect(harness.manager.focusSession('a1')).toBe(true);
    expect(harness.workers.spawned).toHaveLength(2);
    expect(harness.workers.spawned[1]?.start).toEqual({
      sessionId: 'a1',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    const resumed = harness.workers.spawned[1]?.worker;
    const nextArtifact = {
      kind: 'image' as const,
      title: 'Hero screenshot',
      ref: '/work/alpha/shots/hero.png',
    };
    resumed?.emit({ type: 'artifact', artifact: nextArtifact });
    expect(harness.artifacts).toEqual([
      { sessionId: 'a1', artifact },
      { sessionId: 'a1', artifact: nextArtifact },
    ]);
  });

  it('stops all archiving behaviour for an unknown Session', async () => {
    const harness = createHarness();
    await refreshHarness(harness);

    expect(await harness.manager.archiveSession('missing')).toBe(false);
    expect(harness.confirmations).toEqual([]);
  });
});

describe('Session Manager isolation', () => {
  it('isolates a worker crash to its Session while others keep Running', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;

    alpha?.emitExit(1);

    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.error).toContain('exited unexpectedly');
    expect(sessionOf(harness, 'b1')?.running).toBe(true);
    expect(sessionOf(harness, 'b1')?.error).toBeUndefined();
    expect(beta?.killed).toBe(false);

    beta?.emit({ type: 'output', data: 'still-alive' });
    expect(harness.outputs.at(-1)).toEqual({ sessionId: 'b1', data: 'still-alive' });
  });

  it('reports a worker error message on that Session only', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    alpha?.emit({ type: 'error', message: 'missing session transcript' });

    expect(sessionOf(harness, 'a1')?.error).toBe('missing session transcript');
  });

  it('reports a missing Working Directory and recovers when it returns', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.delete('/work/alpha');

    expect(harness.manager.focusSession('a1')).toBe(false);
    expect(harness.workers.spawned).toHaveLength(0);
    expect(sessionOf(harness, 'a1')?.error).toContain('/work/alpha');
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();

    harness.manager.focusSession('b1');
    expect(sessionOf(harness, 'b1')?.running).toBe(true);

    harness.directories.add('/work/alpha');
    expect(harness.manager.focusSession('a1')).toBe(true);
    expect(sessionOf(harness, 'a1')?.error).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.running).toBe(true);
    expect(harness.workers.spawned).toHaveLength(2);
  });

  it('routes Artifact publications to the owning Session including background Running Sessions', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    const alphaArtifact = {
      kind: 'image' as const,
      title: 'Alpha hero',
      ref: '/work/alpha/hero.png',
    };
    const betaArtifact = {
      kind: 'file' as const,
      title: 'Beta report',
      ref: '/work/beta/report.csv',
    };

    alpha?.emit({ type: 'artifact', artifact: alphaArtifact });
    beta?.emit({ type: 'artifact', artifact: betaArtifact });

    expect(harness.artifacts).toEqual([
      { sessionId: 'a1', artifact: alphaArtifact },
      { sessionId: 'b1', artifact: betaArtifact },
    ]);
  });

  it('persists published Artifacts and exposes them for non-event-loaded Sessions', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const artifact = {
      kind: 'file' as const,
      title: 'Alpha report',
      ref: '/work/alpha/report.csv',
    };

    alpha?.emit({ type: 'artifact', artifact });
    await harness.attachments.flush();
    await harness.manager.archiveSession('a1');

    expect(harness.workers.spawned).toHaveLength(1);
    expect(harness.manager.getArtifactSnapshot()).toEqual({
      sessions: { a1: [artifact] },
    });

    const restartedState = createStateStore(harness.statePath, () => undefined);
    const restarted = createAttachmentStore({
      appState: restartedState,
      logError: () => undefined,
    });
    expect(restarted.getArtifactSnapshot()).toEqual({ sessions: { a1: [artifact] } });
    expect(restartedState.getCatalog()?.sessions.map((session) => session.id)).toEqual([
      'a1',
      'b1',
    ]);
  });

  it('does not duplicate Artifacts when a Session is published twice with the same ref', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const older = { kind: 'link' as const, title: 'Prototype', ref: 'http://localhost:5173' };
    const newer = { kind: 'link' as const, title: 'Prototype v2', ref: 'http://localhost:5173' };

    alpha?.emit({ type: 'artifact', artifact: older });
    alpha?.emit({ type: 'artifact', artifact: newer });
    await harness.attachments.flush();

    expect(harness.manager.getArtifactSnapshot()).toEqual({ sessions: { a1: [newer] } });
  });

  it('projects pi queue state onto the Session catalog', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: ['now'], followUp: ['first', 'second'] },
    });

    expect(sessionOf(harness, 'a1')?.queue).toEqual({
      steering: ['now'],
      followUp: ['first', 'second'],
    });
    expect(sessionOf(harness, 'b1')?.queue).toBeUndefined();
  });

  it('forwards terminal input verbatim so the worker translates against its live generating state', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const inputs = (): string[] =>
      alpha?.sent.flatMap((message) => (message.type === 'input' ? [message.data] : [])) ?? [];

    harness.manager.handleTerminalInput('a1', '\r');
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    harness.manager.handleTerminalInput('a1', '\r');
    harness.manager.handleTerminalInput('a1', '\x1b\r');
    harness.manager.handleTerminalInput('a1', '\x1b[27;2;13~');

    expect(inputs()).toEqual(['\r', '\r', '\x1b\r', '\x1b[27;2;13~']);
  });

  it('keeps a stopping worker counted as generating until its child exits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.workers.autoExitOnStop = false;
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });

    await harness.manager.archiveSession('a1');

    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.manager.hasGeneratingSessions()).toBe(true);

    alpha?.emitExit(0);
    expect(harness.manager.hasGeneratingSessions()).toBe(false);
  });

  it('keeps queued messages attached to their Session across focus switches', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'second'] },
    });

    harness.manager.focusSession('b1');
    expect(sessionOf(harness, 'a1')?.queue).toEqual({
      steering: [],
      followUp: ['first', 'second'],
    });
    expect(sessionOf(harness, 'b1')?.queue).toEqual({ steering: [], followUp: [] });

    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(2);
    expect(sessionOf(harness, 'a1')?.queue).toEqual({
      steering: [],
      followUp: ['first', 'second'],
    });
  });

  it('removes only the targeted queued message and rejects invalid removals', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'middle', 'last'] },
    });
    const removeMessages = (): unknown[] =>
      alpha?.sent.filter((message) => message.type === 'remove-queued') ?? [];

    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'followUp',
        index: 1,
        text: 'wrong',
      }),
    ).toBe(false);
    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'followUp',
        index: 3,
        text: 'missing',
      }),
    ).toBe(false);
    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'steering',
        index: 0,
        text: 'first',
      }),
    ).toBe(false);
    expect(
      harness.manager.removeQueuedMessage('unknown', {
        kind: 'followUp',
        index: 0,
        text: 'first',
      }),
    ).toBe(false);
    expect(removeMessages()).toEqual([]);

    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'followUp',
        index: 1,
        text: 'middle',
      }),
    ).toBe(true);
    expect(removeMessages()).toEqual([
      { type: 'remove-queued', kind: 'followUp', index: 1, text: 'middle' },
    ]);

    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'last'] },
    });
    expect(sessionOf(harness, 'a1')?.queue).toEqual({ steering: [], followUp: ['first', 'last'] });
  });

  it('does not remove an already-sent message when the queue has advanced', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['first', 'middle'] },
    });
    alpha?.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: ['middle'] },
    });

    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'followUp',
        index: 0,
        text: 'first',
      }),
    ).toBe(false);
    expect(
      harness.manager.removeQueuedMessage('a1', {
        kind: 'followUp',
        index: 1,
        text: 'middle',
      }),
    ).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'remove-queued')).toBe(false);
  });

  it('stops a worker and hides the Session when archived, without starting on unarchive', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    await harness.manager.archiveSession('a1');
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(harness.manager.snapshot().focusedSessionId).toBeNull();

    harness.manager.unarchiveSession('a1');
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(harness.workers.spawned).toHaveLength(1);
  });

  it('stops all workers on shutdown and reports when any Session is generating', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    expect(harness.manager.hasGeneratingSessions()).toBe(false);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    expect(harness.manager.hasGeneratingSessions()).toBe(true);

    await harness.manager.shutdown();

    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(beta?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.manager.snapshot().sessions.every((session) => session.running !== true)).toBe(
      true,
    );
    expect(harness.manager.hasGeneratingSessions()).toBe(false);
  });

  it('kills a worker that does not exit after stop', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.workers.autoExitOnStop = false;
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    await harness.manager.shutdown();

    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(alpha?.killed).toBe(true);
  });
});

describe('Session Manager Questionnaires', () => {
  it('overlays a worker questionnaire-pending onto the Session and records it in the store', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const pending = pendingQuestionnaire({ id: 'q-1', context: 'Choose the stack' });
    const notifications = harness.notifyCount();

    alpha?.emit({ type: 'questionnaire-pending', pending });

    const record = pendingRecordOf({ id: 'q-1', context: 'Choose the stack' });
    expect(harness.questionnaires.snapshot('a1').records).toEqual([record]);
    expect(harness.questionnaires.snapshot('a1')).toEqual({ sessionId: 'a1', records: [record] });
    expect(harness.manager.getQuestionnaireSnapshot('a1')).toEqual({
      sessionId: 'a1',
      records: [record],
    });
    expect(harness.manager.getQuestionnaireSnapshot('b1')).toEqual({
      sessionId: 'b1',
      records: [],
    });
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toEqual(pending);
    expect(sessionOf(harness, 'b1')?.pendingQuestionnaire).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
    const persisted = JSON.parse(readFileSync(harness.statePath, 'utf8')) as {
      readonly questionnaires?: unknown;
    };
    expect(persisted.questionnaires).toEqual({
      version: QUESTIONNAIRES_STATE_VERSION,
      sessions: { a1: [record] },
    });
  });

  it('ignores questionnaire-pending from a Draft worker and rejects Draft submissions', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/draft');
    const prepared = harness.manager.prepareDraft('/work/draft');
    const draftWorker = harness.workers.spawned.at(-1)?.worker;
    draftWorker?.emit({ type: 'ready', sessionId: 'new-1', sessionFile: '/pi/new-1.jsonl' });
    draftWorker?.emit({ type: 'commands', commands: [] });
    await expect(prepared).resolves.toEqual([]);

    draftWorker?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire() });

    expect(harness.questionnaires.snapshot('new-1').records).toEqual([]);
    expect(harness.manager.getQuestionnaireSnapshot('new-1').records).toEqual([]);
    expect(harness.manager.submitQuestionnaire('new-1', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('new-1', 'q-1')).toBe(false);
    expect(draftWorker?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(
      false,
    );
  });

  it('submits a pending Questionnaire and keeps history out of the Session summary', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'questionnaire-pending',
      pending: pendingQuestionnaire({ id: 'q-1', context: 'Please answer' }),
    });
    harness.setNow('2025-02-02T03:04:05.000Z');
    const notifications = harness.notifyCount();

    const submitted = harness.manager.submitQuestionnaire(
      'a1',
      'q-1',
      ['  PostgreSQL  ', '   '],
      '  Ready when you are  ',
    );

    expect(submitted).toBe(true);
    expect(alpha?.sent.filter((message) => message.type === 'questionnaire-resolve')).toEqual([
      {
        type: 'questionnaire-resolve',
        id: 'q-1',
        outcome: 'Answered',
        answers: ['  PostgreSQL  ', '   '],
        remarks: '  Ready when you are  ',
      },
    ]);
    const records = harness.questionnaires.snapshot('a1').records;
    expect(records).toEqual([
      {
        id: 'q-1',
        status: 'Answered',
        context: 'Please answer',
        questions: [
          {
            prompt: 'Which database should we use?',
            recommendation: 'PostgreSQL',
            answer: 'PostgreSQL',
          },
          { prompt: 'Which deployment target?', answer: '' },
        ],
        remarks: 'Ready when you are',
        createdAt: QUESTIONNAIRE_CREATED_AT,
        resolvedAt: '2025-02-02T03:04:05.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect('pendingQuestionnaire' in (sessionOf(harness, 'a1') ?? {})).toBe(false);
    expect(JSON.stringify(harness.manager.snapshot())).not.toContain('Answered');
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(
      readAppState(harness.statePath, () => undefined)?.questionnaires?.sessions['a1'],
    ).toEqual(records);
  });

  it('stores blank answers and omits blank remarks when submitting', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-2' }) });

    expect(harness.manager.submitQuestionnaire('a1', 'q-2', ['   ', '   '], '   ')).toBe(true);

    const record = harness.questionnaires.snapshot('a1').records[0];
    expect(record).toEqual({
      id: 'q-2',
      status: 'Answered',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: '',
        },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      createdAt: QUESTIONNAIRE_CREATED_AT,
      resolvedAt: '2025-02-01T00:00:00.000Z',
    });
    expect(record !== undefined && 'remarks' in record).toBe(false);
  });

  it('rejects submit when answers do not match the pending Question count', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    const notifications = harness.notifyCount();
    const events: unknown[] = [];
    const unsubscribe = harness.manager.onQuestionnaireChanged((snapshot) => {
      events.push(snapshot);
    });

    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['   '], '')).toBe(false);
    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', '', 'extra'], '')).toBe(false);

    expect(alpha?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(false);
    expect(harness.questionnaires.snapshot('a1').records).toEqual([pendingRecordOf({ id: 'q-1' })]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toEqual(
      pendingQuestionnaire({ id: 'q-1' }),
    );
    expect(harness.notifyCount()).toBe(notifications);
    expect(events).toEqual([]);
    unsubscribe();
  });

  it('dismisses a pending Questionnaire without answers', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({
      type: 'questionnaire-pending',
      pending: pendingQuestionnaire({ id: 'q-1', context: 'Context' }),
    });
    harness.setNow('2025-02-02T03:04:05.000Z');
    const notifications = harness.notifyCount();

    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(true);

    expect(alpha?.sent.filter((message) => message.type === 'questionnaire-resolve')).toEqual([
      { type: 'questionnaire-resolve', id: 'q-1', outcome: 'Dismissed' },
    ]);
    expect(harness.questionnaires.snapshot('a1').records).toEqual([
      {
        id: 'q-1',
        status: 'Dismissed',
        context: 'Context',
        questions: [
          { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
          { prompt: 'Which deployment target?' },
        ],
        createdAt: QUESTIONNAIRE_CREATED_AT,
        resolvedAt: '2025-02-02T03:04:05.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
  });

  it('rejects submit and dismiss without a matching active Pending Questionnaire', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(false);
    expect(harness.manager.submitQuestionnaire('missing', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('missing', 'q-1')).toBe(false);

    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    const record = pendingRecordOf({ id: 'q-1' });

    expect(harness.manager.submitQuestionnaire('a1', 'q-wrong', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('a1', 'q-wrong')).toBe(false);
    expect(harness.manager.submitQuestionnaire('b1', 'q-1', ['A', ''], '')).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(false);
    expect(harness.questionnaires.snapshot('a1').records).toEqual([record]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toEqual(
      pendingQuestionnaire({ id: 'q-1' }),
    );
  });

  it('rejects submit and dismiss after the runtime stops or exits', async () => {
    const harness = createHarness();
    harness.workers.autoExitOnStop = false;
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });

    await harness.manager.archiveSession('a1');

    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(false);
  });

  it('returns false and leaves the Pending record when the resolve post fails', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    if (alpha !== undefined) {
      alpha.failQuestionnairePost = true;
    }

    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(false);

    expect(harness.questionnaires.snapshot('a1').records).toEqual([pendingRecordOf({ id: 'q-1' })]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toEqual(
      pendingQuestionnaire({ id: 'q-1' }),
    );
    if (alpha !== undefined) {
      alpha.failQuestionnairePost = false;
    }
    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(true);
  });

  it('marks a Pending Questionnaire Stale on worker exit and keeps the history', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    harness.setNow('2025-02-02T04:00:00.000Z');
    const notifications = harness.notifyCount();

    alpha?.emitExit(1);

    expect(harness.questionnaires.snapshot('a1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-1' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T04:00:00.000Z',
      },
    ]);
    expect(harness.questionnaires.pendingRecord('a1')).toBeNull();
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.error).toContain('exited unexpectedly');
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(harness.manager.getQuestionnaireSnapshot('a1').records.map((r) => r.status)).toEqual([
      'Stale',
    ]);
    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);
    expect(harness.manager.dismissQuestionnaire('a1', 'q-1')).toBe(false);
    expect(alpha?.sent.some((message) => message.type === 'questionnaire-resolve')).toBe(false);
  });

  it('marks a Pending Questionnaire Stale on a worker error', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    harness.setNow('2025-02-02T04:30:00.000Z');
    const notifications = harness.notifyCount();

    alpha?.emit({ type: 'error', message: 'pi failed' });

    expect(harness.questionnaires.snapshot('a1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-1' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T04:30:00.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.error).toBe('pi failed');
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);
  });

  it('marks the matching Pending record Stale when the worker supersedes it', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    harness.setNow('2025-02-02T05:00:00.000Z');
    const notifications = harness.notifyCount();

    alpha?.emit({ type: 'questionnaire-stale', id: 'q-1' });

    expect(harness.questionnaires.snapshot('a1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-1' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T05:00:00.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(false);

    const after = harness.notifyCount();
    alpha?.emit({ type: 'questionnaire-stale', id: 'q-missing' });
    expect(harness.notifyCount()).toBe(after);
    expect(harness.questionnaires.snapshot('a1').records.map((record) => record.status)).toEqual([
      'Stale',
    ]);
  });

  it('marks Pending Questionnaires Stale immediately on stop and retains history on archive', async () => {
    const harness = createHarness();
    harness.workers.autoExitOnStop = false;
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    harness.setNow('2025-02-02T06:00:00.000Z');
    const notifications = harness.notifyCount();

    expect(await harness.manager.archiveSession('a1')).toBe(true);

    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.questionnaires.snapshot('a1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-1' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T06:00:00.000Z',
      },
    ]);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();
    expect(harness.notifyCount()).toBeGreaterThan(notifications);
  });

  it('marks a Pending record Stale when archiving a Session with no runtime', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.setNow('2025-02-02T06:30:00.000Z');
    harness.questionnaires.recordPending('b1', pendingQuestionnaire({ id: 'q-b' }));

    expect(await harness.manager.archiveSession('b1')).toBe(true);

    expect(harness.questionnaires.snapshot('b1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-b' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T06:30:00.000Z',
      },
    ]);
    expect(sessionOf(harness, 'b1')?.archived).toBe(true);
    expect(sessionOf(harness, 'b1')?.pendingQuestionnaire).toBeUndefined();
  });

  it('marks all Pending Questionnaires Stale on shutdown and persists the history', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-a' }) });
    beta?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-b' }) });
    harness.setNow('2025-02-02T07:00:00.000Z');
    const notifications = harness.notifyCount();

    await harness.manager.shutdown();

    for (const sessionId of ['a1', 'b1']) {
      const records = harness.questionnaires.snapshot(sessionId).records;
      expect(records).toHaveLength(1);
      expect(records[0]?.status).toBe('Stale');
      expect(records[0]?.resolvedAt).toBe('2025-02-02T07:00:00.000Z');
      expect(sessionOf(harness, sessionId)?.pendingQuestionnaire).toBeUndefined();
    }
    expect(harness.notifyCount()).toBeGreaterThan(notifications);
    const persisted = readAppState(harness.statePath, () => undefined)?.questionnaires;
    expect(persisted?.sessions['a1']?.[0]?.status).toBe('Stale');
    expect(persisted?.sessions['b1']?.[0]?.status).toBe('Stale');
  });

  it('drops terminal input while a Questionnaire is pending without blocking theme replies', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    const inputs = (worker: FakeWorker | undefined): string[] =>
      worker?.sent.flatMap((message) => (message.type === 'input' ? [message.data] : [])) ?? [];

    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    harness.manager.handleTerminalInput('a1', 'blocked');
    harness.manager.notifyThemeChanged('dark');
    harness.manager.handleTerminalInput('b1', 'beta-ok');

    expect(inputs(alpha)).not.toContain('blocked');
    expect(inputs(alpha)).toContain('\x1b[?997;1n');
    expect(inputs(beta)).not.toContain('blocked');
    expect(inputs(beta)).toContain('beta-ok');

    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(true);
    harness.manager.handleTerminalInput('a1', 'after-submit');
    expect(inputs(alpha)).toContain('after-submit');

    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-2' }) });
    harness.manager.handleTerminalInput('a1', 'blocked-again');
    expect(inputs(alpha)).not.toContain('blocked-again');
    expect(harness.manager.dismissQuestionnaire('a1', 'q-2')).toBe(true);
    harness.manager.handleTerminalInput('a1', 'after-dismiss');
    expect(inputs(alpha)).toContain('after-dismiss');
  });

  it('emits Questionnaire snapshots on pending, resolve and stale changes', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const events: {
      readonly sessionId: string;
      readonly records: readonly QuestionnaireRecord[];
    }[] = [];
    const unsubscribe = harness.manager.onQuestionnaireChanged((snapshot) => {
      events.push(snapshot);
    });

    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-1' }) });
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ sessionId: 'a1', records: [pendingRecordOf({ id: 'q-1' })] });

    harness.setNow('2025-02-02T08:00:00.000Z');
    expect(harness.manager.submitQuestionnaire('a1', 'q-1', ['A', ''], '')).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[1]?.records.map((record) => record.status)).toEqual(['Answered']);

    alpha?.emit({ type: 'questionnaire-pending', pending: pendingQuestionnaire({ id: 'q-2' }) });
    expect(events).toHaveLength(3);
    expect(events[2]?.records.map((record) => record.status)).toEqual(['Pending', 'Answered']);

    harness.setNow('2025-02-02T08:30:00.000Z');
    alpha?.emitExit(0);
    expect(events).toHaveLength(4);
    expect(events[3]?.records.map((record) => record.status)).toEqual(['Stale', 'Answered']);

    unsubscribe();
    expect(harness.manager.submitQuestionnaire('a1', 'q-2', ['A', ''], '')).toBe(false);
    expect(events).toHaveLength(4);
  });

  it('restores persisted Questionnaire history, normalizes Pending to Stale and retains it on archive', async () => {
    const pending: QuestionnaireRecord = {
      id: 'q-pending',
      status: 'Pending',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: '2025-01-10T08:00:00.000Z',
    };
    const answered: QuestionnaireRecord = {
      id: 'q-answered',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: 'A' },
        { prompt: 'Second?', answer: '' },
      ],
      createdAt: '2025-01-10T09:00:00.000Z',
      resolvedAt: '2025-01-10T09:05:00.000Z',
    };
    const stale: QuestionnaireRecord = {
      id: 'q-stale',
      status: 'Stale',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: '2025-01-10T07:00:00.000Z',
      resolvedAt: '2025-01-10T10:00:00.000Z',
    };
    const dismissed: QuestionnaireRecord = {
      id: 'q-dismissed',
      status: 'Dismissed',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: '2025-01-10T08:30:00.000Z',
      resolvedAt: '2025-01-10T08:35:00.000Z',
    };
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            questionnaires: {
              version: QUESTIONNAIRES_STATE_VERSION,
              sessions: { a1: [pending, answered, stale, dismissed] },
            },
          }),
        );
      },
    });
    await refreshHarness(harness);

    const normalizedPending = {
      ...pending,
      status: 'Stale' as const,
      resolvedAt: pending.createdAt,
    };
    const snapshot = harness.manager.getQuestionnaireSnapshot('a1');
    expect(snapshot.records.map((record) => record.id)).toEqual([
      'q-stale',
      'q-answered',
      'q-dismissed',
      'q-pending',
    ]);
    expect(snapshot.records.map((record) => record.status)).toEqual([
      'Stale',
      'Answered',
      'Dismissed',
      'Stale',
    ]);
    expect(snapshot.records.find((record) => record.id === 'q-pending')).toEqual(normalizedPending);
    expect(sessionOf(harness, 'a1')?.pendingQuestionnaire).toBeUndefined();

    expect(await harness.manager.archiveSession('a1')).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(
      harness.manager.getQuestionnaireSnapshot('a1').records.map((record) => record.id),
    ).toEqual(['q-stale', 'q-answered', 'q-dismissed', 'q-pending']);
    harness.manager.unarchiveSession('a1');
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(
      harness.manager.getQuestionnaireSnapshot('a1').records.map((record) => record.id),
    ).toEqual(['q-stale', 'q-answered', 'q-dismissed', 'q-pending']);
  });
});

describe('Session Manager Draft sends', () => {
  it('rejects a Draft with a missing Working Directory or whitespace-only prompt without spawning', async () => {
    const harness = createHarness();
    await refreshHarness(harness);

    const blankPrompt = await harness.manager.sendDraft({
      workingDirectory: '/work/alpha',
      prompt: '   \n\t ',
    });
    expect(blankPrompt.ok).toBe(false);
    expect(blankPrompt.ok ? '' : blankPrompt.error).toContain('prompt');

    const missing = await harness.manager.sendDraft({
      workingDirectory: '/work/nowhere',
      prompt: 'Fix it',
    });
    expect(missing.ok).toBe(false);
    expect(missing.ok ? '' : missing.error).toContain('/work/nowhere');

    expect(harness.workers.spawned).toHaveLength(0);
    expect(harness.manager.snapshot().sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
  });

  it('creates an Ungrouped Session and last Working Directory only when the Draft worker reports ready', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');
    const before = readAppState(harness.statePath, () => undefined);

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: '  Fix the brand new project  ',
    });

    const spawned = harness.workers.spawned.at(-1);
    expect(spawned?.start).toEqual({
      sessionId: 'new-1',
      cwd: '/work/brand-new',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(spawned?.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/brand-new',
      sessionId: 'new-1',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(harness.manager.snapshot().sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    expect(readAppState(harness.statePath, () => undefined)).toEqual(before);

    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(spawned?.worker.sent.at(-1)).toEqual({
      type: 'submit',
      text: 'Fix the brand new project',
    });

    const snapshot = harness.manager.snapshot();
    expect(snapshot.sessions.at(-1)).toEqual({
      id: 'new-1',
      path: '/pi/sessions/new-1.jsonl',
      workingDirectory: '/work/brand-new',
      projectId: null,
      title: 'Fix the brand new project',
      modifiedAt: '2025-02-01T00:00:00.000Z',
      archived: false,
      running: true,
      generating: false,
      queue: { steering: [], followUp: [] },
    });
    expect(snapshot.focusedSessionId).toBe('new-1');
    expect(snapshot.selectedProjectId).toBeNull();
    expect(snapshot.lastWorkingDirectory).toBe('/work/brand-new');
    const persisted = readAppState(harness.statePath, () => undefined)?.catalog;
    expect(persisted?.sessions).toContainEqual({
      id: 'new-1',
      path: '/pi/sessions/new-1.jsonl',
      archived: false,
    });
    expect(persisted).toMatchObject({
      selectedProjectId: null,
      focusedSessionId: 'new-1',
      lastWorkingDirectory: '/work/brand-new',
    });

    spawned?.worker.emit({
      type: 'state',
      generating: true,
      queue: { steering: [], followUp: [] },
    });
    spawned?.worker.emit({ type: 'output', data: 'first reply' });
    expect(harness.outputs).toEqual([{ sessionId: 'new-1', data: 'first reply' }]);
    expect(sessionOf(harness, 'new-1')?.generating).toBe(true);
  });

  it('promotes a pending Draft Sandbox Attachment to the resulting Session before the first turn', async () => {
    const promotes: string[] = [];
    let submittedBeforePromote = true;
    const harness = createHarness({
      promoteDraftSandbox: (draftId, sessionId) => {
        const latest = harness.workers.spawned.at(-1)?.worker;
        submittedBeforePromote = latest?.sent.some((message) => message.type === 'submit') === true;
        promotes.push(`${draftId}->${sessionId}`);
        return true;
      },
    });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
      draftId: 'draft-1',
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    expect(promotes).toEqual(['draft-1->new-1']);
    expect(submittedBeforePromote).toBe(false);
    expect(spawned?.worker.sent.at(-1)).toEqual({ type: 'submit', text: 'Fix it' });
  });

  it('does not promote a Draft Sandbox when the send has no Draft identity', async () => {
    const promotes: string[] = [];
    const harness = createHarness({
      promoteDraftSandbox: (draftId, sessionId) => {
        promotes.push(`${draftId}->${sessionId}`);
        return true;
      },
    });
    await refreshHarness(harness);
    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/alpha',
      prompt: 'Fix it',
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(promotes).toEqual([]);
  });

  it('normalizes the Draft Working Directory before spawning and storing the Session', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: ' /work/brand-new// ',
      prompt: 'Fix it',
    });
    const spawned = harness.workers.spawned.at(-1);
    expect(spawned?.start).toEqual({
      sessionId: 'new-1',
      cwd: '/work/brand-new',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(spawned?.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/brand-new',
      sessionId: 'new-1',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(sessionOf(harness, 'new-1')?.workingDirectory).toBe('/work/brand-new');
    expect(sessionOf(harness, 'new-1')?.projectId).toBeNull();
    expect(spawned?.worker.sent.at(-1)).toEqual({ type: 'submit', text: 'Fix it' });
  });

  it('returns the worker failure and adds no Session when a Draft worker errors', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({ type: 'error', message: 'pi failed to start' });

    await expect(pending).resolves.toEqual({ ok: false, error: 'pi failed to start' });
    expect(harness.manager.snapshot().sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    expect(sessionOf(harness, 'new-1')).toBeUndefined();
  });
});

describe('Session Manager Projects and Session moves', () => {
  it('creates, renames and deletes Projects through the manager and broadcasts changes', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const notifications = harness.notifyCount();

    const result = await harness.manager.createProjectWithDetails({
      name: '  Acme   Labs ',
      directory: '/work/alpha',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    const created = result.project;
    expect(created.name).toBe('Acme Labs');
    expect(created.id.startsWith('p_')).toBe(true);
    expect(harness.manager.snapshot().projects).toEqual([created]);
    expect(harness.manager.snapshot().selectedProjectId).toBe(created.id);
    expect(harness.notifyCount()).toBe(notifications + 1);

    expect(
      await harness.manager.createProjectWithDetails({
        name: '   ',
        directory: '/work/alpha',
        branch: 'feat/amber-lisbon-otter',
        note: '',
      }),
    ).toEqual({ ok: false, reason: 'invalid-name', error: 'Enter a Project name.' });
    expect(harness.notifyCount()).toBe(notifications + 1);

    expect(harness.manager.renameProject(created.id, '  Renamed  ')).toBe(true);
    expect(harness.manager.snapshot().projects).toEqual([
      {
        id: created.id,
        name: 'Renamed',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
      },
    ]);
    expect(harness.notifyCount()).toBe(notifications + 2);
    expect(harness.manager.renameProject('p_missing', 'Nope')).toBe(false);
    expect(harness.manager.renameProject(created.id, '   ')).toBe(false);
    expect(harness.notifyCount()).toBe(notifications + 2);

    expect(harness.manager.deleteProject(created.id)).toBe(true);
    expect(harness.manager.snapshot().projects).toEqual([]);
    expect(harness.manager.snapshot().selectedProjectId).toBeNull();
    expect(harness.manager.deleteProject('p_missing')).toBe(false);
    expect(harness.notifyCount()).toBe(notifications + 3);
  });

  it('carries stored Project TLDRs in snapshots and broadcasts', async () => {
    const paragraph =
      'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            catalog: {
              version: 4,
              projects: [
                {
                  id: 'p_tldr',
                  name: 'Payout',
                  notes: '',
                  archived: false,
                  directory: '/work/alpha',
                  branch: 'feat/teal-kyoto-otter',
                  initialRepoPaths: [],
                  tldr: { paragraph },
                },
                {
                  id: 'p_plain',
                  name: 'Plain',
                  notes: '',
                  archived: false,
                  directory: '/work/beta',
                  branch: 'feat/amber-lisbon-otter',
                  initialRepoPaths: [],
                },
              ],
              sessions: [],
            },
          }),
        );
      },
    });
    await refreshHarness(harness);

    const snapshot = harness.manager.snapshot();
    expect(snapshot.projects).toEqual([
      {
        id: 'p_tldr',
        name: 'Payout',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
        tldr: { paragraph },
      },
      {
        id: 'p_plain',
        name: 'Plain',
        notes: '',
        archived: false,
        directory: '/work/beta',
        branch: 'feat/amber-lisbon-otter',
        initialRepoPaths: [],
      },
    ]);

    const broadcasts: ReturnType<SessionManager['snapshot']>[] = [];
    harness.manager.onCatalogChanged((catalog) => {
      broadcasts.push(catalog);
    });
    harness.manager.selectProject('p_tldr');
    expect(broadcasts.at(-1)?.projects).toEqual(snapshot.projects);

    harness.manager.renameProject('p_plain', 'Plain renamed');
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      {
        id: 'p_tldr',
        name: 'Payout',
        notes: '',
        archived: false,
        directory: '/work/alpha',
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: [],
        tldr: { paragraph },
      },
      {
        id: 'p_plain',
        name: 'Plain renamed',
        notes: '',
        archived: false,
        directory: '/work/beta',
        branch: 'feat/amber-lisbon-otter',
        initialRepoPaths: [],
      },
    ]);
  });

  it('returns the exact created Project even when the store does not append it last', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const base = harness.store;
    const existing = base.createProjectWithDetails({
      name: 'Existing',
      directory: '/work/alpha',
      branch: 'feat/amber-lisbon-otter',
      note: '',
      initialRepoPaths: [],
    });
    const reorderedStore: SessionStore = {
      ...base,
      createProjectWithDetails(details) {
        const before = base.snapshot();
        const next = base.createProjectWithDetails(details);
        const beforeIds = new Set(before.projects.map((project) => project.id));
        const created = next.projects.find((project) => !beforeIds.has(project.id));
        if (next === before || created === undefined) {
          return next;
        }
        return {
          ...next,
          projects: [created, ...next.projects.filter((project) => project.id !== created.id)],
        };
      },
    };
    const manager = createSessionManager({
      store: reorderedStore,
      attachments: harness.attachments,
      spawnWorker: harness.workers.factory,
      directoryExists: () => true,
    });

    const result = await manager.createProjectWithDetails({
      name: '  Acme  ',
      directory: '/work/alpha',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.project.name).toBe('Acme');
    expect(result.project.id).toMatch(/^p_/u);
    expect(result.project.id).not.toBe(existing.projects[0]?.id);
    expect(manager.snapshot().projects.map((project) => project.id)).toContain(result.project.id);
  });

  it('moves active and archived Sessions without touching focus, selection, runtime or archive state', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    await harness.manager.archiveSession('a1');
    harness.manager.focusSession('b1');
    harness.manager.selectProject(null);
    const before = harness.manager.snapshot();

    expect(harness.manager.moveSession('a1', project.id)).toBe(true);
    const after = harness.manager.snapshot();
    expect(after.sessions.find((session) => session.id === 'a1')).toMatchObject({
      projectId: project.id,
      archived: true,
      workingDirectory: '/work/alpha',
    });
    expect(after.focusedSessionId).toBe(before.focusedSessionId);
    expect(after.selectedProjectId).toBe(before.selectedProjectId);
    expect(harness.workers.spawned).toHaveLength(1);
    expect(harness.manager.moveSession('missing', project.id)).toBe(false);
    expect(harness.manager.moveSession('b1', 'p_missing')).toBe(false);
  });

  it('starts a Draft in the requested target Project and falls back to Ungrouped if it was deleted', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');
    const project = await createProjectFixture(harness, 'Acme', '/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
      targetProjectId: project.id,
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(sessionOf(harness, 'new-1')).toMatchObject({
      workingDirectory: '/work/brand-new',
      projectId: project.id,
    });
    expect(harness.manager.snapshot().selectedProjectId).toBe(project.id);
    expect(harness.manager.snapshot().lastWorkingDirectory).toBe('/work/brand-new');

    harness.manager.deleteProject(project.id);
    const nextPending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it again',
      targetProjectId: project.id,
    });
    const nextSpawn = harness.workers.spawned.at(-1);
    nextSpawn?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    await expect(nextPending).resolves.toEqual({ ok: true, sessionId: 'new-2' });
    expect(sessionOf(harness, 'new-2')).toMatchObject({
      workingDirectory: '/work/brand-new',
      projectId: null,
    });
    expect(harness.manager.snapshot().selectedProjectId).toBeNull();
  });
});

describe('Session Manager Draft command preparation', () => {
  const draftCommands = [
    { name: 'model', description: 'Select a model', argumentHint: '<model>' },
    { name: 'skill:grill-with-docs', description: '[skill] Grill with docs' },
  ];

  async function prepareDraft(
    harness: Harness,
    directory: string | null,
    options: { readonly sessionId?: string; readonly commands?: readonly DraftCommand[] } = {},
  ) {
    const pending = harness.manager.prepareDraft(directory);
    const spawned = harness.workers.spawned.at(-1);
    if (spawned !== undefined && directory !== null) {
      spawned.worker.emit({
        type: 'ready',
        sessionId: options.sessionId ?? spawned.start.sessionId,
        sessionFile: `/pi/sessions/${spawned.start.sessionId}.jsonl`,
      });
      spawned.worker.emit({
        type: 'commands',
        commands: options.commands ?? draftCommands,
      });
    }
    const commands = await pending;
    return { spawned, commands };
  }

  it('prepares a draft worker without adding a Session and returns pi commands', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const { spawned, commands } = await prepareDraft(harness, '/work/brand-new', {
      sessionId: 'new-1',
    });

    expect(spawned?.start).toEqual({
      sessionId: 'new-1',
      cwd: '/work/brand-new',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(spawned?.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/brand-new',
      sessionId: 'new-1',
      cols: 80,
      rows: 24,
      skillPreferences: defaultSkillPreferences,
    });
    expect(commands).toEqual(draftCommands);
    expect(harness.manager.snapshot().sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    expect(sessionOf(harness, 'new-1')).toBeUndefined();
    expect(spawned?.worker.sent.some((message) => message.type === 'submit')).toBe(false);
  });

  it('reuses the live draft worker for the same directory', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const first = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    const second = await harness.manager.prepareDraft('/work/brand-new');

    expect(harness.workers.spawned).toHaveLength(1);
    expect(second).toEqual(first.commands);
    expect(first.spawned?.worker.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('stops the previous draft worker when the directory changes or is cleared', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const first = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    const secondPending = harness.manager.prepareDraft('/work/beta');
    const secondSpawn = harness.workers.spawned.at(-1);
    expect(first.spawned?.worker.sent).toContainEqual({ type: 'stop' });
    expect(secondSpawn?.start.sessionId).toBe('new-2');
    secondSpawn?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    secondSpawn?.worker.emit({ type: 'commands', commands: draftCommands });
    await expect(secondPending).resolves.toEqual(draftCommands);

    const thirdSpawn = harness.workers.spawned.at(-1);
    await expect(harness.manager.prepareDraft(null)).resolves.toEqual([]);
    expect(thirdSpawn?.worker.sent).toContainEqual({ type: 'stop' });
  });

  it('cancels the draft worker for a missing directory without recording a catalog error', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const { spawned } = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    harness.directories.delete('/work/brand-new');

    await expect(harness.manager.prepareDraft('/work/brand-new')).resolves.toEqual([]);
    expect(spawned?.worker.sent).toContainEqual({ type: 'stop' });
    expect(
      harness.manager.snapshot().sessions.every((session) => session.error === undefined),
    ).toBe(true);
  });

  it('returns [] and cleans up when a draft worker errors or crashes without catalog errors', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const errorPending = harness.manager.prepareDraft('/work/brand-new');
    const errorWorker = harness.workers.spawned.at(-1);
    errorWorker?.worker.emit({ type: 'error', message: 'pi init failed' });
    await expect(errorPending).resolves.toEqual([]);
    expect(errorWorker?.worker.sent).toContainEqual({ type: 'stop' });
    expect(
      harness.manager.snapshot().sessions.every((session) => session.error === undefined),
    ).toBe(true);

    const crashPending = harness.manager.prepareDraft('/work/brand-new');
    const crashWorker = harness.workers.spawned.at(-1);
    crashWorker?.worker.emitExit(1);
    await expect(crashPending).resolves.toEqual([]);
    expect(sessionOf(harness, crashWorker?.start.sessionId ?? '')).toBeUndefined();
    expect(
      harness.manager.snapshot().sessions.every((session) => session.error === undefined),
    ).toBe(true);
  });

  it('reuses the prepared draft worker on send and leaves alias normalization to pi runtime', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const { spawned } = await prepareDraft(harness, '/work/brand-new', {
      sessionId: 'new-1',
      commands: [{ name: 'skill:grill-with-docs', description: '[skill] Grill with docs' }],
    });

    const result = await harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: '  /grill-with-docs please review  ',
    });

    expect(result).toEqual({ ok: true, sessionId: 'new-1' });
    expect(harness.workers.spawned).toHaveLength(1);
    expect(spawned?.worker.sent.at(-1)).toEqual({
      type: 'submit',
      text: '/grill-with-docs please review',
    });
    expect(sessionOf(harness, 'new-1')?.title).toBe('/grill-with-docs please review');
    expect(sessionOf(harness, 'new-1')?.running).toBe(true);
    expect(spawned?.worker.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('posts a fresh send prompt as-is for pi runtime alias normalization', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: '/grill-with-docs do it',
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(spawned?.worker.sent.at(-1)).toEqual({
      type: 'submit',
      text: '/grill-with-docs do it',
    });
    expect(sessionOf(harness, 'new-1')?.title).toBe('/grill-with-docs do it');
  });

  it('cancels an unconsumed prepared draft runtime after the idle timeout', async () => {
    const harness = createHarness({ draftIdleTimeoutMs: 10 });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const { spawned } = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    expect(spawned?.worker.sent.some((message) => message.type === 'stop')).toBe(false);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 30);
    });
    expect(spawned?.worker.sent).toContainEqual({ type: 'stop' });
    expect(sessionOf(harness, 'new-1')).toBeUndefined();

    const next = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-2' });
    expect(harness.workers.spawned).toHaveLength(2);
    expect(next.spawned?.start.sessionId).toBe('new-2');
  });

  it('clears the draft idle timer on reuse and on send', async () => {
    const harness = createHarness({ draftIdleTimeoutMs: 15 });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const { spawned } = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
    await harness.manager.prepareDraft('/work/brand-new');
    const result = await harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
    });
    expect(result).toEqual({ ok: true, sessionId: 'new-1' });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 30);
    });
    expect(spawned?.worker.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('supersedes a draft worker prepared for another directory when sending', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const first = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/alpha',
      prompt: 'Fix it',
    });
    const second = harness.workers.spawned.at(-1);
    expect(first.spawned?.worker.sent).toContainEqual({ type: 'stop' });
    expect(second?.start.sessionId).toBe('new-2');
    second?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-2' });
    expect(second?.worker.sent.at(-1)).toEqual({ type: 'submit', text: 'Fix it' });
  });

  it('starts a fresh worker on send when the prepared draft was cancelled', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const first = await prepareDraft(harness, '/work/brand-new', { sessionId: 'new-1' });
    await harness.manager.prepareDraft(null);
    expect(first.spawned?.worker.sent).toContainEqual({ type: 'stop' });

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
    });
    const second = harness.workers.spawned.at(-1);
    expect(second?.start.sessionId).toBe('new-2');
    second?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-2' });
    expect(second?.worker.sent.at(-1)).toEqual({ type: 'submit', text: 'Fix it' });
  });
});

describe('Session Manager renaming', () => {
  it('renames a dormant Session through pi session_info without starting a worker', async () => {
    const transcript = path.join(tempDirectory(), 'a1.jsonl');
    writePiTranscript(transcript, 'a1', '/work/alpha');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
        discoveredBeta,
      ],
    });
    await refreshHarness(harness);
    const beforeState = readAppState(harness.statePath, () => undefined);
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();

    expect(await harness.manager.renameSession('a1', '  Release   notes  ')).toBe(true);

    expect(PiSessionManager.open(transcript).getSessionName()).toBe('Release notes');
    expect(harness.workers.spawned).toHaveLength(0);
    expect(harness.notifyCount()).toBe(notifications + 1);
    const after = harness.manager.snapshot();
    expect(after.sessions.map((session) => session.id)).toEqual(
      before.sessions.map((session) => session.id),
    );
    expect(sessionOf(harness, 'a1')).toEqual({
      ...before.sessions[0],
      title: 'Release notes',
    });
    expect(after.focusedSessionId).toBe(before.focusedSessionId);
    expect(after.selectedProjectId).toBe(before.selectedProjectId);
    expect(readAppState(harness.statePath, () => undefined)).toEqual(beforeState);
  });
});

describe('Session Manager Running Session rename', () => {
  it('sends a worker rename request and updates the catalog only after the matching result', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const notifications = harness.notifyCount();
    const before = harness.manager.snapshot();
    const beforeAlpha = sessionOf(harness, 'a1');

    const pending = harness.manager.renameSession('a1', '  Release   notes  ');
    let settled: boolean | undefined;
    void pending.then((value) => {
      settled = value;
    });
    await Promise.resolve();

    const request = alpha?.sent.find((message) => message.type === 'rename');
    expect(request).toMatchObject({ type: 'rename', name: 'Release notes' });
    if (request?.type !== 'rename') {
      throw new Error('expected a rename request');
    }
    expect(request.requestId).toBeGreaterThan(0);
    expect(settled).toBeUndefined();
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha work');
    expect(harness.notifyCount()).toBe(notifications);

    alpha?.emit({ type: 'rename-result', requestId: request.requestId, ok: true });
    await expect(pending).resolves.toBe(true);
    expect(sessionOf(harness, 'a1')?.title).toBe('Release notes');
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(harness.manager.snapshot()).toEqual({
      ...before,
      sessions: before.sessions.map((session) =>
        session.id === 'a1' ? { ...session, title: 'Release notes' } : session,
      ),
    });
    expect(sessionOf(harness, 'a1')).toEqual({ ...beforeAlpha, title: 'Release notes' });
    expect(harness.workers.spawned).toHaveLength(1);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('leaves the title and catalog untouched when the worker reports a rename failure', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const notifications = harness.notifyCount();
    const before = harness.manager.snapshot();

    const pending = harness.manager.renameSession('a1', 'Release notes');
    await Promise.resolve();
    const request = alpha?.sent.find((message) => message.type === 'rename');
    if (request?.type !== 'rename') {
      throw new Error('expected a rename request');
    }
    alpha?.emit({
      type: 'rename-result',
      requestId: request.requestId,
      ok: false,
      error: 'read-only',
    });

    await expect(pending).resolves.toBe(false);
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha work');
    expect(harness.notifyCount()).toBe(notifications);
    expect(harness.manager.snapshot()).toEqual(before);
  });

  it('resolves a pending rename false when the worker errors', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    const pending = harness.manager.renameSession('a1', 'Release notes');
    await Promise.resolve();
    alpha?.emit({ type: 'error', message: 'transcript write failed' });

    await expect(pending).resolves.toBe(false);
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha work');
    expect(sessionOf(harness, 'a1')?.error).toBe('transcript write failed');
  });

  it('resolves false without a pending rename when posting to the worker throws', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    if (alpha === undefined) {
      throw new Error('expected a worker');
    }
    alpha.failRenamePost = true;
    const notifications = harness.notifyCount();

    await expect(harness.manager.renameSession('a1', 'Release notes')).resolves.toBe(false);

    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha work');
    expect(harness.notifyCount()).toBe(notifications);

    alpha.failRenamePost = false;
    const retry = harness.manager.renameSession('a1', 'Release notes');
    await Promise.resolve();
    const request = alpha.sent.find((message) => message.type === 'rename');
    if (request?.type !== 'rename') {
      throw new Error('expected a rename request');
    }
    alpha.emit({ type: 'rename-result', requestId: request.requestId, ok: true });
    await expect(retry).resolves.toBe(true);
  });

  it('resolves a pending rename false when the worker exits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const notifications = harness.notifyCount();

    const first = harness.manager.renameSession('a1', 'Release notes');
    const second = harness.manager.renameSession('a1', 'Second name');
    await Promise.resolve();
    const requests = (alpha?.sent ?? []).filter((message) => message.type === 'rename');
    expect(requests).toHaveLength(2);
    alpha?.emitExit(1);

    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha work');
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(harness.notifyCount()).toBe(notifications + 1);
  });

  it('tracks concurrent renames with unique request ids and updates only on each success', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    const notifications = harness.notifyCount();

    const alphaFirst = harness.manager.renameSession('a1', 'Alpha one');
    const alphaSecond = harness.manager.renameSession('a1', 'Alpha two');
    const betaRename = harness.manager.renameSession('b1', 'Beta one');
    await Promise.resolve();

    const alphaRequests = (alpha?.sent ?? []).flatMap((message) =>
      message.type === 'rename' ? [message] : [],
    );
    const betaRequests = (beta?.sent ?? []).flatMap((message) =>
      message.type === 'rename' ? [message] : [],
    );
    expect(alphaRequests.map((message) => message.name)).toEqual(['Alpha one', 'Alpha two']);
    expect(betaRequests.map((message) => message.name)).toEqual(['Beta one']);
    const requestIds = [...alphaRequests, ...betaRequests].map((message) => message.requestId);
    expect(new Set(requestIds).size).toBe(3);
    expect(requestIds.every((requestId) => requestId > 0)).toBe(true);

    const [alphaFirstRequest, alphaSecondRequest] = alphaRequests;
    const [betaRequest] = betaRequests;
    if (
      alphaFirstRequest === undefined ||
      alphaSecondRequest === undefined ||
      betaRequest === undefined
    ) {
      throw new Error('expected rename requests');
    }

    alpha?.emit({ type: 'rename-result', requestId: alphaFirstRequest.requestId, ok: true });
    beta?.emit({
      type: 'rename-result',
      requestId: betaRequest.requestId,
      ok: false,
      error: 'read-only',
    });
    await expect(alphaFirst).resolves.toBe(true);
    await expect(betaRename).resolves.toBe(false);
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha one');
    expect(sessionOf(harness, 'b1')?.title).toBe('Beta work');
    expect(harness.notifyCount()).toBe(notifications + 1);

    alpha?.emit({ type: 'rename-result', requestId: alphaSecondRequest.requestId, ok: true });
    await expect(alphaSecond).resolves.toBe(true);
    expect(sessionOf(harness, 'a1')?.title).toBe('Alpha two');
    expect(sessionOf(harness, 'b1')?.title).toBe('Beta work');
    expect(harness.notifyCount()).toBe(notifications + 2);
  });
});

describe('Session Manager rename validation and dormant failures', () => {
  it('rejects unknown Sessions, empty ids, and invalid names without writes or notifications', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();

    expect(await harness.manager.renameSession('missing', 'Valid name')).toBe(false);
    expect(await harness.manager.renameSession('', 'Valid name')).toBe(false);
    expect(await harness.manager.renameSession('a1', '')).toBe(false);
    expect(await harness.manager.renameSession('a1', '   \n\t ')).toBe(false);
    expect(await harness.manager.renameSession('a1', 'x'.repeat(61))).toBe(false);

    expect(harness.manager.snapshot()).toEqual(before);
    expect(harness.notifyCount()).toBe(notifications);
    expect(harness.workers.spawned).toHaveLength(0);
  });

  it('treats a whitespace-only change to the current title as a no-op', async () => {
    const transcript = path.join(tempDirectory(), 'a1.jsonl');
    writePiTranscript(transcript, 'a1', '/work/alpha');
    const beforeFile = readFileSync(transcript, 'utf8');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    await refreshHarness(harness);
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();

    expect(await harness.manager.renameSession('a1', '  Alpha   work  ')).toBe(true);

    expect(readFileSync(transcript, 'utf8')).toBe(beforeFile);
    expect(harness.manager.snapshot()).toEqual(before);
    expect(harness.notifyCount()).toBe(notifications);
    expect(harness.workers.spawned).toHaveLength(0);
  });

  it('fails a dormant rename when the transcript is missing without creating it or spawning', async () => {
    const transcript = path.join(tempDirectory(), 'missing.jsonl');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    await refreshHarness(harness);
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();

    expect(await harness.manager.renameSession('a1', 'Release notes')).toBe(false);

    expect(existsSync(transcript)).toBe(false);
    expect(harness.manager.snapshot()).toEqual(before);
    expect(harness.notifyCount()).toBe(notifications);
    expect(harness.workers.spawned).toHaveLength(0);
  });

  it('fails a dormant rename when the transcript throws, leaving it and the catalog unchanged', async () => {
    const invalid = path.join(tempDirectory(), 'invalid.jsonl');
    writeFileSync(invalid, 'not a pi session\n');
    const beforeFile = readFileSync(invalid, 'utf8');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: invalid,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
      ],
    });
    await refreshHarness(harness);
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();

    expect(await harness.manager.renameSession('a1', 'Release notes')).toBe(false);

    expect(readFileSync(invalid, 'utf8')).toBe(beforeFile);
    expect(harness.manager.snapshot()).toEqual(before);
    expect(harness.notifyCount()).toBe(notifications);
    expect(harness.workers.spawned).toHaveLength(0);
  });
});

describe('Session Manager dormant rename catalog isolation', () => {
  it('renames a dormant archived Session without disturbing other catalog fields', async () => {
    const transcript = path.join(tempDirectory(), 'a1.jsonl');
    writePiTranscript(transcript, 'a1', '/work/alpha');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: transcript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
        discoveredBeta,
      ],
    });
    await refreshHarness(harness);
    harness.manager.focusSession('b1');
    await harness.manager.archiveSession('a1');
    const before = harness.manager.snapshot();
    const notifications = harness.notifyCount();
    expect(sessionOf(harness, 'a1')?.archived).toBe(true);
    expect(sessionOf(harness, 'b1')?.running).toBe(true);

    expect(await harness.manager.renameSession('a1', 'Archived rename')).toBe(true);

    expect(harness.manager.snapshot()).toEqual({
      ...before,
      sessions: before.sessions.map((session) =>
        session.id === 'a1' ? { ...session, title: 'Archived rename' } : session,
      ),
    });
    expect(harness.notifyCount()).toBe(notifications + 1);
    expect(harness.workers.spawned).toHaveLength(1);
    expect(PiSessionManager.open(transcript).getSessionName()).toBe('Archived rename');
  });

  it('allows two Sessions to share the same name', async () => {
    const directory = tempDirectory();
    const firstTranscript = path.join(directory, 'a1.jsonl');
    const secondTranscript = path.join(directory, 'b1.jsonl');
    writePiTranscript(firstTranscript, 'a1', '/work/alpha');
    writePiTranscript(secondTranscript, 'b1', '/work/beta');
    const harness = createHarness({
      discovered: [
        {
          id: 'a1',
          path: firstTranscript,
          workingDirectory: '/work/alpha',
          name: 'Alpha work',
          modifiedAt: '2025-01-02T00:00:00.000Z',
        },
        {
          id: 'b1',
          path: secondTranscript,
          workingDirectory: '/work/beta',
          name: 'Beta work',
          modifiedAt: '2025-01-01T00:00:00.000Z',
        },
      ],
    });
    await refreshHarness(harness);

    expect(await harness.manager.renameSession('a1', 'Shared name')).toBe(true);
    expect(await harness.manager.renameSession('b1', 'Shared name')).toBe(true);
    expect(sessionOf(harness, 'a1')?.title).toBe('Shared name');
    expect(sessionOf(harness, 'b1')?.title).toBe('Shared name');
  });
});

describe('Session Manager Sandbox snapshot push', () => {
  const snapshotFor = (state: WorkerSandboxSnapshot['state']): WorkerSandboxSnapshot => ({
    attachedName: 'alpha-abc123',
    state,
    startError: null,
    outboxHostDir: '/home/tester/.cache/kde-sandbox/alpha-abc123/out',
    harnessPath: '/repo/tools/kde-sandbox/kde-harness',
    harnessReason: null,
    environment: { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' },
  });

  it('pushes the current snapshot on worker spawn and on later changes without restarting', async () => {
    let state: WorkerSandboxSnapshot['state'] = 'stopped';
    const harness = createHarness({
      sandboxSnapshotFor: () => snapshotFor(state),
    });
    await refreshHarness(harness);

    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(1);
    const worker = harness.workers.spawned[0]?.worker;
    expect(worker?.sent[0]?.type).toBe('start');
    expect(worker?.sent[1]).toEqual({
      type: 'sandbox-snapshot',
      snapshot: snapshotFor('stopped'),
    });

    const before = worker?.sent.length ?? 0;
    state = 'live';
    harness.manager.refreshSandboxSnapshots();
    expect(worker?.sent.length).toBe(before + 1);
    expect(worker?.sent.at(-1)).toEqual({
      type: 'sandbox-snapshot',
      snapshot: snapshotFor('live'),
    });
    expect(harness.workers.spawned).toHaveLength(1);
    expect(worker?.killed).toBe(false);
    expect(worker?.sent.some((message) => message.type === 'stop')).toBe(false);
  });

  it('pushes the snapshot to every Running Session worker and skips stopped workers', async () => {
    let state: WorkerSandboxSnapshot['state'] = 'stopped';
    const harness = createHarness({
      sandboxSnapshotFor: () => snapshotFor(state),
    });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    expect(harness.workers.spawned).toHaveLength(2);
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;

    state = 'live';
    harness.manager.refreshSandboxSnapshots();
    expect(alpha?.sent.at(-1)).toEqual({
      type: 'sandbox-snapshot',
      snapshot: snapshotFor('live'),
    });
    expect(beta?.sent.at(-1)).toEqual({
      type: 'sandbox-snapshot',
      snapshot: snapshotFor('live'),
    });

    await harness.manager.archiveSession('a1');
    const alphaCount = alpha?.sent.length ?? 0;
    state = 'stopped';
    harness.manager.refreshSandboxSnapshots();
    expect(alpha?.sent.length).toBe(alphaCount);
    expect(beta?.sent.at(-1)).toEqual({
      type: 'sandbox-snapshot',
      snapshot: snapshotFor('stopped'),
    });
  });

  it('posts the unattached snapshot by default', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    expect(harness.workers.spawned[0]?.worker.sent[1]).toEqual({
      type: 'sandbox-snapshot',
      snapshot: EMPTY_WORKER_SANDBOX_SNAPSHOT,
    });
  });
});

describe('Session Manager Project prompt context and project state', () => {
  interface ProjectStateLike {
    readonly projects: readonly { readonly id: string; readonly name: string }[];
    readonly sessions: readonly {
      readonly id: string;
      readonly title: string;
      readonly projectId: string | null;
      readonly archived: boolean;
      readonly running: boolean;
      readonly focused: boolean;
      readonly modifiedAt: string;
    }[];
    readonly truncated?: boolean;
    readonly projectsTotal?: number;
    readonly sessionsTotal?: number;
  }

  function projectStateRequest(
    worker: FakeWorker | undefined,
    requestId: number,
    projectId?: string,
  ): ProjectStateLike {
    if (worker === undefined) {
      throw new Error('expected a worker');
    }
    worker.emit({
      type: 'projects-state-request',
      requestId,
      ...(projectId !== undefined ? { projectId } : {}),
    });
    const response = worker.sent.find(
      (message) => message.type === 'projects-state-response' && message.requestId === requestId,
    );
    if (response?.type !== 'projects-state-response') {
      throw new Error('expected a projects-state response');
    }
    return JSON.parse(response.payload) as ProjectStateLike;
  }

  function projectContextMessages(worker: FakeWorker | undefined): unknown[] {
    return (worker?.sent ?? []).filter((message) => message.type === 'project-context');
  }

  it('pushes initial and updated Project context to running workers on moves, renames and deletes', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;
    expect(projectContextMessages(alpha)).toEqual([{ type: 'project-context', project: null }]);
    expect(projectContextMessages(beta)).toEqual([{ type: 'project-context', project: null }]);
    const betaContextCount = projectContextMessages(beta).length;

    const project = await createProjectFixture(harness, 'Acme');
    harness.manager.moveSession('a1', project.id);
    expect(projectContextMessages(alpha).at(-1)).toEqual({
      type: 'project-context',
      project: {
        id: project.id,
        name: 'Acme',
        archived: false,
        directory: project.directory,
        branch: project.branch,
      },
    });
    expect(projectContextMessages(beta)).toHaveLength(betaContextCount);

    harness.manager.renameProject(project.id, 'Acme Labs');
    expect(projectContextMessages(alpha).at(-1)).toEqual({
      type: 'project-context',
      project: {
        id: project.id,
        name: 'Acme Labs',
        archived: false,
        directory: project.directory,
        branch: project.branch,
      },
    });
    expect(projectContextMessages(beta)).toHaveLength(betaContextCount);

    harness.manager.deleteProject(project.id);
    expect(projectContextMessages(alpha).at(-1)).toEqual({
      type: 'project-context',
      project: null,
    });
    expect(projectContextMessages(beta)).toHaveLength(betaContextCount);
  });

  it('starts a resumed worker with the current Project context', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    harness.manager.moveSession('a1', project.id);
    harness.manager.focusSession('a1');
    expect(projectContextMessages(harness.workers.spawned[0]?.worker).at(-1)).toEqual({
      type: 'project-context',
      project: {
        id: project.id,
        name: 'Acme',
        archived: false,
        directory: project.directory,
        branch: project.branch,
      },
    });

    await harness.manager.archiveSession('a1');
    harness.manager.renameProject(project.id, 'Acme Labs');
    harness.manager.unarchiveSession('a1');
    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(2);
    expect(projectContextMessages(harness.workers.spawned[1]?.worker).at(-1)).toEqual({
      type: 'project-context',
      project: {
        id: project.id,
        name: 'Acme Labs',
        archived: false,
        directory: project.directory,
        branch: project.branch,
      },
    });
  });

  it('pushes the target Project context before submitting a new Draft Session', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');
    const project = await createProjectFixture(harness, 'Acme', '/work/brand-new');

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Fix it',
      targetProjectId: project.id,
    });
    const spawned = harness.workers.spawned.at(-1);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });

    const sent = spawned?.worker.sent ?? [];
    const lastContextIndex = sent.map((message) => message.type).lastIndexOf('project-context');
    const submitIndex = sent.findIndex((message) => message.type === 'submit');
    expect(lastContextIndex).toBeGreaterThan(-1);
    expect(submitIndex).toBeGreaterThan(lastContextIndex);
    expect(sent[lastContextIndex]).toEqual({
      type: 'project-context',
      project: {
        id: project.id,
        name: 'Acme',
        archived: false,
        directory: project.directory,
        branch: project.branch,
      },
    });
  });

  it('answers projects-state requests from the live catalog with moves, renames, archive, focus and request ids', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const acme = await createProjectFixture(harness, 'Acme', '/work/alpha');
    const betaProject = await createProjectFixture(harness, 'Beta', '/work/beta');
    harness.manager.moveSession('a1', acme.id);
    harness.manager.moveSession('b1', betaProject.id);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const alpha = harness.workers.spawned[0]?.worker;
    const beta = harness.workers.spawned[1]?.worker;

    const initial = projectStateRequest(alpha, 7);
    expect(initial.projects).toEqual([
      { id: acme.id, name: 'Acme', directory: acme.directory, branch: acme.branch },
      {
        id: betaProject.id,
        name: 'Beta',
        directory: betaProject.directory,
        branch: betaProject.branch,
      },
    ]);
    expect(initial.sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    expect(initial.sessions.find((session) => session.id === 'a1')).toMatchObject({
      projectId: acme.id,
      archived: false,
      running: true,
      focused: false,
    });
    expect(initial.sessions.find((session) => session.id === 'b1')).toMatchObject({
      projectId: betaProject.id,
      archived: false,
      running: true,
      focused: true,
    });
    expect('truncated' in initial).toBe(false);

    const gamma = await createProjectFixture(harness, 'Gamma', '/work/beta');
    expect(projectStateRequest(alpha, 8).projects).toEqual([
      { id: acme.id, name: 'Acme', directory: acme.directory, branch: acme.branch },
      {
        id: betaProject.id,
        name: 'Beta',
        directory: betaProject.directory,
        branch: betaProject.branch,
      },
      { id: gamma.id, name: 'Gamma', directory: gamma.directory, branch: gamma.branch },
    ]);
    harness.manager.moveSession('b1', gamma.id);
    expect(projectStateRequest(alpha, 9).sessions.map((session) => session.id)).toEqual([
      'a1',
      'b1',
    ]);
    expect(
      projectStateRequest(alpha, 10).sessions.find((session) => session.id === 'b1')?.projectId,
    ).toBe(gamma.id);

    harness.manager.renameProject(acme.id, 'Acme Labs');
    expect(projectStateRequest(alpha, 11).projects).toEqual([
      {
        id: acme.id,
        name: 'Acme Labs',
        directory: acme.directory,
        branch: acme.branch,
      },
      {
        id: betaProject.id,
        name: 'Beta',
        directory: betaProject.directory,
        branch: betaProject.branch,
      },
      { id: gamma.id, name: 'Gamma', directory: gamma.directory, branch: gamma.branch },
    ]);

    await harness.manager.archiveSession('a1');
    await Promise.resolve();
    const afterArchive = projectStateRequest(beta, 12);
    expect(afterArchive.sessions.find((session) => session.id === 'a1')).toMatchObject({
      projectId: acme.id,
      archived: true,
      running: false,
      focused: false,
    });

    harness.manager.deleteProject(acme.id);
    const afterDelete = projectStateRequest(beta, 13);
    expect(afterDelete.projects).toEqual([
      {
        id: betaProject.id,
        name: 'Beta',
        directory: betaProject.directory,
        branch: betaProject.branch,
      },
      { id: gamma.id, name: 'Gamma', directory: gamma.directory, branch: gamma.branch },
    ]);
    expect(afterDelete.sessions.find((session) => session.id === 'a1')?.projectId).toBeNull();
    expect(afterDelete.sessions.find((session) => session.id === 'b1')).toMatchObject({
      projectId: gamma.id,
      focused: true,
    });
  });

  it('excludes Draft Sessions, dormant records and filesystem paths from project state', async () => {
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            catalog: {
              version: 2,
              projects: [],
              sessions: [
                {
                  id: 'dormant-1',
                  path: '/pi/dormant-1.jsonl',
                  archived: false,
                },
              ],
              selectedProjectId: null,
            },
          }),
        );
      },
    });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    const pending = harness.manager.prepareDraft('/work/brand-new');
    const draftWorker = harness.workers.spawned.at(-1)?.worker;
    const payload = projectStateRequest(draftWorker, 3);
    expect(payload.sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('dormant-1');
    expect(serialized).not.toContain('/work/');
    expect(serialized).not.toContain('/pi/');
    expect(serialized).not.toContain('workingDirectory');

    if (draftWorker !== undefined) {
      draftWorker.emit({
        type: 'ready',
        sessionId: 'new-1',
        sessionFile: '/pi/sessions/new-1.jsonl',
      });
      draftWorker.emit({ type: 'commands', commands: [] });
    }
    await expect(pending).resolves.toEqual([]);
    const afterDraft = projectStateRequest(alpha, 4);
    expect(afterDraft.sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
  });

  it('answers projects-state requests filtered by projectId, including archived Sessions', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    harness.manager.focusSession('b1');
    const acme = await createProjectFixture(harness, 'Acme', '/work/alpha');
    const betaProject = await createProjectFixture(harness, 'Beta', '/work/beta');
    harness.manager.moveSession('a1', acme.id);
    harness.manager.moveSession('b1', betaProject.id);
    await harness.manager.archiveSession('a1');
    await Promise.resolve();
    const beta = harness.workers.spawned[1]?.worker;

    const filtered = projectStateRequest(beta, 20, acme.id);
    expect(filtered.projects).toEqual([
      { id: acme.id, name: 'Acme', directory: acme.directory, branch: acme.branch },
    ]);
    expect(filtered.sessions.map((session) => session.id)).toEqual(['a1']);
    expect(filtered.sessions[0]).toMatchObject({ projectId: acme.id, archived: true });
    expect('truncated' in filtered).toBe(false);

    const trimmed = projectStateRequest(beta, 21, `  ${betaProject.id}  `);
    expect(trimmed.projects).toEqual([
      {
        id: betaProject.id,
        name: 'Beta',
        directory: betaProject.directory,
        branch: betaProject.branch,
      },
    ]);
    expect(trimmed.sessions.map((session) => session.id)).toEqual(['b1']);

    const unknown = projectStateRequest(beta, 22, 'p_missing');
    expect(unknown.projects).toEqual([]);
    expect(unknown.sessions).toEqual([]);

    const blank = projectStateRequest(beta, 23, '   ');
    expect(blank.projects.map((project) => project.name)).toEqual(['Acme', 'Beta']);
    expect(blank.sessions.map((session) => session.id)).toEqual(['a1', 'b1']);

    const all = projectStateRequest(beta, 24);
    expect(all.projects.map((project) => project.name)).toEqual(['Acme', 'Beta']);
    expect(all.sessions.map((session) => session.id)).toEqual(['a1', 'b1']);
  });

  it('does not answer a projects-state request after the worker exits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emitExit(1);
    alpha?.emit({ type: 'projects-state-request', requestId: 5 });
    expect(
      alpha?.sent.some(
        (message) => message.type === 'projects-state-response' && message.requestId === 5,
      ),
    ).toBe(false);
  });
});

describe('Session Manager Project Directory and Branch', () => {
  const PROJECT_DIR = '/work/proj';

  function projectRepoDeps(repos: readonly string[], run: CommandRunner): ProjectRepoDeps {
    return {
      readdir: (directory: string) => (directory === PROJECT_DIR ? [...repos] : []),
      isDirectory: (target: string) =>
        target === PROJECT_DIR || repos.some((name) => target === `${PROJECT_DIR}/${name}`),
      hasGitEntry: (target: string) => repos.some((name) => target === `${PROJECT_DIR}/${name}`),
      run,
    };
  }

  function mainOnlyRun(onGit?: (cwd: string) => readonly string[]): CommandRunner {
    return (command, args, cwd) => {
      if (command === 'git' && args[0] === 'for-each-ref') {
        const lines = onGit?.(cwd) ?? ['refs/heads/main'];
        return Promise.resolve({
          ok: true,
          stdout: lines.join('\n'),
          stderr: '',
          missing: false,
        });
      }
      return Promise.resolve({ ok: false, stdout: '', stderr: 'unexpected', missing: false });
    };
  }

  it('validates createProjectWithDetails, rejects repo branch collisions and never writes git refs', async () => {
    const calls: { readonly command: string; readonly args: readonly string[] }[] = [];
    const run: CommandRunner = (command, args, cwd) => {
      calls.push({ command, args });
      if (command === 'git' && args[0] === 'for-each-ref') {
        const stdout =
          cwd === `${PROJECT_DIR}/alpha`
            ? 'refs/heads/main\nrefs/remotes/upstream/feat/teal-kyoto-otter\n'
            : 'refs/heads/main\n';
        return Promise.resolve({ ok: true, stdout, stderr: '', missing: false });
      }
      return Promise.resolve({ ok: false, stdout: '', stderr: 'unexpected', missing: false });
    };
    const repos = ['alpha', 'beta'];
    const harness = createHarness({ repoDeps: projectRepoDeps(repos, run) });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);

    expect(
      await harness.manager.createProjectWithDetails({
        name: '   ',
        directory: PROJECT_DIR,
        branch: 'feat/teal-kyoto-otter',
        note: '',
      }),
    ).toEqual({ ok: false, reason: 'invalid-name', error: 'Enter a Project name.' });
    expect(
      await harness.manager.createProjectWithDetails({
        name: 'Acme',
        directory: '/work/missing',
        branch: 'feat/teal-kyoto-otter',
        note: '',
      }),
    ).toEqual({
      ok: false,
      reason: 'invalid-directory',
      error: PROJECT_DIRECTORY_INVALID_ERROR,
    });
    expect(
      await harness.manager.createProjectWithDetails({
        name: 'Acme',
        directory: PROJECT_DIR,
        branch: 'main',
        note: '',
      }),
    ).toEqual({ ok: false, reason: 'invalid-branch', error: 'Choose a valid Project Branch.' });
    expect(
      await harness.manager.createProjectWithDetails({
        name: 'Acme',
        directory: PROJECT_DIR,
        branch: 'feat/teal-kyoto-otter',
        note: '',
      }),
    ).toEqual({
      ok: false,
      reason: 'branch-collision',
      error: 'Branch feat/teal-kyoto-otter is already in use.',
    });
    expect(harness.manager.snapshot().projects).toEqual([]);

    const created = await harness.manager.createProjectWithDetails({
      name: 'Acme',
      directory: PROJECT_DIR,
      branch: 'feat/amber-lisbon-otter',
      note: 'Start',
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.project).toMatchObject({
        name: 'Acme',
        directory: PROJECT_DIR,
        branch: 'feat/amber-lisbon-otter',
        notes: 'Start',
        initialRepoPaths: ['alpha', 'beta'],
      });
    }
    expect(
      await harness.manager.createProjectWithDetails({
        name: 'Beta',
        directory: PROJECT_DIR,
        branch: 'feat/amber-lisbon-otter',
        note: '',
      }),
    ).toEqual({
      ok: false,
      reason: 'branch-collision',
      error: 'Branch feat/amber-lisbon-otter is already in use.',
    });
    expect(calls.every((call) => call.command === 'git' && call.args[0] === 'for-each-ref')).toBe(
      true,
    );
  });

  it('records the Project Directory itself as an empty-path baseline repo', async () => {
    const harness = createHarness({
      repoDeps: {
        readdir: () => [],
        isDirectory: (target) => target === PROJECT_DIR,
        hasGitEntry: (target) => target === PROJECT_DIR,
        run: mainOnlyRun(),
      },
    });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);
    const created = await harness.manager.createProjectWithDetails({
      name: 'Root repo',
      directory: PROJECT_DIR,
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw new Error(created.error);
    }
    expect(created.project.initialRepoPaths).toEqual(['']);
    expect(readAppState(harness.statePath, () => undefined)?.catalog?.projects).toEqual([
      expect.objectContaining({ id: created.project.id, initialRepoPaths: [''] }),
    ]);
  });

  it('suggests Project Branches avoiding active Projects and remote repo branches', async () => {
    const randomValues: number[] = [];
    const harness = createHarness({
      random: () => randomValues.shift() ?? 0,
      repoDeps: projectRepoDeps(['alpha'], (command, args, cwd) => {
        if (command === 'git' && args[0] === 'for-each-ref') {
          const stdout =
            cwd === `${PROJECT_DIR}/alpha` ? 'refs/remotes/upstream/feat/teal-kyoto-otter\n' : '';
          return Promise.resolve({ ok: true, stdout, stderr: '', missing: false });
        }
        return Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
      }),
    });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);

    const created = await harness.manager.createProjectWithDetails({
      name: 'Acme',
      directory: '/work/alpha',
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    expect(created.ok).toBe(true);

    randomValues.splice(0, randomValues.length, 0, 0, 0, 0.14, 0, 0);
    expect(await harness.manager.suggestProjectBranch()).toBe('feat/amber-kyoto-otter');
    randomValues.splice(0, randomValues.length, 0, 0, 0, 0.14, 0, 0);
    expect(await harness.manager.suggestProjectBranch(PROJECT_DIR)).toBe('feat/amber-kyoto-otter');
  });

  it('inspects a Project Directory with sorted repos and rejects missing paths', async () => {
    const harness = createHarness({
      repoDeps: projectRepoDeps(['beta', 'alpha'], mainOnlyRun()),
    });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);

    expect(harness.manager.inspectProjectDirectory(PROJECT_DIR)).toEqual({
      ok: true,
      directory: PROJECT_DIR,
      repos: ['alpha', 'beta'],
    });
    expect(harness.manager.inspectProjectDirectory('/work/missing')).toEqual({
      ok: false,
      error: PROJECT_DIRECTORY_INVALID_ERROR,
    });
    expect(harness.manager.inspectProjectDirectory()).toEqual({
      ok: false,
      error: PROJECT_DIRECTORY_INVALID_ERROR,
    });
  });

  it('sets a legacy Project Directory once, captures the baseline and keeps grandfathered members', async () => {
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            catalog: {
              version: 3,
              projects: [{ id: 'p_legacy', name: 'Legacy', notes: 'Keep', archived: false }],
              sessions: [
                {
                  id: 'a1',
                  path: '/pi/a1.jsonl',
                  archived: false,
                  projectId: 'p_legacy',
                },
              ],
            },
          }),
        );
      },
      repoDeps: projectRepoDeps(['alpha', 'beta'], mainOnlyRun()),
      random: () => 0,
    });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);
    expect(sessionOf(harness, 'a1')?.projectId).toBe('p_legacy');

    const result = await harness.manager.setProjectDirectory('p_legacy', PROJECT_DIR);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.project).toMatchObject({
        directory: PROJECT_DIR,
        branch: 'feat/teal-kyoto-otter',
        initialRepoPaths: ['alpha', 'beta'],
        notes: 'Keep',
      });
    }
    expect(sessionOf(harness, 'a1')).toMatchObject({
      projectId: 'p_legacy',
      workingDirectory: '/work/alpha',
    });
    expect(await harness.manager.setProjectDirectory('p_legacy', PROJECT_DIR)).toEqual({
      ok: false,
      reason: 'invalid-directory',
      error: 'Project Directory is already set.',
    });
    expect(await harness.manager.setProjectDirectory('p_missing', PROJECT_DIR)).toEqual({
      ok: false,
      reason: 'not-found',
      error: 'Project not found.',
    });
  });

  it('reads Project repos through the manager, surfaces gh unavailability and clears later-repo conflicts', async () => {
    const repos = ['alpha'];
    let laterHasBranch = true;
    let ghResult: CommandResult = { ok: false, stdout: '', stderr: 'missing', missing: true };
    const run: CommandRunner = (command, _args, cwd) => {
      if (command === 'git') {
        if (cwd === `${PROJECT_DIR}/later` && laterHasBranch) {
          return Promise.resolve({
            ok: true,
            stdout: 'refs/remotes/origin/feat/teal-kyoto-otter\n',
            stderr: '',
            missing: false,
          });
        }
        return Promise.resolve({
          ok: true,
          stdout: 'refs/heads/main\n',
          stderr: '',
          missing: false,
        });
      }
      return Promise.resolve(ghResult);
    };
    const harness = createHarness({ repoDeps: projectRepoDeps(repos, run), random: () => 0 });
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);
    const created = await harness.manager.createProjectWithDetails({
      name: 'Acme',
      directory: PROJECT_DIR,
      branch: 'feat/teal-kyoto-otter',
      note: '',
    });
    if (!created.ok) {
      throw new Error(created.error);
    }
    repos.push('later');

    const unavailable = await harness.manager.getProjectRepos(created.project.id);
    expect(unavailable?.pullRequestsUnavailable).toBe(true);
    expect(unavailable?.repos.find((repo) => repo.name === 'later')?.conflict).toBe(true);
    expect(unavailable?.repos.find((repo) => repo.name === 'alpha')?.conflict).toBe(false);

    ghResult = { ok: false, stdout: '', stderr: 'not authed', missing: false };
    expect(
      (await harness.manager.getProjectRepos(created.project.id))?.pullRequestsUnavailable,
    ).toBe(true);

    ghResult = { ok: true, stdout: '[]', stderr: '', missing: false };
    laterHasBranch = false;
    const cleared = await harness.manager.getProjectRepos(created.project.id);
    expect(cleared?.pullRequestsUnavailable).toBe(false);
    expect(cleared?.repos.find((repo) => repo.name === 'later')?.conflict).toBe(false);
    expect(await harness.manager.getProjectRepos('p_missing')).toBeNull();
  });

  it('refuses legacy Projects as Draft and moved-Session targets while keeping grandfathered memberships', async () => {
    const harness = createHarness({
      seedState: (statePath) => {
        writeFileSync(
          statePath,
          JSON.stringify({
            catalog: {
              version: 3,
              projects: [{ id: 'p_legacy', name: 'Legacy', notes: '', archived: false }],
              sessions: [
                {
                  id: 'a1',
                  path: '/pi/a1.jsonl',
                  archived: false,
                  projectId: 'p_legacy',
                },
              ],
            },
          }),
        );
      },
    });
    await refreshHarness(harness);
    harness.directories.add('/work/alpha');
    expect(sessionOf(harness, 'a1')?.projectId).toBe('p_legacy');

    expect(harness.manager.moveSession('b1', 'p_legacy')).toBe(false);
    expect(sessionOf(harness, 'b1')?.projectId).toBeNull();

    const refusedDraft = await harness.manager.sendDraft({
      workingDirectory: '/work/alpha',
      prompt: 'Fix it',
      targetProjectId: 'p_legacy',
    });
    expect(refusedDraft).toEqual({ ok: false, error: PROJECT_TARGET_UNAVAILABLE_ERROR });
    expect(harness.workers.spawned).toHaveLength(0);
    await expect(harness.manager.prepareDraft('/work/alpha', 'p_legacy')).resolves.toEqual([]);
    expect(harness.workers.spawned).toHaveLength(0);

    const added = harness.store.addSession({
      id: 'new1',
      path: '/pi/new1.jsonl',
      workingDirectory: '/work/alpha',
      projectId: 'p_legacy',
      title: 'New',
      modifiedAt: '2025-02-01T00:00:00.000Z',
    });
    expect(added.sessions.find((session) => session.id === 'new1')?.projectId).toBeNull();
    expect(sessionOf(harness, 'a1')?.projectId).toBe('p_legacy');
  });

  it('lands Draft Sessions in the target Project Directory and prepares them there', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add(PROJECT_DIR);
    const project = await createProjectFixture(harness, 'Acme', PROJECT_DIR);

    const pending = harness.manager.sendDraft({
      workingDirectory: '/work/stale',
      prompt: 'Fix it',
      targetProjectId: project.id,
    });
    const spawned = harness.workers.spawned.at(-1);
    expect(spawned?.start.cwd).toBe(PROJECT_DIR);
    spawned?.worker.emit({
      type: 'ready',
      sessionId: 'new-1',
      sessionFile: '/pi/sessions/new-1.jsonl',
    });
    await expect(pending).resolves.toEqual({ ok: true, sessionId: 'new-1' });
    expect(sessionOf(harness, 'new-1')).toMatchObject({
      workingDirectory: PROJECT_DIR,
      projectId: project.id,
    });

    const prepared = harness.manager.prepareDraft('/work/stale', project.id);
    const draftWorker = harness.workers.spawned.at(-1);
    expect(draftWorker?.start.cwd).toBe(PROJECT_DIR);
    draftWorker?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    draftWorker?.worker.emit({ type: 'commands', commands: [] });
    await expect(prepared).resolves.toEqual([]);
  });
});

describe('Session Manager Project archiving', () => {
  it('archives a Project without confirmation when no Session is generating, stopping runtimes and detaching Sandboxes', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(harness.manager.moveSession('a1', projectId)).toBe(true);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.attachments.attachSandbox('a1', 'demo-aaaaaa');
    const notifications = harness.notifyCount();

    const archived = await harness.manager.archiveProject(projectId);

    expect(archived).toBe(true);
    expect(harness.projectConfirmations).toEqual([]);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.attachments.getSandboxName('a1')).toBeNull();
    expect(
      harness.manager.snapshot().projects.find((entry) => entry.id === projectId)?.archived,
    ).toBe(true);
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(sessionOf(harness, 'b1')?.archived).toBe(false);
    expect(sessionOf(harness, 'a1')?.running).toBeUndefined();
    expect(harness.notifyCount()).toBeGreaterThan(notifications);
  });

  it('asks one Project confirmation when any Session is generating and stops them once confirmed', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(harness.manager.moveSession('a1', projectId)).toBe(true);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });

    const archived = await harness.manager.archiveProject(projectId);

    expect(archived).toBe(true);
    expect(harness.projectConfirmations).toEqual([{ projectId, name: 'Acme', generatingCount: 1 }]);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.manager.snapshot().focusedSessionId).toBeNull();
    expect(
      harness.manager.snapshot().projects.find((entry) => entry.id === projectId)?.archived,
    ).toBe(true);
  });

  it('stops Sessions moved into the Project while the archive confirmation is open', async () => {
    const harness = createHarness({
      discovered: [discoveredAlpha, { ...discoveredBeta, workingDirectory: '/work/alpha' }],
    });
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(harness.manager.moveSession('a1', projectId)).toBe(true);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    harness.deferConfirmations = true;

    const pending = harness.manager.archiveProject(projectId);
    await new Promise((resolve) => setImmediate(resolve));
    expect(harness.projectConfirmations).toHaveLength(1);
    expect(harness.manager.moveSession('b1', projectId)).toBe(true);
    harness.manager.focusSession('b1');
    harness.attachments.attachSandbox('b1', 'demo-bbbbbb');
    const beta = harness.workers.spawned[1]?.worker;
    harness.resolveConfirmation(true);

    expect(await pending).toBe(true);
    expect(beta?.sent.some((message) => message.type === 'stop')).toBe(true);
    expect(harness.attachments.getSandboxName('b1')).toBeNull();
    expect(sessionOf(harness, 'b1')?.archived).toBe(false);
    expect(sessionOf(harness, 'b1')?.projectId).toBe(projectId);
    expect(
      harness.manager.snapshot().projects.find((entry) => entry.id === projectId)?.archived,
    ).toBe(true);
  });

  it('keeps a generating Project active when archiving is declined', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(harness.manager.moveSession('a1', projectId)).toBe(true);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'state', generating: true, queue: { steering: [], followUp: [] } });
    harness.confirmProjectArchiveResult = false;

    expect(await harness.manager.archiveProject(projectId)).toBe(false);
    expect(harness.projectConfirmations).toHaveLength(1);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
    expect(
      harness.manager.snapshot().projects.find((entry) => entry.id === projectId)?.archived,
    ).toBe(false);
    expect(sessionOf(harness, 'a1')?.running).toBe(true);
  });

  it('unarchives a Project, selects it and preserves each Session archived flag', async () => {
    const harness = createHarness({
      discovered: [discoveredAlpha, { ...discoveredBeta, workingDirectory: '/work/alpha' }],
    });
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(harness.manager.moveSession('a1', projectId)).toBe(true);
    expect(harness.manager.moveSession('b1', projectId)).toBe(true);
    expect(await harness.manager.archiveSession('b1')).toBe(true);
    expect(await harness.manager.archiveProject(projectId)).toBe(true);
    expect(sessionOf(harness, 'b1')?.archived).toBe(true);

    expect(harness.manager.unarchiveProject(projectId)).toBe(true);

    const snapshot = harness.manager.snapshot();
    expect(snapshot.projects.find((entry) => entry.id === projectId)?.archived).toBe(false);
    expect(snapshot.selectedProjectId).toBe(projectId);
    expect(snapshot.focusedSessionId).toBeNull();
    expect(sessionOf(harness, 'a1')?.archived).toBe(false);
    expect(sessionOf(harness, 'b1')?.archived).toBe(true);
  });

  it('marks Pending Questionnaires Stale when archiving a Project with no runtime', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.setNow('2025-02-02T06:45:00.000Z');
    const project = await createProjectFixture(harness, 'Acme', '/work/beta');
    const projectId = project.id;
    expect(harness.manager.moveSession('b1', projectId)).toBe(true);
    harness.questionnaires.recordPending('b1', pendingQuestionnaire({ id: 'q-b' }));

    expect(await harness.manager.archiveProject(projectId)).toBe(true);

    expect(harness.questionnaires.snapshot('b1').records).toEqual([
      {
        ...pendingRecordOf({ id: 'q-b' }),
        status: 'Stale',
        resolvedAt: '2025-02-02T06:45:00.000Z',
      },
    ]);
    expect(sessionOf(harness, 'b1')?.pendingQuestionnaire).toBeUndefined();
  });

  it('rejects moving Sessions into an archived Project', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    const project = await createProjectFixture(harness, 'Acme');
    const projectId = project.id;
    expect(await harness.manager.archiveProject(projectId)).toBe(true);

    expect(harness.manager.moveSession('a1', projectId)).toBe(false);
    expect(
      harness.manager.snapshot().sessions.find((entry) => entry.id === 'a1')?.projectId,
    ).toBeNull();
  });
});

describe('Session Manager project_notes requests', () => {
  interface ProjectNotesLike {
    readonly status: 'project' | 'ungrouped';
    readonly project?: { readonly id: string; readonly name: string };
    readonly notes?: string;
  }

  function projectNotesRequest(
    worker: FakeWorker | undefined,
    requestId: number,
  ): ProjectNotesLike {
    if (worker === undefined) {
      throw new Error('expected a worker');
    }
    worker.emit({ type: 'project-notes-request', requestId });
    const response = worker.sent.find(
      (message) => message.type === 'project-notes-response' && message.requestId === requestId,
    );
    if (response?.type !== 'project-notes-response') {
      throw new Error('expected a project-notes response');
    }
    return JSON.parse(response.payload) as ProjectNotesLike;
  }

  it('answers project-notes requests from the live catalog across moves, renames and note edits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    expect(projectNotesRequest(alpha, 1)).toEqual({ status: 'ungrouped' });

    const acme = await createProjectFixture(harness, 'Acme');
    const beta = await createProjectFixture(harness, 'Beta');
    harness.manager.moveSession('a1', acme.id);
    expect(projectNotesRequest(alpha, 2)).toEqual({
      status: 'project',
      project: { id: acme.id, name: 'Acme' },
      notes: '',
    });

    expect(
      harness.manager.saveProjectNote(acme.id, 'Ship small PRs.\nAsk before reading notes.'),
    ).toBe(true);
    expect(projectNotesRequest(alpha, 3)).toEqual({
      status: 'project',
      project: { id: acme.id, name: 'Acme' },
      notes: 'Ship small PRs.\nAsk before reading notes.',
    });

    harness.manager.renameProject(acme.id, 'Acme Labs');
    expect(projectNotesRequest(alpha, 4)).toEqual({
      status: 'project',
      project: { id: acme.id, name: 'Acme Labs' },
      notes: 'Ship small PRs.\nAsk before reading notes.',
    });

    harness.manager.saveProjectNote(acme.id, 'Updated note.');
    expect(projectNotesRequest(alpha, 5)).toEqual({
      status: 'project',
      project: { id: acme.id, name: 'Acme Labs' },
      notes: 'Updated note.',
    });

    harness.manager.moveSession('a1', beta.id);
    expect(projectNotesRequest(alpha, 6)).toEqual({
      status: 'project',
      project: { id: beta.id, name: 'Beta' },
      notes: '',
    });

    harness.manager.moveSession('a1', null);
    expect(projectNotesRequest(alpha, 7)).toEqual({ status: 'ungrouped' });
  });

  it('keeps whitespace notes raw and never leaks notes into project state', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const acme = await createProjectFixture(harness, 'Acme');
    harness.manager.moveSession('a1', acme.id);
    harness.manager.saveProjectNote(acme.id, '   \n\t ');

    expect(projectNotesRequest(alpha, 10)).toEqual({
      status: 'project',
      project: { id: acme.id, name: 'Acme' },
      notes: '   \n\t ',
    });

    harness.manager.saveProjectNote(acme.id, 'Ship small PRs.');
    alpha?.emit({ type: 'projects-state-request', requestId: 11 });
    const stateResponse = alpha?.sent.find(
      (message) => message.type === 'projects-state-response' && message.requestId === 11,
    );
    if (stateResponse?.type !== 'projects-state-response') {
      throw new Error('expected a projects-state response');
    }
    expect(stateResponse.payload).not.toContain('Ship small PRs.');
    expect(stateResponse.payload).not.toContain('notes');
  });

  it('ignores non-positive request ids and does not answer after the worker exits', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    alpha?.emit({ type: 'project-notes-request', requestId: 0 });
    expect(alpha?.sent.some((message) => message.type === 'project-notes-response')).toBe(false);

    alpha?.emitExit(1);
    alpha?.emit({ type: 'project-notes-request', requestId: 5 });
    expect(
      alpha?.sent.some(
        (message) => message.type === 'project-notes-response' && message.requestId === 5,
      ),
    ).toBe(false);
  });
});

describe('Session Manager project_tldr requests', () => {
  interface ProjectTldrLike {
    readonly status: 'project' | 'ungrouped';
    readonly project?: { readonly id: string; readonly name: string };
    readonly paragraph?: string | null;
  }

  const PARAGRAPH =
    'Payout reconciliation matches Stripe payouts against the internal ledger. Ledger diffs run on live payouts and the matching PR awaits review.';
  const UPDATED_PARAGRAPH =
    'Payout reconciliation now runs on live payouts and the matching PR is merged. Next is the monthly close report and a ledger diff review.';

  function projectTldrRequest(worker: FakeWorker | undefined, requestId: number): ProjectTldrLike {
    if (worker === undefined) {
      throw new Error('expected a worker');
    }
    worker.emit({ type: 'project-tldr-request', requestId });
    const response = worker.sent.find(
      (message) => message.type === 'project-tldr-response' && message.requestId === requestId,
    );
    if (response?.type !== 'project-tldr-response') {
      throw new Error('expected a project-tldr response');
    }
    return JSON.parse(response.payload) as ProjectTldrLike;
  }

  function setProjectTldrRequest(
    worker: FakeWorker | undefined,
    requestId: number,
    paragraph: string,
  ): { readonly status: string } {
    if (worker === undefined) {
      throw new Error('expected a worker');
    }
    worker.emit({ type: 'set-project-tldr-request', requestId, paragraph });
    const response = worker.sent.find(
      (message) => message.type === 'set-project-tldr-response' && message.requestId === requestId,
    );
    if (response?.type !== 'set-project-tldr-response') {
      throw new Error('expected a set-project-tldr response');
    }
    return JSON.parse(response.payload) as { readonly status: string };
  }

  function seedTldrState(statePath: string): void {
    writeFileSync(
      statePath,
      JSON.stringify({
        catalog: {
          version: 4,
          projects: [
            {
              id: 'p_tldr',
              name: 'Payout',
              notes: 'Ship small PRs.',
              archived: false,
              directory: '/work/alpha',
              branch: 'feat/teal-kyoto-otter',
              initialRepoPaths: [],
              tldr: { paragraph: PARAGRAPH },
            },
            {
              id: 'p_plain',
              name: 'Plain',
              notes: '',
              archived: false,
              directory: '/work/alpha',
              branch: 'feat/amber-lisbon-otter',
              initialRepoPaths: [],
            },
          ],
          sessions: [],
        },
      }),
    );
  }

  function overwriteProjectTldr(
    harness: Harness,
    projectId: string,
    tldr: { readonly paragraph: string | null },
  ): void {
    const persisted = readAppState(harness.statePath, () => undefined);
    if (persisted?.catalog === undefined) {
      throw new Error('expected a persisted catalog');
    }
    writeFileSync(
      harness.statePath,
      JSON.stringify({
        ...persisted,
        catalog: {
          ...persisted.catalog,
          projects: persisted.catalog.projects.map((project) =>
            project.id === projectId ? { ...project, tldr } : project,
          ),
        },
      }),
    );
  }

  it('answers project-tldr requests from the live catalog across moves, renames and TLDR updates', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;

    expect(projectTldrRequest(alpha, 1)).toEqual({ status: 'ungrouped' });

    harness.manager.moveSession('a1', 'p_tldr');
    expect(projectTldrRequest(alpha, 2)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout' },
      paragraph: PARAGRAPH,
    });

    harness.manager.renameProject('p_tldr', 'Payout Labs');
    expect(projectTldrRequest(alpha, 3)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout Labs' },
      paragraph: PARAGRAPH,
    });

    overwriteProjectTldr(harness, 'p_tldr', {
      paragraph: UPDATED_PARAGRAPH,
    });
    // The live in-memory catalog still answers until the store refreshes.
    expect(projectTldrRequest(alpha, 4)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout Labs' },
      paragraph: PARAGRAPH,
    });
    await refreshHarness(harness);
    expect(projectTldrRequest(alpha, 5)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout Labs' },
      paragraph: UPDATED_PARAGRAPH,
    });

    harness.manager.moveSession('a1', 'p_plain');
    expect(projectTldrRequest(alpha, 6)).toEqual({
      status: 'project',
      project: { id: 'p_plain', name: 'Plain' },
      paragraph: null,
    });

    harness.manager.moveSession('a1', null);
    expect(projectTldrRequest(alpha, 7)).toEqual({ status: 'ungrouped' });
  });

  it('keeps the TLDR out of project state and project notes payloads', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.manager.moveSession('a1', 'p_tldr');

    expect(projectTldrRequest(alpha, 10)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout' },
      paragraph: PARAGRAPH,
    });

    alpha?.emit({ type: 'projects-state-request', requestId: 11 });
    const stateResponse = alpha?.sent.find(
      (message) => message.type === 'projects-state-response' && message.requestId === 11,
    );
    if (stateResponse?.type !== 'projects-state-response') {
      throw new Error('expected a projects-state response');
    }
    expect(stateResponse.payload).not.toContain(PARAGRAPH);
    expect(stateResponse.payload).not.toContain('paragraph');

    alpha?.emit({ type: 'project-notes-request', requestId: 12 });
    const notesResponse = alpha?.sent.find(
      (message) => message.type === 'project-notes-response' && message.requestId === 12,
    );
    if (notesResponse?.type !== 'project-notes-response') {
      throw new Error('expected a project-notes response');
    }
    expect(notesResponse.payload).not.toContain(PARAGRAPH);
    expect(JSON.parse(notesResponse.payload)).toEqual({
      status: 'project',
      project: { id: 'p_tldr', name: 'Payout' },
      notes: 'Ship small PRs.',
    });
  });

  it('ignores non-positive request ids and does not answer after the worker exits', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.manager.moveSession('a1', 'p_tldr');
    alpha?.emit({ type: 'project-tldr-request', requestId: 0 });
    expect(alpha?.sent.some((message) => message.type === 'project-tldr-response')).toBe(false);

    alpha?.emitExit(1);
    alpha?.emit({ type: 'project-tldr-request', requestId: 5 });
    expect(
      alpha?.sent.some(
        (message) => message.type === 'project-tldr-response' && message.requestId === 5,
      ),
    ).toBe(false);
  });

  it('saves set-project-tldr paragraphs into the live catalog, state.json and a catalog broadcast', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.manager.moveSession('a1', 'p_plain');
    const before = harness.notifyCount();
    const paragraph =
      'Ledger sync ships payout reconciliation and monthly close reporting across teams.';

    expect(setProjectTldrRequest(alpha, 20, `  ${paragraph}  `)).toEqual({ status: 'saved' });

    expect(harness.notifyCount()).toBe(before + 1);
    expect(
      harness.manager.snapshot().projects.find((project) => project.id === 'p_plain')?.tldr,
    ).toEqual({ paragraph });
    expect(
      readAppState(harness.statePath, () => undefined)?.catalog?.projects.find(
        (project) => project.id === 'p_plain',
      )?.tldr,
    ).toEqual({ paragraph });
    expect(projectTldrRequest(alpha, 21)).toEqual({
      status: 'project',
      project: { id: 'p_plain', name: 'Plain' },
      paragraph,
    });
  });

  it('rejects an invalid set-project-tldr paragraph without saving or broadcasting', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.manager.moveSession('a1', 'p_plain');
    const before = harness.notifyCount();
    const tooLong = Array.from({ length: 41 }, (_value, index) => `word${String(index + 1)}`).join(
      ' ',
    );

    expect(setProjectTldrRequest(alpha, 22, tooLong)).toEqual({ status: 'failed' });
    expect(setProjectTldrRequest(alpha, 23, 'TL;DR: Ships the ledger sync.')).toEqual({
      status: 'failed',
    });
    expect(harness.notifyCount()).toBe(before);
    expect(
      harness.manager.snapshot().projects.find((project) => project.id === 'p_plain')?.tldr,
    ).toBeUndefined();
  });

  it('answers ungrouped set-project-tldr requests without saving or broadcasting', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    const before = harness.notifyCount();

    expect(
      setProjectTldrRequest(alpha, 24, 'Ledger sync ships payout reconciliation across teams.'),
    ).toEqual({ status: 'ungrouped' });
    expect(harness.notifyCount()).toBe(before);
    expect(
      harness.manager.snapshot().projects.find((project) => project.id === 'p_tldr')?.tldr,
    ).toEqual({ paragraph: PARAGRAPH });
  });

  it('ignores non-positive set-project-tldr request ids and does not answer after the worker exits', async () => {
    const harness = createHarness({ seedState: seedTldrState });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    harness.manager.moveSession('a1', 'p_tldr');
    alpha?.emit({
      type: 'set-project-tldr-request',
      requestId: 0,
      paragraph: 'Ledger sync ships payout reconciliation across teams.',
    });
    expect(alpha?.sent.some((message) => message.type === 'set-project-tldr-response')).toBe(false);

    alpha?.emitExit(1);
    alpha?.emit({
      type: 'set-project-tldr-request',
      requestId: 25,
      paragraph: 'Ledger sync ships payout reconciliation across teams.',
    });
    expect(
      alpha?.sent.some(
        (message) => message.type === 'set-project-tldr-response' && message.requestId === 25,
      ),
    ).toBe(false);
  });
});

describe('Session Manager skill presentation', () => {
  it('passes current preferences to new workers and pushes live presentation without restarting', async () => {
    let presentation: SkillPresentation = { order: 'commands', disabledSkills: ['hidden'] };
    const harness = createHarness({ getSkillPreferences: () => presentation });
    await refreshHarness(harness);

    harness.manager.focusSession('a1');
    expect(harness.workers.spawned).toHaveLength(1);
    const alpha = harness.workers.spawned[0]?.worker;
    expect(harness.workers.spawned[0]?.start.skillPreferences).toEqual({
      order: 'commands',
      disabledSkills: ['hidden'],
    });
    expect(alpha?.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'commands', disabledSkills: ['hidden'] },
    });

    presentation = { order: 'skills', disabledSkills: ['grill-me', 'notes'] };
    harness.manager.updateSkillPresentation(presentation);

    expect(alpha?.sent.at(-1)).toEqual({
      type: 'skills-presentation',
      order: 'skills',
      disabledSkills: ['grill-me', 'notes'],
    });
    expect(harness.workers.spawned).toHaveLength(1);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
    expect(alpha?.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/alpha',
      resumeFile: '/pi/a1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'commands', disabledSkills: ['hidden'] },
    });

    harness.manager.focusSession('b1');
    expect(harness.workers.spawned).toHaveLength(2);
    expect(harness.workers.spawned[1]?.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/beta',
      resumeFile: '/pi/b1.jsonl',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'skills', disabledSkills: ['grill-me', 'notes'] },
    });
  });

  it('pushes live presentation updates to the cached draft runtime worker', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.prepareDraft('/work/brand-new');
    const spawned = harness.workers.spawned.at(-1);
    if (spawned === undefined) {
      throw new Error('draft worker did not spawn');
    }
    spawned.worker.emit({
      type: 'ready',
      sessionId: spawned.start.sessionId,
      sessionFile: `/pi/sessions/${spawned.start.sessionId}.jsonl`,
    });
    spawned.worker.emit({ type: 'commands', commands: [] });
    await pending;

    harness.manager.updateSkillPresentation({ order: 'commands', disabledSkills: ['hidden'] });
    expect(spawned.worker.sent.at(-1)).toEqual({
      type: 'skills-presentation',
      order: 'commands',
      disabledSkills: ['hidden'],
    });
    expect(harness.workers.spawned).toHaveLength(1);
    expect(spawned.worker.sent.some((message) => message.type === 'stop')).toBe(false);
  });
});

describe('Session Manager skill preference changes', () => {
  async function prepareCachedDraft(harness: Harness, sessionId: string) {
    const pending = harness.manager.prepareDraft('/work/brand-new');
    const spawned = harness.workers.spawned.at(-1);
    if (spawned === undefined) {
      throw new Error('draft worker did not spawn');
    }
    spawned.worker.emit({
      type: 'ready',
      sessionId,
      sessionFile: `/pi/sessions/${sessionId}.jsonl`,
    });
    spawned.worker.emit({
      type: 'commands',
      commands: [{ name: 'skill:grill-me', description: '[skill] Grill' }],
    });
    const commands = await pending;
    return { spawned, commands };
  }

  it('invalidates and cancels a cached prepared draft runtime so the next prepare uses updated preferences', async () => {
    let presentation: SkillPresentation = { order: 'skills', disabledSkills: [] };
    const harness = createHarness({ getSkillPreferences: () => presentation });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const first = await prepareCachedDraft(harness, 'new-1');
    expect(first.spawned.start.skillPreferences).toEqual({ order: 'skills', disabledSkills: [] });

    presentation = { order: 'commands', disabledSkills: ['grill-me'] };
    harness.manager.invalidateDraftRuntime();
    expect(first.spawned.worker.sent).toContainEqual({ type: 'stop' });

    const second = await prepareCachedDraft(harness, 'new-2');
    expect(harness.workers.spawned).toHaveLength(2);
    expect(second.spawned.start).toEqual({
      sessionId: 'new-2',
      cwd: '/work/brand-new',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'commands', disabledSkills: ['grill-me'] },
    });
    expect(second.spawned.worker.sent[0]).toEqual({
      type: 'start',
      cwd: '/work/brand-new',
      sessionId: 'new-2',
      cols: 80,
      rows: 24,
      skillPreferences: { order: 'commands', disabledSkills: ['grill-me'] },
    });
  });

  it('cancels an in-flight prepareDraft and resolves empty when preferences change', async () => {
    const harness = createHarness();
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');

    const pending = harness.manager.prepareDraft('/work/brand-new');
    const spawned = harness.workers.spawned.at(-1);
    if (spawned === undefined) {
      throw new Error('draft worker did not spawn');
    }

    harness.manager.invalidateDraftRuntime();
    expect(spawned.worker.sent).toContainEqual({ type: 'stop' });
    await expect(pending).resolves.toEqual([]);
  });

  it('pushes presentation to a running Session without reloading it', async () => {
    let presentation: SkillPresentation = { order: 'skills', disabledSkills: [] };
    const harness = createHarness({ getSkillPreferences: () => presentation });
    await refreshHarness(harness);
    harness.manager.focusSession('a1');
    const alpha = harness.workers.spawned[0]?.worker;
    expect(harness.workers.spawned).toHaveLength(1);

    presentation = { order: 'commands', disabledSkills: ['grill-me'] };
    harness.manager.invalidateDraftRuntime();
    harness.manager.updateSkillPresentation(presentation);

    expect(harness.workers.spawned).toHaveLength(1);
    expect(alpha?.sent.some((message) => message.type === 'stop')).toBe(false);
    expect(alpha?.sent.filter((message) => message.type === 'start')).toHaveLength(1);
    expect(alpha?.sent.at(-1)).toEqual({
      type: 'skills-presentation',
      order: 'commands',
      disabledSkills: ['grill-me'],
    });
  });

  it('starts a fresh runtime on sendDraft after a toggle and restores when toggled back on', async () => {
    let presentation: SkillPresentation = { order: 'skills', disabledSkills: [] };
    const harness = createHarness({ getSkillPreferences: () => presentation });
    await refreshHarness(harness);
    harness.directories.add('/work/brand-new');
    const first = await prepareCachedDraft(harness, 'new-1');

    presentation = { order: 'skills', disabledSkills: ['grill-me'] };
    harness.manager.invalidateDraftRuntime();
    expect(first.spawned.worker.sent).toContainEqual({ type: 'stop' });

    const sending = harness.manager.sendDraft({
      workingDirectory: '/work/brand-new',
      prompt: 'Do it',
    });
    const second = harness.workers.spawned.at(-1);
    expect(harness.workers.spawned).toHaveLength(2);
    expect(second?.start.skillPreferences).toEqual({
      order: 'skills',
      disabledSkills: ['grill-me'],
    });
    second?.worker.emit({
      type: 'ready',
      sessionId: 'new-2',
      sessionFile: '/pi/sessions/new-2.jsonl',
    });
    await expect(sending).resolves.toEqual({ ok: true, sessionId: 'new-2' });

    presentation = { order: 'skills', disabledSkills: [] };
    harness.manager.invalidateDraftRuntime();
    const third = await prepareCachedDraft(harness, 'new-3');
    expect(third.spawned.start.skillPreferences).toEqual({ order: 'skills', disabledSkills: [] });
  });
});
