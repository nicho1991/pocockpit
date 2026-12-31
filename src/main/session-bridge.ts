import type { BrowserWindow, IpcMain } from 'electron';

import {
  IPC_CHANNELS,
  isProjectSelection,
  isSessionIdentifier,
  parseArchiveProjectRequest,
  parseChooseWorkingDirectoryRequest,
  parseCreateProjectDetailsRequest,
  parseCreateProjectRequest,
  parseDeleteProjectRequest,
  parseInspectProjectDirectoryRequest,
  parseMoveSessionRequest,
  parseProjectReposRequest,
  parseRemoveQueuedMessage,
  parseRenameProjectRequest,
  parseSaveProjectNoteRequest,
  parseSessionRenameRequest,
  parseSessionTerminalInput,
  parseSessionTerminalSize,
  parseSetProjectDirectoryRequest,
  parseSuggestedProjectBranchRequest,
  parseUnarchiveProjectRequest,
} from '../shared/bridge';
import type { OpenArtifactResult } from '../shared/bridge';
import { isFromWindow, sendToWindow } from './ipc-window';
import type { SessionManager } from './session-manager';
import type { SessionCatalog } from './session-store';

export interface SessionBridgeController {
  notifyCatalogChanged(): void;
}

export interface SessionBridgeOptions {
  readonly pickProjectDirectory?: (
    window: BrowserWindow,
    defaultPath?: string,
  ) => Promise<string | null>;
  readonly openExternal?: (url: string) => Promise<void> | void;
}

function isSafeExternalUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function registerSessionBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  manager: SessionManager,
  options: SessionBridgeOptions = {},
): SessionBridgeController {
  manager.onCatalogChanged((catalog: SessionCatalog) => {
    sendToWindow(getWindow(), IPC_CHANNELS.catalogChanged, catalog);
  });
  manager.onTerminalOutput((event) => {
    sendToWindow(getWindow(), IPC_CHANNELS.terminalOutput, event);
  });

  ipc.handle(IPC_CHANNELS.catalogGet, (event) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    return manager.snapshot();
  });

  ipc.on(IPC_CHANNELS.catalogFocusSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    manager.focusSession(payload);
  });

  ipc.on(IPC_CHANNELS.catalogSelectProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isProjectSelection(payload)) {
      return;
    }
    manager.selectProject(payload);
  });

  ipc.handle(IPC_CHANNELS.catalogCreateProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const details = parseCreateProjectDetailsRequest(payload);
    if (details !== null) {
      return manager.createProjectWithDetails(details);
    }
    const parsed = parseCreateProjectRequest(payload);
    if (parsed === null) {
      return null;
    }
    return manager.createProject(parsed.name);
  });

  ipc.handle(IPC_CHANNELS.catalogSuggestProjectBranch, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const parsed = parseSuggestedProjectBranchRequest(payload);
    if (parsed === null) {
      return null;
    }
    return manager.suggestProjectBranch(parsed.directory ?? null);
  });

  ipc.handle(IPC_CHANNELS.catalogInspectProjectDirectory, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return { ok: false, error: 'Choose an existing directory.' };
    }
    const parsed = parseInspectProjectDirectoryRequest(payload);
    if (parsed === null) {
      return { ok: false, error: 'Choose an existing directory.' };
    }
    return manager.inspectProjectDirectory(parsed.directory ?? null);
  });

  ipc.handle(IPC_CHANNELS.catalogChooseProjectDirectory, async (event, payload: unknown) => {
    const window = getWindow();
    if (!isFromWindow(event.sender, window) || window === null) {
      return null;
    }
    const parsed = parseChooseWorkingDirectoryRequest(payload);
    const pick = options.pickProjectDirectory;
    if (parsed === null || pick === undefined) {
      return null;
    }
    const chosen = await pick(window, parsed.defaultPath ?? undefined);
    if (chosen === null) {
      return null;
    }
    const inspection = manager.inspectProjectDirectory(chosen);
    return inspection;
  });

  ipc.handle(IPC_CHANNELS.catalogSetProjectDirectory, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const parsed = parseSetProjectDirectoryRequest(payload);
    if (parsed === null) {
      return null;
    }
    return manager.setProjectDirectory(parsed.projectId, parsed.directory);
  });

  ipc.handle(IPC_CHANNELS.catalogProjectRepos, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    const parsed = parseProjectReposRequest(payload);
    if (parsed === null) {
      return null;
    }
    return manager.getProjectRepos(parsed.projectId);
  });

  ipc.handle(IPC_CHANNELS.projectOpenLink, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return { ok: false, error: 'Invalid link.' } satisfies OpenArtifactResult;
    }
    if (
      typeof payload !== 'string' ||
      !isSafeExternalUrl(payload) ||
      options.openExternal === undefined
    ) {
      return { ok: false, error: 'Invalid link.' } satisfies OpenArtifactResult;
    }
    try {
      await options.openExternal(payload);
      return { ok: true } satisfies OpenArtifactResult;
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Invalid link.',
      } satisfies OpenArtifactResult;
    }
  });

  ipc.handle(IPC_CHANNELS.catalogRenameProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseRenameProjectRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.renameProject(parsed.projectId, parsed.name);
  });

  ipc.handle(IPC_CHANNELS.catalogArchiveProject, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseArchiveProjectRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.archiveProject(parsed.projectId);
  });

  ipc.handle(IPC_CHANNELS.catalogUnarchiveProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseUnarchiveProjectRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.unarchiveProject(parsed.projectId);
  });

  ipc.handle(IPC_CHANNELS.catalogDeleteProject, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseDeleteProjectRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.deleteProject(parsed.projectId);
  });

  ipc.handle(IPC_CHANNELS.catalogSaveProjectNote, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseSaveProjectNoteRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.saveProjectNote(parsed.projectId, parsed.notes);
  });

  ipc.handle(IPC_CHANNELS.catalogMoveSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseMoveSessionRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.moveSession(parsed.sessionId, parsed.projectId);
  });

  ipc.on(IPC_CHANNELS.catalogArchiveSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    void manager.archiveSession(payload);
  });

  ipc.on(IPC_CHANNELS.catalogUnarchiveSession, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow()) || !isSessionIdentifier(payload)) {
      return;
    }
    manager.unarchiveSession(payload);
  });

  ipc.handle(IPC_CHANNELS.catalogRenameSession, async (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return false;
    }
    const parsed = parseSessionRenameRequest(payload);
    if (parsed === null) {
      return false;
    }
    return manager.renameSession(parsed.sessionId, parsed.title);
  });

  ipc.on(IPC_CHANNELS.catalogRemoveQueuedMessage, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseRemoveQueuedMessage(payload);
    if (parsed === null) {
      return;
    }
    manager.removeQueuedMessage(parsed.sessionId, {
      kind: parsed.kind,
      index: parsed.index,
      text: parsed.text,
    });
  });

  ipc.on(IPC_CHANNELS.terminalReady, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalSize(payload);
    if (parsed !== null) {
      manager.handleTerminalReady(parsed.sessionId, parsed.size);
    }
  });

  ipc.on(IPC_CHANNELS.terminalResize, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalSize(payload);
    if (parsed !== null) {
      manager.handleTerminalResize(parsed.sessionId, parsed.size);
    }
  });

  ipc.on(IPC_CHANNELS.terminalInput, (event, payload: unknown) => {
    if (!isFromWindow(event.sender, getWindow())) {
      return;
    }
    const parsed = parseSessionTerminalInput(payload);
    if (parsed !== null) {
      manager.handleTerminalInput(parsed.sessionId, parsed.data);
    }
  });

  return {
    notifyCatalogChanged(): void {
      sendToWindow(getWindow(), IPC_CHANNELS.catalogChanged, manager.snapshot());
    },
  };
}
