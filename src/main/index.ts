import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { APP_CONFIG } from '../shared/app-config';
import { APP_STATE_FILENAME, createStateStore } from './app-state';
import { registerArtifactBridge } from './artifact-bridge';
import { createAttachmentStore } from './attachment-store';
import { registerClipboardBridge } from './clipboard';
import { registerConversationBridge } from './conversation-bridge';
import { createConversationStore } from './conversation-store';
import { registerDraftBridge } from './draft-bridge';
import { showMessageBoxForWindow, showOpenDialogForWindow } from './dialogs';
import { createFootprintScanner } from './footprint';
import { resolvePiSubagentsTempRoot } from './footprint-app-temp';
import { registerFootprintBridge } from './footprint-bridge';
import { createWorkingDirectoryPicker } from './project-picker';
import { runCommand } from './project-repos';
import { registerQuestionnaireBridge } from './questionnaire-bridge';
import { createQuestionnaireStore } from './questionnaire-store';
import { registerRetroBridge } from './retro-bridge';
import { createRetroStore } from './retro-store';
import {
  createRetroHandoffWriter,
  resolvePiAgentDir,
  resolveRetroHandoffsDir,
} from './retro-handoff-writer';
import { discoverPiSessions } from './session-discovery';
import { createSessionManager } from './session-manager';
import type { SessionManager } from './session-manager';
import { registerSandboxBridge } from './sandbox-bridge';
import { createSandboxObserver, runPodman } from './sandbox-observation';
import { createSandboxCoordinator, resolveSandboxHarnessPath } from './sandbox-start';
import type { SandboxStartSession } from './sandbox-start';
import { registerSessionBridge } from './session-bridge';
import { createSessionStore } from './session-store';
import { createUtilityProcessWorkerFactory } from './session-worker-host';
import { createSkillsCatalogService } from './skill-catalog';
import { createNodeSkillInvocationFs, createSkillInvocationIndex } from './skill-invocation-index';
import type { SkillInvocationIndex } from './skill-invocation-index';
import { registerSkillsBridge } from './skills-bridge';
import { normalizeSkillPath } from '../shared/skill-invocations';
import { normalizeSkillPresentation } from '../shared/skills';
import { registerShutdownHook, runShutdownHooksBounded } from './shutdown';
import { registerThemeBridge } from './theme';
import { createMainWindow } from './window';
import { registerWindowControls } from './window-controls';
import { EMPTY_SANDBOX_SNAPSHOT, resolveSandboxEnvironment } from '../shared/sandbox';
import { workerSandboxSnapshotFor } from '../shared/sandbox-agent';
import type { SandboxObserver } from './sandbox-observation';

app.setName(APP_CONFIG.productName);
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_CONFIG.appId);
}
if (process.platform === 'linux') {
  app.setDesktopName(APP_CONFIG.desktopName);
}

// Pin userData to the desktop id; Electron would otherwise derive it from the capitalised app name.
const userDataDir = join(app.getPath('appData'), APP_CONFIG.desktopId);
mkdirSync(userDataDir, { recursive: true });
app.setPath('userData', userDataDir);

let mainWindow: BrowserWindow | null = null;
let sessionManager: SessionManager | null = null;
let shuttingDown = false;
let readyToQuit = false;
let quitConfirmed = false;

async function shutdownAndQuit(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  await runShutdownHooksBounded();
  readyToQuit = true;
  app.quit();
}

async function requestShutdown(): Promise<void> {
  if (shuttingDown) {
    return;
  }
  const manager = sessionManager;
  if (!quitConfirmed && manager?.hasGeneratingSessions() === true) {
    const options = {
      type: 'question' as const,
      buttons: ['Cancel', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      message: 'A Session is still generating a reply.',
      detail: 'Quitting will stop all Running Sessions.',
    };
    const result = await showMessageBoxForWindow(mainWindow, options);
    if (result.response !== 1) {
      return;
    }
    quitConfirmed = true;
  }
  await shutdownAndQuit();
}

function focusMainWindow(): void {
  if (mainWindow === null) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    const home = homedir();
    const piAgentDir = resolvePiAgentDir();
    const statePath = join(app.getPath('userData'), APP_STATE_FILENAME);
    const stateStore = createStateStore(statePath);
    const attachments = createAttachmentStore({ appState: stateStore });
    const questionnaires = createQuestionnaireStore({ appState: stateStore });
    const conversations = createConversationStore({ appState: stateStore, questionnaires });
    const retros = createRetroStore({ appState: stateStore });
    const retroHandoffWriter = createRetroHandoffWriter({
      handoffsDir: resolveRetroHandoffsDir(),
    });
    const sessionStore = createSessionStore({
      appState: stateStore,
      discover: discoverPiSessions,
    });
    let notifySkillsChanged: () => void = () => undefined;
    let skillInvocationIndex: SkillInvocationIndex | null = null;
    const skillsCatalog = createSkillsCatalogService({
      appState: stateStore,
      agentDir: piAgentDir,
      getProjectDirectories: () => stateStore.getCatalog()?.projects ?? [],
      getCounts: () => (skillInvocationIndex === null ? {} : skillInvocationIndex.ensureCounts()),
    });
    const invocationIndex = createSkillInvocationIndex({
      appState: stateStore,
      getCatalogSessions: () => stateStore.getCatalog()?.sessions ?? [],
      getKnownSkillPaths: () => {
        const paths = new Map<string, string>();
        for (const skill of skillsCatalog.getKnownSkills()) {
          if (skill.filePath.trim().length > 0) {
            paths.set(normalizeSkillPath(skill.filePath), skill.name);
          }
        }
        return paths;
      },
      fs: createNodeSkillInvocationFs(join(piAgentDir, 'sessions')),
      onCountsChanged: () => {
        notifySkillsChanged();
      },
    });
    skillInvocationIndex = invocationIndex;
    const harnessPath = (): string | null =>
      resolveSandboxHarnessPath([
        join(app.getAppPath(), 'tools/kde-sandbox/kde-harness'),
        join(process.cwd(), 'tools/kde-sandbox/kde-harness'),
        join(process.resourcesPath, 'tools/kde-sandbox/kde-harness'),
      ]);
    const sandboxEnvironment = resolveSandboxEnvironment(process.env, home);
    let sandboxObserver: SandboxObserver | null = null;
    const manager = createSessionManager({
      store: sessionStore,
      attachments,
      questionnaires,
      conversations,
      retros,
      retroHandoffWriter,
      spawnWorker: createUtilityProcessWorkerFactory(),
      sandboxSnapshotFor: (sessionId) =>
        workerSandboxSnapshotFor(
          sandboxObserver?.getSnapshot() ?? EMPTY_SANDBOX_SNAPSHOT,
          sessionId,
          { path: harnessPath(), environment: sandboxEnvironment },
        ),
      confirmArchive: async ({ title }) => {
        const options = {
          type: 'question' as const,
          buttons: ['Cancel', 'Archive'],
          defaultId: 0,
          cancelId: 0,
          message: `Archive "${title}"?`,
          detail:
            'This Session is still generating a reply. Archiving will stop it; its pi transcript stays on disk.',
        };
        const result = await showMessageBoxForWindow(mainWindow, options);
        return result.response === 1;
      },
      confirmArchiveProject: async ({ name, generatingCount }) => {
        const detail =
          generatingCount === 1
            ? '1 Session in this Project is still generating. Archiving will stop it; its pi transcripts stay on disk.'
            : `${String(generatingCount)} Sessions in this Project are still generating. Archiving will stop them; their pi transcripts stay on disk.`;
        const options = {
          type: 'question' as const,
          buttons: ['Cancel', 'Archive'],
          defaultId: 0,
          cancelId: 0,
          message: `Archive "${name}"?`,
          detail,
        };
        const result = await showMessageBoxForWindow(mainWindow, options);
        return result.response === 1;
      },
      promoteDraftSandbox: (draftId, sessionId) =>
        sandboxCoordinator.promoteDraftSandbox(draftId, sessionId),
      onTranscriptActivity: (sessionId, sessionFile) => {
        invocationIndex.notifyTranscriptAppended(sessionId, sessionFile);
      },
      getSkillPreferences: () => normalizeSkillPresentation(stateStore.getSkillPreferences()),
    });
    sessionManager = manager;
    const workingDirectoryPicker = createWorkingDirectoryPicker((window, options) =>
      showOpenDialogForWindow(window, options),
    );
    const catalogBridge = registerSessionBridge(ipcMain, () => mainWindow, manager, {
      pickProjectDirectory: (window, defaultPath) =>
        workingDirectoryPicker(window, defaultPath ?? null),
      openExternal: (url) => shell.openExternal(url),
    });
    const questionnaireBridge = registerQuestionnaireBridge(ipcMain, () => mainWindow, manager);
    const conversationBridge = registerConversationBridge(ipcMain, () => mainWindow, manager);
    const retroBridge = registerRetroBridge(ipcMain, () => mainWindow, manager);
    registerArtifactBridge(ipcMain, () => mainWindow, manager, {
      openExternal: (url) => shell.openExternal(url),
      openPath: (target) => shell.openPath(target),
    });
    const sessionInfo = (sessionId: string): SandboxStartSession | null => {
      const session = manager.snapshot().sessions.find((entry) => entry.id === sessionId);
      if (session === undefined) {
        return null;
      }
      return {
        id: session.id,
        title: session.title,
        workingDirectory: session.workingDirectory,
        running: session.running === true,
      };
    };
    const sandboxCoordinator = createSandboxCoordinator({
      attachmentStore: attachments,
      sessions: sessionInfo,
      currentSnapshot: () => sandboxObserver?.getSnapshot() ?? EMPTY_SANDBOX_SNAPSHOT,
      refreshInventory: async () => {
        if (sandboxObserver === null) {
          return EMPTY_SANDBOX_SNAPSHOT;
        }
        return sandboxObserver.refresh();
      },
      notifyChanged: () => {
        sandboxObserver?.notify();
      },
      harnessPath,
    });
    const observer = createSandboxObserver({
      attachments: () => sandboxCoordinator.attachments(),
      operations: (inventory) => sandboxCoordinator.operations(inventory),
      draftSandboxes: () => sandboxCoordinator.draftSandboxes(),
      harnessAvailable: () => harnessPath() !== null,
    });
    sandboxObserver = observer;
    const sandboxBridge = registerSandboxBridge(
      ipcMain,
      () => mainWindow,
      observer,
      sandboxCoordinator,
    );
    observer.onChange(() => {
      manager.refreshSandboxSnapshots();
    });
    observer.start();
    const runtimeDir = process.env['XDG_RUNTIME_DIR']?.trim() ?? '';
    const runtimeSnapshotDir =
      runtimeDir.length > 0
        ? join(runtimeDir, 'pocockpit-sandbox-snapshots')
        : join(home, '.cache', 'pocockpit', 'pocockpit-sandbox-snapshots');
    const systemTemp = tmpdir();
    const footprintScanner = createFootprintScanner({
      paths: {
        appConfigDir: userDataDir,
        stateFile: statePath,
        home,
        systemTemp,
        sandboxCacheDir: join(sandboxEnvironment.HOME, '.cache', 'kde-sandbox'),
        runtimeSnapshotDir,
        projectDirectories: () => {
          const catalog = stateStore.getCatalog();
          if (catalog === null) {
            return [];
          }
          const directories = catalog.projects
            .map((project) => project.directory)
            .filter((directory): directory is string => directory !== null);
          return [...new Set(directories)];
        },
      },
      runPodman,
      runGit: runCommand,
      projectCatalog: () => {
        const catalog = stateStore.getCatalog();
        if (catalog === null) {
          return [];
        }
        return catalog.projects.map((project) => ({
          directory: project.directory,
          branch: project.branch,
          archived: project.archived,
        }));
      },
      sandboxEnvironment,
      liveSandboxNames: () => {
        const snapshot = observer.getSnapshot();
        return [
          ...snapshot.inventory.sandboxes
            .filter((sandbox) => sandbox.state !== 'stopped')
            .map((sandbox) => sandbox.name),
          ...snapshot.draftSandboxes
            .filter((draft) => draft.state !== 'failed')
            .map((draft) => draft.sandboxName),
        ];
      },
      sandboxAttachmentNames: () =>
        Object.values(attachments.getAttachments().sessions)
          .map((entry) => entry.sandboxName)
          .filter((name): name is string => name !== undefined),
      appTemp: {
        piAgentDir,
        piBashLogDir: systemTemp,
        jitiCacheDir: join(systemTemp, 'jiti'),
        nodeCompileCacheDir: join(systemTemp, 'node-compile-cache'),
        subagentsTempRoot: resolvePiSubagentsTempRoot(systemTemp),
        proofDir: join(home, 'workspace', 'proof'),
        sessionCounts: () => {
          const catalog = manager.snapshot();
          const archivedProjectIds = new Set(
            catalog.projects.filter((project) => project.archived).map((project) => project.id),
          );
          const archived = catalog.sessions.filter(
            (session) =>
              session.archived ||
              (session.projectId !== null && archivedProjectIds.has(session.projectId)),
          ).length;
          return { total: catalog.sessions.length, archived };
        },
        runningAgentTempDirs: () => manager.runningAgentTempDirs(),
      },
    });
    const footprintBridge = registerFootprintBridge(ipcMain, () => mainWindow, footprintScanner);
    void sandboxCoordinator.reconcileStaleSandboxes().catch((error: unknown) => {
      console.error('[pocockpit] failed to reconcile stale Sandboxes:', error);
    });
    manager.onCatalogChanged(() => {
      observer.notify();
      invocationIndex.notifyCatalogChanged();
    });
    registerDraftBridge(ipcMain, () => mainWindow, manager, {
      pickWorkingDirectory: workingDirectoryPicker,
      draftSandboxes: {
        start: (request) => sandboxCoordinator.startDraftSandbox(request),
        retry: (draftId) => sandboxCoordinator.retryDraftSandbox(draftId),
        drop: (draftId) => sandboxCoordinator.dropDraftSandbox(draftId),
      },
    });
    const themeBridge = registerThemeBridge(ipcMain, () => mainWindow, {
      onThemeChanged: (mode) => {
        manager.notifyThemeChanged(mode);
      },
    });
    const skillsBridge = registerSkillsBridge(ipcMain, () => mainWindow, skillsCatalog, {
      invalidateDraftRuntime: () => {
        manager.invalidateDraftRuntime();
      },
      pushPresentation: (preferences) => {
        manager.updateSkillPresentation({
          order: preferences.order,
          disabledSkills: preferences.disabledSkills,
        });
      },
    });
    notifySkillsChanged = () => {
      void skillsBridge.notifyChanged();
    };
    registerShutdownHook(async () => {
      await Promise.all([manager.shutdown(), sandboxCoordinator.stopOwnedSandboxes()]);
      await attachments.flush();
    });
    registerShutdownHook(() => {
      questionnaireBridge.dispose();
      conversationBridge.dispose();
      retroBridge.dispose();
      themeBridge.dispose();
      footprintBridge.dispose();
      skillsBridge.dispose();
      invocationIndex.dispose();
      sandboxCoordinator.dispose();
      sandboxBridge.dispose();
      observer.dispose();
    });
    registerClipboardBridge(ipcMain, () => mainWindow);
    registerWindowControls(ipcMain, () => mainWindow);

    const window = createMainWindow({ store: stateStore });
    mainWindow = window;
    window.on('close', (event) => {
      if (readyToQuit) {
        return;
      }
      event.preventDefault();
      void requestShutdown();
    });
    window.on('closed', () => {
      mainWindow = null;
    });

    void sessionStore.refresh().then(
      () => {
        catalogBridge.notifyCatalogChanged();
      },
      (error: unknown) => {
        console.error('[pocockpit] failed to refresh the Session catalog:', error);
      },
    );
  });

  app.on('before-quit', (event) => {
    if (readyToQuit) {
      return;
    }
    event.preventDefault();
    void requestShutdown();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
