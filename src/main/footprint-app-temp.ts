import { join, resolve } from 'node:path';

import { FOOTPRINT_REPORT_STATUS_LABEL } from '../shared/footprint';
import type { FootprintItem } from '../shared/footprint';
import {
  SPEECH_MODEL_DIRECTORY_NAME,
  SPEECH_MODEL_FILE_NAME,
  SPEECH_MODEL_ID,
} from '../shared/speech';
import type { FootprintFileSystem, FootprintPaths } from './footprint';
import { RETRO_HANDOFFS_DIR_NAME } from './retro-handoff-writer';
import {
  directorySizeExcluding,
  displayPath,
  listEntries,
  safeIsDirectory as isDirectory,
  safeIsFile as isFile,
  safeSizeOf as sizeOf,
  shellQuote,
} from './footprint-fs';

export interface FootprintSessionCounts {
  readonly total: number;
  readonly archived: number;
}

export interface FootprintAppTempOptions {
  readonly piAgentDir: string;
  readonly piBashLogDir: string;
  readonly jitiCacheDir: string;
  readonly nodeCompileCacheDir: string;
  readonly subagentsTempRoot: string;
  readonly proofDir: string;
  readonly sessionCounts?: () => FootprintSessionCounts;
  readonly runningAgentTempDirs?: () => readonly string[];
}

export interface FootprintAppTempScanOptions {
  readonly paths: FootprintPaths;
  readonly appTemp: FootprintAppTempOptions;
  readonly fileSystem: FootprintFileSystem;
}

export interface FootprintAppTempGroups {
  readonly appData: readonly FootprintItem[];
  readonly temp: readonly FootprintItem[];
}

const AGENT_TEMP_PREFIX = 'pocockpit-agent-';
const PI_BASH_LOG_PATTERN = /^pi-bash-[0-9a-f]+\.log$/u;

function sanitizeScopeSegment(value: string): string {
  const sanitized = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return sanitized.length > 0 ? sanitized : 'unknown';
}

function subagentsTempScopeId(env: NodeJS.ProcessEnv, uid: number | null): string {
  if (uid !== null) {
    return `uid-${String(uid)}`;
  }
  for (const key of ['USERNAME', 'USER', 'LOGNAME']) {
    const value = env[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return `user-${sanitizeScopeSegment(value)}`;
    }
  }
  return 'shared';
}

export function resolvePiSubagentsTempRoot(
  systemTemp: string,
  env: NodeJS.ProcessEnv = process.env,
  uid: number | null = typeof process.getuid === 'function' ? process.getuid() : null,
): string {
  const configured = env['PI_SUBAGENTS_TEMP_ROOT']?.trim() ?? '';
  if (configured.length > 0) {
    return resolve(configured);
  }
  return join(systemTemp, `pi-subagents-${subagentsTempScopeId(env, uid)}`);
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

function readSessionCounts(
  lookup: (() => FootprintSessionCounts) | undefined,
): FootprintSessionCounts {
  if (lookup === undefined) {
    return { total: 0, archived: 0 };
  }
  try {
    const counts = lookup();
    return {
      total: nonNegativeInteger(counts.total),
      archived: nonNegativeInteger(counts.archived),
    };
  } catch {
    return { total: 0, archived: 0 };
  }
}

function normalizeDirectory(path: string): string {
  const trimmed = path.trim().replace(/\/+$/u, '');
  return trimmed.length > 0 ? resolve(trimmed) : '';
}

function readReferencedAgentTempDirs(
  lookup: (() => readonly string[]) | undefined,
): ReadonlySet<string> | null {
  if (lookup === undefined) {
    return null;
  }
  try {
    const directories = lookup();
    return new Set(
      directories
        .filter((entry) => typeof entry === 'string' && entry.trim().length > 0)
        .map((entry) => normalizeDirectory(entry)),
    );
  } catch {
    return null;
  }
}

function sessionCountMeta(counts: FootprintSessionCounts): string {
  const noun = counts.total === 1 ? 'Session' : 'Sessions';
  return `${String(counts.total)} ${noun} (${String(counts.archived)} archived) kept indefinitely`;
}

function appDataItems(scan: FootprintAppTempScanOptions): readonly FootprintItem[] {
  const { paths, appTemp, fileSystem } = scan;
  const items: FootprintItem[] = [];
  // The Speech Model lives under the app config directory and is listed as its own
  // App-owned rows, so app-config excludes the whisper folder (as it excludes state.json)
  // and the whisper folder row excludes the separately listed model file.
  const speechModelDir = join(paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
  const speechModelFile = join(speechModelDir, SPEECH_MODEL_FILE_NAME);
  if (isDirectory(fileSystem, paths.appConfigDir)) {
    items.push({
      id: 'app-config',
      path: displayPath(paths.appConfigDir, paths.home),
      meta: 'App config and state directory',
      size: directorySizeExcluding(fileSystem, paths.appConfigDir, [
        paths.stateFile,
        speechModelDir,
      ]),
      status: 'info',
      statusLabel: 'App-owned',
    });
  }
  if (isFile(fileSystem, paths.stateFile)) {
    items.push({
      id: 'state-json',
      path: displayPath(paths.stateFile, paths.home),
      meta: sessionCountMeta(readSessionCounts(appTemp.sessionCounts)),
      size: sizeOf(fileSystem, paths.stateFile),
      status: 'info',
      statusLabel: 'App-owned',
    });
  }
  if (isDirectory(fileSystem, speechModelDir)) {
    items.push({
      id: 'speech-model-dir',
      path: displayPath(speechModelDir, paths.home),
      meta: 'App-owned · model folder',
      size: directorySizeExcluding(fileSystem, speechModelDir, [speechModelFile]),
      status: 'info',
      statusLabel: 'App-owned',
    });
  }
  if (isFile(fileSystem, speechModelFile)) {
    items.push({
      id: 'speech-model-file',
      path: displayPath(speechModelFile, paths.home),
      meta: `Speech Model · ${SPEECH_MODEL_ID} · App-owned`,
      size: sizeOf(fileSystem, speechModelFile),
      status: 'info',
      statusLabel: 'App-owned',
    });
  }
  const sessionsDir = join(appTemp.piAgentDir, 'sessions');
  if (isDirectory(fileSystem, sessionsDir)) {
    items.push({
      id: 'pi-sessions',
      path: displayPath(sessionsDir, paths.home),
      meta: 'Pi terminal transcripts — never pruned',
      size: sizeOf(fileSystem, sessionsDir),
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -r ${shellQuote(sessionsDir)}`,
    });
  }
  const handoffsDir = join(appTemp.piAgentDir, RETRO_HANDOFFS_DIR_NAME);
  if (isDirectory(fileSystem, handoffsDir)) {
    items.push({
      id: 'pi-handoffs',
      path: displayPath(handoffsDir, paths.home),
      meta: 'Retro Handoffs — durable user data, never pruned',
      size: sizeOf(fileSystem, handoffsDir),
      status: 'info',
      statusLabel: 'App-owned',
    });
  }
  return items;
}

function agentTempItems(scan: FootprintAppTempScanOptions): {
  readonly live: readonly FootprintItem[];
  readonly stale: readonly FootprintItem[];
} {
  const { paths, appTemp, fileSystem } = scan;
  const referenced = readReferencedAgentTempDirs(appTemp.runningAgentTempDirs);
  const live: FootprintItem[] = [];
  const stale: FootprintItem[] = [];
  const names = listEntries(fileSystem, paths.systemTemp)
    .filter((name) => name.startsWith(AGENT_TEMP_PREFIX))
    .sort();
  for (const name of names) {
    const directory = join(paths.systemTemp, name);
    if (!isDirectory(fileSystem, directory)) {
      continue;
    }
    const base = {
      id: `tmp-agent-${name.slice(AGENT_TEMP_PREFIX.length)}`,
      path: displayPath(directory, paths.home),
      size: sizeOf(fileSystem, directory),
    };
    if (referenced === null) {
      live.push({
        ...base,
        meta: 'Agent temp dir — reference state unknown',
        status: 'info',
        statusLabel: 'Kept',
      });
    } else if (referenced.has(normalizeDirectory(directory))) {
      live.push({
        ...base,
        meta: 'Live — referenced by a Running Session',
        status: 'info',
        statusLabel: 'Live',
      });
    } else {
      stale.push({
        ...base,
        meta: 'Stale — not referenced by any Running Session',
        status: 'safe',
        statusLabel: 'Stale',
      });
    }
  }
  stale.sort((left, right) => {
    if (left.size !== right.size) {
      return right.size - left.size;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return { live, stale };
}

function reportTempItems(scan: FootprintAppTempScanOptions): readonly FootprintItem[] {
  const { paths, appTemp, fileSystem } = scan;
  const items: FootprintItem[] = [];
  if (isDirectory(fileSystem, appTemp.subagentsTempRoot)) {
    items.push({
      id: 'tmp-subagents',
      path: displayPath(appTemp.subagentsTempRoot, paths.home),
      meta: 'Subagent runs',
      size: sizeOf(fileSystem, appTemp.subagentsTempRoot),
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -rf ${shellQuote(appTemp.subagentsTempRoot)}`,
    });
  }
  if (isDirectory(fileSystem, appTemp.jitiCacheDir)) {
    items.push({
      id: 'tmp-jiti',
      path: displayPath(appTemp.jitiCacheDir, paths.home),
      meta: 'Transient module cache',
      size: sizeOf(fileSystem, appTemp.jitiCacheDir),
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -rf ${shellQuote(appTemp.jitiCacheDir)}`,
    });
  }
  if (isDirectory(fileSystem, appTemp.nodeCompileCacheDir)) {
    items.push({
      id: 'tmp-node-cache',
      path: displayPath(appTemp.nodeCompileCacheDir, paths.home),
      meta: 'Node compile cache',
      size: sizeOf(fileSystem, appTemp.nodeCompileCacheDir),
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -rf ${shellQuote(appTemp.nodeCompileCacheDir)}`,
    });
  }
  const bashLogs = listEntries(fileSystem, appTemp.piBashLogDir)
    .filter((name) => PI_BASH_LOG_PATTERN.test(name))
    .map((name) => join(appTemp.piBashLogDir, name))
    .filter((path) => isFile(fileSystem, path));
  if (bashLogs.length > 0) {
    const bytes = bashLogs.reduce((total, path) => total + sizeOf(fileSystem, path), 0);
    items.push({
      id: 'pi-bash-logs',
      path: `${displayPath(appTemp.piBashLogDir, paths.home)}/pi-bash-*.log`,
      meta: 'Pi bash logs',
      size: bytes,
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -f ${shellQuote(join(appTemp.piBashLogDir, 'pi-bash-'))}*.log`,
    });
  }
  if (isDirectory(fileSystem, appTemp.proofDir)) {
    const entries = listEntries(fileSystem, appTemp.proofDir).sort();
    for (const name of entries) {
      const target = join(appTemp.proofDir, name);
      const directory = isDirectory(fileSystem, target);
      const file = !directory && isFile(fileSystem, target);
      if (!directory && !file) {
        continue;
      }
      items.push({
        id: `loose-proof-${name}`,
        path: displayPath(target, paths.home),
        meta: directory ? 'Loose proof files' : 'Loose proof file',
        size: sizeOf(fileSystem, target),
        status: 'report',
        statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
        command: `rm -r ${shellQuote(target)}`,
      });
    }
  }
  return items;
}

export function scanAppTempGroups(scan: FootprintAppTempScanOptions): FootprintAppTempGroups {
  const { live, stale } = agentTempItems(scan);
  return {
    appData: appDataItems(scan),
    temp: [...live, ...stale, ...reportTempItems(scan)],
  };
}
