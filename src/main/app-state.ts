import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { parseWindowGeometry } from './window-geometry';
import type { WindowGeometry } from './window-geometry';

export const APP_STATE_FILENAME = 'state.json';

export interface AppState {
  readonly window?: WindowGeometry;
  readonly lastProject?: string;
}

export type StateErrorLogger = (message: string, error: unknown) => void;

export interface AppStateStore {
  readState(): AppState | null;
  getWindowGeometry(): WindowGeometry | null;
  getLastProject(): string | null;
  saveWindowGeometry(geometry: WindowGeometry): boolean;
  saveLastProject(projectPath: string): boolean;
}

function logStateError(message: string, error: unknown): void {
  console.error(`Pocockpit app state: ${message}`, error);
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function parseAppState(value: unknown): AppState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const state: { window?: WindowGeometry; lastProject?: string } = {};

  const geometry = parseWindowGeometry(record['window']);
  if (geometry !== null) {
    state.window = geometry;
  }

  const lastProject = record['lastProject'];
  if (typeof lastProject === 'string' && lastProject.length > 0) {
    state.lastProject = lastProject;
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
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    return true;
  } catch (error) {
    logError(`failed to write ${statePath}`, error);
    return false;
  }
}

export function mergeAppState(
  current: AppState | null,
  patch: { readonly window?: WindowGeometry; readonly lastProject?: string },
): AppState {
  const window = patch.window ?? current?.window;
  const lastProject = patch.lastProject ?? current?.lastProject;
  const next: { window?: WindowGeometry; lastProject?: string } = {};
  if (window !== undefined) {
    next.window = window;
  }
  if (lastProject !== undefined) {
    next.lastProject = lastProject;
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
    getLastProject() {
      return readState()?.lastProject ?? null;
    },
    saveWindowGeometry(geometry) {
      return writeAppState(statePath, mergeAppState(readState(), { window: geometry }), logError);
    },
    saveLastProject(projectPath) {
      return writeAppState(
        statePath,
        mergeAppState(readState(), { lastProject: projectPath }),
        logError,
      );
    },
  };
}
