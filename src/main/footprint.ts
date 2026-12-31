import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { SANDBOX_NAME_PATTERN } from '../shared/attachment-store';
import { FOOTPRINT_GROUPS, FOOTPRINT_REPORT_STATUS_LABEL } from '../shared/footprint';
import type {
  FootprintGroup,
  FootprintGroupId,
  FootprintItem,
  FootprintReport,
  FootprintScanResult,
} from '../shared/footprint';
import { resolveSandboxEnvironment } from '../shared/sandbox';
import type { SandboxEnvironment } from '../shared/sandbox';
import { errorMessage } from './error-message';
import { scanAppTempGroups } from './footprint-app-temp';
import type { FootprintAppTempOptions } from './footprint-app-temp';
import { scanFootprintRepos } from './footprint-repos';
import type { FootprintProject } from './footprint-repos';
import { runCommand } from './project-repos';
import type { CommandRunner } from './project-repos';
import { runPodman } from './sandbox-observation';
import type { PodmanRunner } from './sandbox-observation';

export interface FootprintPaths {
  readonly appConfigDir: string;
  readonly stateFile: string;
  readonly home: string;
  readonly systemTemp: string;
  readonly sandboxCacheDir: string;
  readonly runtimeSnapshotDir: string;
  readonly projectDirectories: () => readonly string[];
}

export interface FootprintFileSystem {
  readonly listDirectory: (path: string) => readonly string[];
  readonly isDirectory: (path: string) => boolean;
  readonly isFile: (path: string) => boolean;
  readonly sizeOf: (path: string) => number;
}

export interface FootprintRunningSession {
  readonly id: string;
  readonly workingDirectory: string;
}

export interface FootprintScannerOptions {
  readonly paths: FootprintPaths;
  readonly fileSystem?: FootprintFileSystem;
  readonly runPodman?: PodmanRunner;
  readonly runGit?: CommandRunner;
  readonly projectCatalog?: () => readonly FootprintProject[];
  readonly sandboxEnvironment?: SandboxEnvironment;
  readonly liveSandboxNames?: () => readonly string[];
  readonly sandboxAttachmentNames?: () => readonly string[];
  readonly runningSessions?: () => readonly FootprintRunningSession[];
  readonly appTemp?: FootprintAppTempOptions;
  readonly now?: () => string;
}

export interface FootprintScanner {
  scan(): Promise<FootprintScanResult>;
}

const SANDBOX_IMAGE = 'localhost/kde-sandbox:43';
const PODMAN_IMAGE_COMMAND = `podman rmi ${SANDBOX_IMAGE}`;
const PODMAN_CONTAINERS_COMMAND = `podman ps -a --filter ancestor=${SANDBOX_IMAGE} -q | xargs -r podman rm`;

function defaultSizeOf(path: string): number {
  let stats;
  try {
    stats = lstatSync(path);
  } catch {
    return 0;
  }
  if (stats.isDirectory()) {
    let total = 0;
    for (const entry of defaultListDirectory(path)) {
      total += defaultSizeOf(join(path, entry));
    }
    return total;
  }
  return stats.size;
}

function defaultListDirectory(path: string): readonly string[] {
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

function defaultFileSystem(): FootprintFileSystem {
  return {
    listDirectory: defaultListDirectory,
    isDirectory(path) {
      try {
        return lstatSync(path).isDirectory();
      } catch {
        return false;
      }
    },
    isFile(path) {
      try {
        return lstatSync(path).isFile();
      } catch {
        return false;
      }
    },
    sizeOf: defaultSizeOf,
  };
}

function displayPath(path: string, home: string): string {
  const normalizedHome = home.replace(/\/+$/u, '');
  if (normalizedHome.length === 0) {
    return path;
  }
  if (path === normalizedHome) {
    return '~';
  }
  return path.startsWith(`${normalizedHome}/`) ? `~${path.slice(normalizedHome.length)}` : path;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/gu, `'\\''`)}'`;
}

function parseByteCount(value: string): number {
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) {
    return 0;
  }
  return Number.parseInt(trimmed, 10);
}

function lookupNames(lookup: (() => readonly string[]) | undefined): readonly string[] | null {
  if (lookup === undefined) {
    return [];
  }
  try {
    const names = lookup();
    return names.filter((name) => typeof name === 'string' && name.length > 0);
  } catch {
    return null;
  }
}

function isStoppedContainerState(state: string): boolean {
  return state === 'exited' || state === 'stopped' || state === 'created';
}

interface PodmanImageState {
  readonly size: number;
}

interface PodmanContainersState {
  readonly count: number;
  readonly bytes: number;
}

interface PodmanSandboxState {
  readonly image: PodmanImageState | null;
  readonly containers: PodmanContainersState | null;
}

async function scanPodman(
  runner: PodmanRunner,
  environment: SandboxEnvironment,
): Promise<PodmanSandboxState> {
  let image: PodmanImageState | null = null;
  try {
    const result = await runner(
      ['image', 'inspect', SANDBOX_IMAGE, '--format', '{{.Size}}'],
      environment,
    );
    if (result.ok) {
      image = { size: parseByteCount(result.stdout.split('\n')[0] ?? '') };
    }
  } catch {
    image = null;
  }

  let containers: PodmanContainersState | null = null;
  try {
    const listed = await runner(
      ['ps', '-a', '--filter', `ancestor=${SANDBOX_IMAGE}`, '--format', '{{.Names}}\t{{.State}}'],
      environment,
    );
    if (listed.ok) {
      const stoppedNames: string[] = [];
      for (const line of listed.stdout.split('\n')) {
        const [rawName, rawState] = line.split('\t');
        const name = rawName?.trim() ?? '';
        const state = (rawState ?? '').trim().toLowerCase();
        if (name.length === 0 || !isStoppedContainerState(state)) {
          continue;
        }
        stoppedNames.push(name);
      }
      if (stoppedNames.length > 0) {
        let bytes = 0;
        try {
          const inspected = await runner(
            ['inspect', '--size', '--format', '{{.SizeRw}}', ...stoppedNames],
            environment,
          );
          if (inspected.ok) {
            for (const line of inspected.stdout.split('\n')) {
              bytes += parseByteCount(line);
            }
          }
        } catch {
          bytes = 0;
        }
        containers = { count: stoppedNames.length, bytes };
      }
    }
  } catch {
    containers = null;
  }
  return { image, containers };
}

function cacheDirItems(
  paths: FootprintPaths,
  fs: FootprintFileSystem,
  liveNames: readonly string[] | null,
  attachedNames: readonly string[] | null,
): readonly FootprintItem[] {
  const liveSet = new Set(liveNames ?? []);
  const attachedSet = new Set(attachedNames ?? []);
  const liveItems: FootprintItem[] = [];
  const orphanItems: FootprintItem[] = [];
  const entries = fs
    .listDirectory(paths.sandboxCacheDir)
    .filter((name) => SANDBOX_NAME_PATTERN.test(name))
    .sort();

  for (const name of entries) {
    const directory = join(paths.sandboxCacheDir, name);
    if (!fs.isDirectory(directory)) {
      continue;
    }
    const base = {
      id: `sandbox-dir-${name}`,
      path: displayPath(directory, paths.home),
      size: fs.sizeOf(directory),
    };
    if (liveSet.has(name)) {
      liveItems.push({
        ...base,
        meta: 'Live Sandbox — outbox kept',
        status: 'info',
        statusLabel: 'Live',
      });
    } else if (attachedSet.has(name)) {
      liveItems.push({
        ...base,
        meta: 'Sandbox Attachment — kept',
        status: 'info',
        statusLabel: 'Kept',
      });
    } else if (liveNames !== null && attachedNames !== null) {
      orphanItems.push({
        ...base,
        meta: 'Orphan outbox/logs — no live Sandbox, no Sandbox Attachment',
        status: 'safe',
        statusLabel: 'Orphan',
      });
    } else {
      liveItems.push({
        ...base,
        meta: 'Sandbox data — kept',
        status: 'info',
        statusLabel: 'Kept',
      });
    }
  }

  orphanItems.sort((left, right) => {
    if (left.size !== right.size) {
      return right.size - left.size;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return [...liveItems, ...orphanItems];
}

function reportSandboxItems(
  paths: FootprintPaths,
  fs: FootprintFileSystem,
  podman: PodmanSandboxState,
): readonly FootprintItem[] {
  const items: FootprintItem[] = [];
  if (podman.image !== null) {
    items.push({
      id: 'sandbox-podman-image',
      path: SANDBOX_IMAGE,
      meta: 'Podman image — sandbox storage',
      size: podman.image.size,
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: PODMAN_IMAGE_COMMAND,
    });
  }
  if (podman.containers !== null) {
    const count = podman.containers.count;
    items.push({
      id: 'sandbox-podman-containers',
      path: `podman containers (${SANDBOX_IMAGE})`,
      meta: `${String(count)} stopped ${count === 1 ? 'container' : 'containers'}`,
      size: podman.containers.bytes,
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: PODMAN_CONTAINERS_COMMAND,
    });
  }
  if (fs.isDirectory(paths.runtimeSnapshotDir)) {
    items.push({
      id: 'sandbox-runtime-snapshots',
      path: displayPath(paths.runtimeSnapshotDir, paths.home),
      meta: 'Runtime state for stopped Sandboxes',
      size: fs.sizeOf(paths.runtimeSnapshotDir),
      status: 'report',
      statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
      command: `rm -rf ${shellQuote(paths.runtimeSnapshotDir)}`,
    });
  }
  return items;
}

function buildReport(
  scannedAt: string,
  sandboxItems: readonly FootprintItem[],
  appDataItems: readonly FootprintItem[],
  tempItems: readonly FootprintItem[],
  repoItems: readonly FootprintItem[],
): FootprintReport {
  const itemsByGroup: Record<FootprintGroupId, readonly FootprintItem[]> = {
    'app-data': appDataItems,
    sandboxes: sandboxItems,
    temp: tempItems,
    repos: repoItems,
  };
  const groups: FootprintGroup[] = FOOTPRINT_GROUPS.map((group) => ({
    id: group.id,
    title: group.title,
    items: itemsByGroup[group.id],
  }));
  return { scannedAt, groups };
}

export function createFootprintScanner(options: FootprintScannerOptions): FootprintScanner {
  const fs = options.fileSystem ?? defaultFileSystem();
  const environment =
    options.sandboxEnvironment ?? resolveSandboxEnvironment(process.env, options.paths.home);
  const runner = options.runPodman ?? runPodman;
  const gitRunner = options.runGit ?? runCommand;
  const now = options.now ?? (() => new Date().toISOString());

  return {
    async scan(): Promise<FootprintScanResult> {
      try {
        const scannedAt = now();
        const liveNames = lookupNames(options.liveSandboxNames);
        const attachedNames = lookupNames(options.sandboxAttachmentNames);
        const podman = await scanPodman(runner, environment);
        const sandboxItems: readonly FootprintItem[] = [
          ...cacheDirItems(options.paths, fs, liveNames, attachedNames),
          ...reportSandboxItems(options.paths, fs, podman),
        ];
        const appTempGroups =
          options.appTemp === undefined
            ? { appData: [], temp: [] }
            : scanAppTempGroups({ paths: options.paths, appTemp: options.appTemp, fileSystem: fs });
        const repoItems = await scanFootprintRepos({
          projectDirectories: options.paths.projectDirectories,
          projectCatalog: options.projectCatalog,
          run: gitRunner,
          fileSystem: fs,
          home: options.paths.home,
        });
        return {
          ok: true,
          report: buildReport(
            scannedAt,
            sandboxItems,
            appTempGroups.appData,
            appTempGroups.temp,
            repoItems,
          ),
        };
      } catch (error: unknown) {
        return { ok: false, error: errorMessage(error) };
      }
    },
  };
}
