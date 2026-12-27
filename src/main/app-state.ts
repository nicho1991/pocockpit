import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { parseAttachmentsState } from '../shared/attachment-store';
import type { AttachmentsState } from '../shared/attachment-store';
import { parseWindowGeometry } from './window-geometry';
import type { WindowGeometry } from './window-geometry';

export const APP_STATE_FILENAME = 'state.json';

let tempFileCounter = 0;

export interface RememberedSession {
  readonly id: string;
  readonly path: string;
  readonly project: string;
  readonly archived: boolean;
}

export interface CatalogState {
  readonly sessions: readonly RememberedSession[];
  readonly focusedSessionId?: string;
  readonly selectedProject?: string;
}

export interface AppState {
  readonly window?: WindowGeometry;
  readonly catalog?: CatalogState;
  readonly attachments?: AttachmentsState;
}

export type StateErrorLogger = (message: string, error: unknown) => void;

export interface AppStateStore {
  readState(): AppState | null;
  getWindowGeometry(): WindowGeometry | null;
  getCatalog(): CatalogState | null;
  getAttachments(): AttachmentsState | null;
  saveWindowGeometry(geometry: WindowGeometry): boolean;
  saveCatalog(catalog: CatalogState): boolean;
  saveAttachments(attachments: AttachmentsState): boolean;
}

function logStateError(message: string, error: unknown): void {
  console.error(`Pocockpit app state: ${message}`, error);
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseRememberedSession(value: unknown): RememberedSession | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const id = record['id'];
  const filePath = record['path'];
  const project = record['project'];
  const archived = record['archived'];
  if (
    !isNonEmptyString(id) ||
    !isNonEmptyString(filePath) ||
    !isNonEmptyString(project) ||
    typeof archived !== 'boolean'
  ) {
    return null;
  }
  return { id, path: filePath, project, archived };
}

export function parseCatalogState(value: unknown): CatalogState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawSessions = record['sessions'];
  if (!Array.isArray(rawSessions)) {
    return null;
  }
  const sessions: RememberedSession[] = [];
  for (const entry of rawSessions) {
    const parsed = parseRememberedSession(entry);
    if (parsed !== null) {
      sessions.push(parsed);
    }
  }
  const catalog: {
    sessions: RememberedSession[];
    focusedSessionId?: string;
    selectedProject?: string;
  } = { sessions };
  if (isNonEmptyString(record['focusedSessionId'])) {
    catalog.focusedSessionId = record['focusedSessionId'];
  }
  if (isNonEmptyString(record['selectedProject'])) {
    catalog.selectedProject = record['selectedProject'];
  }
  return catalog;
}

export function parseAppState(value: unknown): AppState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const state: {
    window?: WindowGeometry;
    catalog?: CatalogState;
    attachments?: AttachmentsState;
  } = {};

  const geometry = parseWindowGeometry(record['window']);
  if (geometry !== null) {
    state.window = geometry;
  }

  const parsedCatalog = parseCatalogState(record['catalog']);
  if (parsedCatalog !== null) {
    state.catalog = parsedCatalog;
  }

  const parsedAttachments = parseAttachmentsState(record['attachments']);
  if (parsedAttachments !== null) {
    state.attachments = parsedAttachments;
  }

  return state;
}

export function readAppState(
  statePath: string,
  logError: StateErrorLogger = logStateError,
): AppState | null {
  let raw: string;
  try {
    raw = readFileSync(statePath, 'utf8');
  } catch (error) {
    if (!isNotFoundError(error)) {
      logError(`failed to read ${statePath}`, error);
    }
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    logError(`failed to parse ${statePath}`, error);
    return null;
  }

  const state = parseAppState(parsed);
  if (state === null) {
    logError(`unexpected state shape in ${statePath}`, parsed);
  }
  return state;
}

export function writeAppState(
  statePath: string,
  state: AppState,
  logError: StateErrorLogger = logStateError,
): boolean {
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    tempFileCounter += 1;
    const tempPath = join(
      dirname(statePath),
      `.${String(process.pid)}-${String(tempFileCounter)}.tmp`,
    );
    try {
      writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      renameSync(tempPath, statePath);
    } catch (error) {
      rmSync(tempPath, { force: true });
      throw error;
    }
    return true;
  } catch (error) {
    logError(`failed to write ${statePath}`, error);
    return false;
  }
}

export function mergeAppState(
  current: AppState | null,
  patch: {
    readonly window?: WindowGeometry;
    readonly catalog?: CatalogState;
    readonly attachments?: AttachmentsState;
  },
): AppState {
  const window = patch.window ?? current?.window;
  const catalog = patch.catalog ?? current?.catalog;
  const attachments = patch.attachments ?? current?.attachments;
  const next: {
    window?: WindowGeometry;
    catalog?: CatalogState;
    attachments?: AttachmentsState;
  } = {};
  if (window !== undefined) {
    next.window = window;
  }
  if (catalog !== undefined) {
    next.catalog = catalog;
  }
  if (attachments !== undefined) {
    next.attachments = attachments;
  }
  return next;
}

export function createStateStore(
  statePath: string,
  logError: StateErrorLogger = logStateError,
): AppStateStore {
  const readState = (): AppState | null => readAppState(statePath, logError);

  return {
    readState,
    getWindowGeometry() {
      return readState()?.window ?? null;
    },
    getCatalog() {
      return readState()?.catalog ?? null;
    },
    getAttachments() {
      return readState()?.attachments ?? null;
    },
    saveWindowGeometry(geometry) {
      return writeAppState(statePath, mergeAppState(readState(), { window: geometry }), logError);
    },
    saveCatalog(catalog) {
      return writeAppState(statePath, mergeAppState(readState(), { catalog }), logError);
    },
    saveAttachments(attachments) {
      return writeAppState(statePath, mergeAppState(readState(), { attachments }), logError);
    },
  };
}
