import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createFootprintScanner } from '../src/main/footprint';
import type { FootprintFileSystem, FootprintPaths } from '../src/main/footprint';
import { resolvePiSubagentsTempRoot } from '../src/main/footprint-app-temp';
import type {
  FootprintAppTempOptions,
  FootprintSessionCounts,
} from '../src/main/footprint-app-temp';
import type { PodmanCommandResult, PodmanRunner } from '../src/main/sandbox-observation';
import { footprintGroupStats, footprintReportTotals } from '../src/shared/footprint';
import type { FootprintItem, FootprintReport } from '../src/shared/footprint';
import { SPEECH_MODEL_DIRECTORY_NAME, SPEECH_MODEL_FILE_NAME } from '../src/shared/speech';
import type { SandboxEnvironment } from '../src/shared/sandbox';

const cleanups: (() => void)[] = [];
const ENVIRONMENT: SandboxEnvironment = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function writeFile(filePath: string, bytes: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.alloc(bytes, 1));
}

function isDirectorySync(target: string): boolean {
  try {
    return lstatSync(target).isDirectory();
  } catch {
    return false;
  }
}

function isFileSync(target: string): boolean {
  try {
    return lstatSync(target).isFile();
  } catch {
    return false;
  }
}

function sizeOfSync(target: string): number {
  try {
    const stats = lstatSync(target);
    if (stats.isDirectory()) {
      let total = 0;
      for (const entry of readdirSync(target)) {
        total += sizeOfSync(path.join(target, entry));
      }
      return total;
    }
    return stats.size;
  } catch {
    return 0;
  }
}

function setupHome(): { home: string; paths: FootprintPaths; appTemp: FootprintAppTempOptions } {
  const home = tempDir('pocockpit-footprint-home-');
  const systemTemp = tempDir('pocockpit-footprint-tmp-');
  const paths: FootprintPaths = {
    appConfigDir: path.join(home, '.config', 'pocockpit'),
    stateFile: path.join(home, '.config', 'pocockpit', 'state.json'),
    home,
    systemTemp,
    sandboxCacheDir: path.join(home, '.cache', 'kde-sandbox'),
    runtimeSnapshotDir: path.join(home, 'runtime-snapshots'),
    projectDirectories: () => [],
  };
  const appTemp: FootprintAppTempOptions = {
    piAgentDir: path.join(home, '.pi', 'agent'),
    piBashLogDir: systemTemp,
    jitiCacheDir: path.join(systemTemp, 'jiti'),
    nodeCompileCacheDir: path.join(systemTemp, 'node-compile-cache'),
    subagentsTempRoot: resolvePiSubagentsTempRoot(systemTemp, {}, 1000),
    proofDir: path.join(home, 'workspace', 'proof'),
  };
  return { home, paths, appTemp };
}

interface FakePodmanOptions {
  readonly image?: string | null;
  readonly ps?: string | null;
  readonly inspect?: string | null;
  readonly missing?: boolean;
  readonly fail?: boolean;
}

function fakePodman(options: FakePodmanOptions = {}): {
  readonly runner: PodmanRunner;
  readonly calls: readonly string[][];
} {
  const calls: string[][] = [];
  const runner: PodmanRunner = (args) => {
    calls.push([...args]);
    if (options.missing === true) {
      return Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
    }
    if (options.fail === true) {
      return Promise.resolve({ ok: false, stdout: '', stderr: 'failed', missing: false });
    }
    if (args[0] === 'image' && args[1] === 'inspect') {
      const image = options.image === undefined ? '7700000000' : options.image;
      return Promise.resolve(
        image === null
          ? { ok: false, stdout: '', stderr: 'no image', missing: false }
          : { ok: true, stdout: `${image}\n`, stderr: '', missing: false },
      );
    }
    if (args[0] === 'ps') {
      const ps = options.ps === undefined ? '' : options.ps;
      return Promise.resolve(
        ps === null
          ? { ok: false, stdout: '', stderr: 'ps failed', missing: false }
          : { ok: true, stdout: ps, stderr: '', missing: false },
      );
    }
    if (args[0] === 'inspect') {
      const inspect = options.inspect === undefined ? '123456\n' : options.inspect;
      return Promise.resolve(
        inspect === null
          ? { ok: false, stdout: '', stderr: 'inspect failed', missing: false }
          : { ok: true, stdout: inspect, stderr: '', missing: false },
      );
    }
    const result: PodmanCommandResult = {
      ok: false,
      stdout: '',
      stderr: 'unexpected podman command',
      missing: false,
    };
    return Promise.resolve(result);
  };
  return { runner, calls };
}

function sandboxes(report: FootprintReport): readonly FootprintItem[] {
  return report.groups.find((group) => group.id === 'sandboxes')?.items ?? [];
}

function appData(report: FootprintReport): readonly FootprintItem[] {
  return report.groups.find((group) => group.id === 'app-data')?.items ?? [];
}

function tempItems(report: FootprintReport): readonly FootprintItem[] {
  return report.groups.find((group) => group.id === 'temp')?.items ?? [];
}

function itemById(report: FootprintReport, id: string): FootprintItem | undefined {
  return [...sandboxes(report), ...appData(report), ...tempItems(report)].find(
    (item) => item.id === id,
  );
}

interface ScanReportOptions {
  readonly paths: FootprintPaths;
  readonly live?: readonly string[];
  readonly attached?: readonly string[];
  readonly podman?: FakePodmanOptions;
  readonly appTemp?: Partial<FootprintAppTempOptions>;
  readonly sessionCounts?: () => FootprintSessionCounts;
  readonly runningAgentTempDirs?: () => readonly string[];
  readonly fileSystem?: FootprintFileSystem;
}

function defaultAppTemp(paths: FootprintPaths): FootprintAppTempOptions {
  return {
    piAgentDir: path.join(paths.home, '.pi', 'agent'),
    piBashLogDir: paths.systemTemp,
    jitiCacheDir: path.join(paths.systemTemp, 'jiti'),
    nodeCompileCacheDir: path.join(paths.systemTemp, 'node-compile-cache'),
    subagentsTempRoot: resolvePiSubagentsTempRoot(paths.systemTemp, {}, 1000),
    proofDir: path.join(paths.home, 'workspace', 'proof'),
  };
}

async function scanReport(options: ScanReportOptions): Promise<FootprintReport> {
  const podman = fakePodman(options.podman ?? {});
  const scanner = createFootprintScanner({
    paths: options.paths,
    ...(options.fileSystem !== undefined ? { fileSystem: options.fileSystem } : {}),
    runPodman: podman.runner,
    sandboxEnvironment: ENVIRONMENT,
    liveSandboxNames: () => options.live ?? [],
    sandboxAttachmentNames: () => options.attached ?? [],
    appTemp: {
      ...defaultAppTemp(options.paths),
      sessionCounts: options.sessionCounts ?? (() => ({ total: 0, archived: 0 })),
      runningAgentTempDirs: options.runningAgentTempDirs ?? (() => []),
      ...options.appTemp,
    },
    now: () => '2026-01-02T03:04:05.000Z',
  });
  const result = await scanner.scan();
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.report;
}

describe('Footprint main scanner: Sandboxes rules', () => {
  it('classifies live dirs as info, orphan dirs as safe, and podman/runtime as report-only', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'live-one', 'out', 'capture.bin'), 1200);
    writeFile(path.join(paths.sandboxCacheDir, 'live-one', 'logs', 'launch-1.log'), 300);
    writeFile(path.join(paths.sandboxCacheDir, 'attached-one', 'out', 'keep.bin'), 512);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'old.bin'), 2048);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'logs', 'old.log'), 128);
    writeFile(path.join(paths.runtimeSnapshotDir, 'snapshot.json'), 64);
    writeFile(path.join(paths.sandboxCacheDir, 'Not_Sandbox', 'out', 'ignored.bin'), 5);
    writeFile(path.join(paths.sandboxCacheDir, 'plain-file'), 5);

    const report = await scanReport({
      paths,
      live: ['live-one'],
      attached: ['attached-one'],
      podman: {
        image: '7700000000',
        ps: 'kde-sandbox-live-one\trunning\nkde-sandbox-stopped-one\texited\nkde-sandbox-stopped-two\tcreated\n',
        inspect: '1000\n250\n',
      },
    });

    expect(report.scannedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(report.groups.map((group) => group.id)).toEqual([
      'app-data',
      'sandboxes',
      'temp',
      'repos',
    ]);
    expect(
      report.groups
        .filter((group) => group.id !== 'sandboxes')
        .every((group) => group.items.length === 0),
    ).toBe(true);

    expect(itemById(report, 'sandbox-dir-live-one')).toEqual({
      id: 'sandbox-dir-live-one',
      path: '~/.cache/kde-sandbox/live-one',
      meta: 'Live Sandbox — outbox kept',
      size: 1500,
      status: 'info',
      statusLabel: 'Live',
    });
    expect(itemById(report, 'sandbox-dir-attached-one')).toEqual({
      id: 'sandbox-dir-attached-one',
      path: '~/.cache/kde-sandbox/attached-one',
      meta: 'Sandbox Attachment — kept',
      size: 512,
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemById(report, 'sandbox-dir-orphan-one')).toEqual({
      id: 'sandbox-dir-orphan-one',
      path: '~/.cache/kde-sandbox/orphan-one',
      meta: 'Orphan outbox/logs — no live Sandbox, no Sandbox Attachment',
      size: 2176,
      status: 'safe',
      statusLabel: 'Orphan',
    });
    expect(itemById(report, 'sandbox-dir-Not_Sandbox')).toBeUndefined();
    expect(itemById(report, 'sandbox-dir-plain-file')).toBeUndefined();

    expect(itemById(report, 'sandbox-podman-image')).toEqual({
      id: 'sandbox-podman-image',
      path: 'localhost/kde-sandbox:43',
      meta: 'Podman image — sandbox storage',
      size: 7_700_000_000,
      status: 'report',
      statusLabel: 'Report only',
      command: 'podman rmi localhost/kde-sandbox:43',
    });
    expect(itemById(report, 'sandbox-podman-containers')).toEqual({
      id: 'sandbox-podman-containers',
      path: 'podman containers (localhost/kde-sandbox:43)',
      meta: '2 stopped containers',
      size: 1250,
      status: 'report',
      statusLabel: 'Report only',
      command: 'podman ps -a --filter ancestor=localhost/kde-sandbox:43 -q | xargs -r podman rm',
    });
    expect(itemById(report, 'sandbox-runtime-snapshots')).toEqual({
      id: 'sandbox-runtime-snapshots',
      path: '~/runtime-snapshots',
      meta: 'Runtime state for stopped Sandboxes',
      size: 64,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -rf '${paths.runtimeSnapshotDir}'`,
    });
  });

  it('never classifies a live or attached dir as safe, even when both reference it', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'both-one', 'out', 'file.bin'), 10);
    const liveReport = await scanReport({ paths, live: ['both-one'], attached: ['both-one'] });
    expect(itemById(liveReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'info',
      statusLabel: 'Live',
    });

    const attachedReport = await scanReport({ paths, attached: ['both-one'] });
    expect(itemById(attachedReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(sandboxes(attachedReport).filter((item) => item.status === 'safe')).toEqual([]);

    const orphanReport = await scanReport({ paths });
    expect(itemById(orphanReport, 'sandbox-dir-both-one')).toMatchObject({
      status: 'safe',
      statusLabel: 'Orphan',
    });
  });

  it('fails closed when live or attachment lookups fail', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'file.bin'), 10);
    const scanner = createFootprintScanner({
      paths,
      runPodman: fakePodman({ image: null, ps: null }).runner,
      sandboxEnvironment: ENVIRONMENT,
      liveSandboxNames: () => {
        throw new Error('lookup failed');
      },
      sandboxAttachmentNames: () => [],
      now: () => '2026-01-02T03:04:05.000Z',
    });
    const result = await scanner.scan();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const item = itemById(result.report, 'sandbox-dir-orphan-one');
    expect(item).toMatchObject({ status: 'info', statusLabel: 'Kept' });
    expect(sandboxes(result.report).filter((entry) => entry.status === 'safe')).toEqual([]);
  });

  it('keeps sandbox dirs info Kept when live or attachment providers are absent', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'a.bin'), 10);
    const podman = fakePodman({ image: null, ps: null });
    const scanner = createFootprintScanner({
      paths,
      runPodman: podman.runner,
      sandboxEnvironment: ENVIRONMENT,
      now: () => '2026-01-02T03:04:05.000Z',
    });
    const result = await scanner.scan();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(itemById(result.report, 'sandbox-dir-orphan-one')).toMatchObject({
      status: 'info',
      statusLabel: 'Kept',
      meta: 'Sandbox data — kept',
    });
    expect(sandboxes(result.report).filter((item) => item.status === 'safe')).toEqual([]);
  });

  it('tolerates absent directories, missing podman and failed commands with empty groups', async () => {
    const { paths } = setupHome();
    const report = await scanReport({ paths, podman: { missing: true } });
    expect(sandboxes(report)).toEqual([]);
    expect(report.groups).toHaveLength(4);
    expect(report.groups.every((group) => group.items.length === 0)).toBe(true);

    const failed = await scanReport({ paths, podman: { fail: true } });
    expect(sandboxes(failed)).toEqual([]);

    const noImage = await scanReport({
      paths,
      podman: { image: null, ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(sandboxes(noImage)).toEqual([]);

    const onlyRunning = await scanReport({
      paths,
      podman: { image: null, ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(onlyRunning.groups.find((group) => group.id === 'sandboxes')?.items).toEqual([]);
  });

  it('skips stopped-container inspect failures and malformed rows without dropping the item', async () => {
    const { paths } = setupHome();
    const report = await scanReport({
      paths,
      podman: {
        image: null,
        ps: 'kde-sandbox-one\texited\n\nbad-line\nkde-sandbox-two\tExited\n',
        inspect: 'not-a-number\n',
      },
    });
    expect(itemById(report, 'sandbox-podman-containers')).toMatchObject({
      meta: '2 stopped containers',
      size: 0,
      status: 'report',
      statusLabel: 'Report only',
    });
  });

  it('uses the real filesystem size for nested directories and ignores missing ones', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'a.bin'), 100);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'logs', 'b.log'), 50);
    writeFile(path.join(paths.sandboxCacheDir, 'orphan-one', 'out', 'nested', 'c.bin'), 25);
    const report = await scanReport({ paths, podman: { image: null, ps: null } });
    expect(itemById(report, 'sandbox-dir-orphan-one')).toMatchObject({
      size: 175,
      status: 'safe',
      statusLabel: 'Orphan',
    });

    const missingReport = await scanReport({
      paths: { ...paths, sandboxCacheDir: path.join(paths.home, 'nope') },
      podman: { image: null, ps: null },
    });
    expect(sandboxes(missingReport)).toEqual([]);
  });

  it('returns only report items for podman when the image exists but no containers are stopped', async () => {
    const { paths } = setupHome();
    const report = await scanReport({
      paths,
      podman: { image: '123', ps: 'kde-sandbox-live-one\trunning\n', inspect: null },
    });
    expect(sandboxes(report).map((item) => item.id)).toEqual(['sandbox-podman-image']);
  });
});

describe('Footprint main scanner: App data rules', () => {
  it('lists the app config dir and state.json as App-owned info with Session counts', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.appConfigDir, 'state.json'), 400);
    writeFile(path.join(paths.appConfigDir, 'other.bin'), 28);

    const report = await scanReport({
      paths,
      podman: { image: null, ps: null },
      sessionCounts: () => ({ total: 112, archived: 81 }),
    });

    expect(appData(report)).toEqual([
      {
        id: 'app-config',
        path: '~/.config/pocockpit',
        meta: 'App config and state directory',
        size: 28,
        status: 'info',
        statusLabel: 'App-owned',
      },
      {
        id: 'state-json',
        path: '~/.config/pocockpit/state.json',
        meta: '112 Sessions (81 archived) kept indefinitely',
        size: 400,
        status: 'info',
        statusLabel: 'App-owned',
      },
    ]);
    expect(footprintGroupStats(report, 'app-data')).toEqual({
      count: 2,
      bytes: 428,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
    expect(footprintReportTotals(report)).toEqual({
      count: 2,
      bytes: 428,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
  });

  it('uses singular Session copy and falls back to zero counts when the lookup fails', async () => {
    const { paths } = setupHome();
    writeFile(paths.stateFile, 64);

    const one = await scanReport({ paths, sessionCounts: () => ({ total: 1, archived: 1 }) });
    expect(itemById(one, 'state-json')).toMatchObject({
      meta: '1 Session (1 archived) kept indefinitely',
    });

    const failed = await scanReport({
      paths,
      sessionCounts: () => {
        throw new Error('catalog unavailable');
      },
    });
    expect(itemById(failed, 'state-json')).toMatchObject({
      path: '~/.config/pocockpit/state.json',
      meta: '0 Sessions (0 archived) kept indefinitely',
      size: 64,
      status: 'info',
      statusLabel: 'App-owned',
    });
  });

  it('lists pi session transcripts as Report only with a copyable removal command', async () => {
    const { home, paths } = setupHome();
    const sessionsDir = path.join(home, '.pi', 'agent', 'sessions');
    writeFile(path.join(sessionsDir, '--home-tester-work--', 's1.jsonl'), 700);
    writeFile(path.join(sessionsDir, '--home-tester-other--', 's2.jsonl'), 300);

    const report = await scanReport({ paths });

    expect(itemById(report, 'pi-sessions')).toEqual({
      id: 'pi-sessions',
      path: '~/.pi/agent/sessions',
      meta: 'Pi terminal transcripts — never pruned',
      size: 1000,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -r '${sessionsDir}'`,
    });
  });

  it('classifies Retro Handoffs as durable App-owned data outside temp cleanup', async () => {
    const { home, paths } = setupHome();
    const handoffsDir = path.join(home, '.pi', 'agent', 'handoffs');
    writeFile(path.join(handoffsDir, 'pocockpit.md'), 240);

    const report = await scanReport({ paths });

    const item = itemById(report, 'pi-handoffs');
    expect(item).toEqual({
      id: 'pi-handoffs',
      path: '~/.pi/agent/handoffs',
      meta: 'Retro Handoffs — durable user data, never pruned',
      size: 240,
      status: 'info',
      statusLabel: 'App-owned',
    });
    expect(item?.command).toBeUndefined();
    expect(tempItems(report)).toEqual([]);
    expect(appData(report).every((entry) => entry.status !== 'safe')).toBe(true);
  });

  it('lists the Speech Model directory and file as App-owned info with settled metas', async () => {
    const { paths } = setupHome();
    const whisperDir = path.join(paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
    const modelFile = path.join(whisperDir, SPEECH_MODEL_FILE_NAME);
    writeFile(path.join(paths.appConfigDir, 'other.bin'), 28);
    writeFile(modelFile, 1000);
    writeFile(path.join(whisperDir, 'notes.txt'), 20);

    const report = await scanReport({ paths });

    expect(appData(report)).toEqual([
      {
        id: 'app-config',
        path: '~/.config/pocockpit',
        meta: 'App config and state directory',
        size: 28,
        status: 'info',
        statusLabel: 'App-owned',
      },
      {
        id: 'speech-model-dir',
        path: '~/.config/pocockpit/whisper',
        meta: 'App-owned · model folder',
        size: 20,
        status: 'info',
        statusLabel: 'App-owned',
      },
      {
        id: 'speech-model-file',
        path: '~/.config/pocockpit/whisper/ggml-base.en.bin',
        meta: 'Speech Model · base.en · App-owned',
        size: 1000,
        status: 'info',
        statusLabel: 'App-owned',
      },
    ]);
    expect(itemById(report, 'speech-model-dir')?.command).toBeUndefined();
    expect(itemById(report, 'speech-model-file')?.command).toBeUndefined();
    expect(footprintGroupStats(report, 'app-data')).toEqual({
      count: 3,
      bytes: 1048,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 0,
    });
  });

  it('reports the Speech Model size once in the App data total without double counting', async () => {
    const { paths } = setupHome();
    const whisperDir = path.join(paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
    writeFile(path.join(whisperDir, SPEECH_MODEL_FILE_NAME), 100_000);

    const report = await scanReport({ paths });

    expect(itemById(report, 'app-config')).toMatchObject({ size: 0 });
    expect(itemById(report, 'speech-model-file')).toMatchObject({ size: 100_000 });
    expect(footprintGroupStats(report, 'app-data').bytes).toBe(100_000);
  });

  it('lists only the whisper directory row when the model file is absent', async () => {
    const { paths } = setupHome();
    const whisperDir = path.join(paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
    writeFile(path.join(whisperDir, `${SPEECH_MODEL_FILE_NAME}.part`), 512);

    const report = await scanReport({ paths });

    expect(appData(report).map((item) => item.id)).toEqual(['app-config', 'speech-model-dir']);
    expect(itemById(report, 'speech-model-dir')).toMatchObject({
      path: '~/.config/pocockpit/whisper',
      meta: 'App-owned · model folder',
      size: 512,
      status: 'info',
      statusLabel: 'App-owned',
    });
    expect(itemById(report, 'app-config')).toMatchObject({ size: 0 });
  });

  it('omits both whisper rows when the whisper directory is absent', async () => {
    const { paths } = setupHome();
    writeFile(path.join(paths.appConfigDir, 'other.bin'), 28);

    const report = await scanReport({ paths });

    expect(appData(report).map((item) => item.id)).toEqual(['app-config']);
    expect(itemById(report, 'app-config')).toMatchObject({ size: 28 });
  });

  it('reports the model file row without the directory row when only the file is present', async () => {
    const { paths } = setupHome();
    const whisperDir = path.join(paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
    const modelFile = path.join(whisperDir, SPEECH_MODEL_FILE_NAME);
    writeFile(modelFile, 900);
    const hidingFs: FootprintFileSystem = {
      listDirectory: (target) => {
        try {
          return readdirSync(target);
        } catch {
          return [];
        }
      },
      isDirectory: (target) =>
        path.resolve(target) !== path.resolve(whisperDir) && isDirectorySync(target),
      isFile: (target) => isFileSync(target),
      sizeOf: (target) => sizeOfSync(target),
      removeTree: () => {
        throw new Error('remove should not be called');
      },
    };

    const report = await scanReport({ paths, fileSystem: hidingFs });

    expect(appData(report).map((item) => item.id)).toEqual(['app-config', 'speech-model-file']);
    expect(itemById(report, 'speech-model-file')).toMatchObject({
      path: '~/.config/pocockpit/whisper/ggml-base.en.bin',
      meta: 'Speech Model · base.en · App-owned',
      size: 900,
      status: 'info',
      statusLabel: 'App-owned',
    });
  });

  it('omits absent App data paths and tolerates failing directory reads', async () => {
    const { home, paths } = setupHome();
    const absent = await scanReport({ paths });
    expect(appData(absent)).toEqual([]);

    const failingPrefixes = [
      paths.appConfigDir,
      path.join(home, '.pi'),
      path.join(home, 'workspace'),
    ];
    const failingFs: FootprintFileSystem = {
      listDirectory: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('readdir failed');
        }
        return [];
      },
      isDirectory: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return false;
      },
      isFile: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return false;
      },
      sizeOf: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return 0;
      },
      removeTree: () => {
        throw new Error('remove should not be called');
      },
    };
    const report = await scanReport({ paths, fileSystem: failingFs });
    expect(appData(report)).toEqual([]);
    expect(tempItems(report)).toEqual([]);
  });
});

describe('Footprint main scanner: Temp & agent scratch rules', () => {
  it('marks unreferenced agent temp dirs safe Stale and referenced dirs info Live', async () => {
    const { paths } = setupHome();
    const liveDir = path.join(paths.systemTemp, 'pocockpit-agent-live456');
    const staleDir = path.join(paths.systemTemp, 'pocockpit-agent-abc123');
    writeFile(path.join(liveDir, 'settings.json'), 120);
    writeFile(path.join(staleDir, 'settings.json'), 300);
    writeFile(path.join(paths.systemTemp, 'pocockpit-agent-plain-file'), 5);
    writeFile(path.join(paths.systemTemp, 'unrelated', 'file.bin'), 5);

    const report = await scanReport({ paths, runningAgentTempDirs: () => [liveDir] });

    expect(tempItems(report)).toEqual([
      {
        id: 'tmp-agent-live456',
        path: liveDir,
        meta: 'Live — referenced by a Running Session',
        size: 120,
        status: 'info',
        statusLabel: 'Live',
      },
      {
        id: 'tmp-agent-abc123',
        path: staleDir,
        meta: 'Stale — not referenced by any Running Session',
        size: 300,
        status: 'safe',
        statusLabel: 'Stale',
      },
    ]);
    expect(footprintGroupStats(report, 'temp')).toEqual({
      count: 2,
      bytes: 420,
      safeCount: 1,
      safeBytes: 300,
      reportBytes: 0,
    });
  });

  it('renders a dir claimed before Session ready as info Live and as safe Stale once released', async () => {
    const { paths } = setupHome();
    const liveDir = path.join(paths.systemTemp, 'pocockpit-agent-boot1');
    const leftoverDir = path.join(paths.systemTemp, 'pocockpit-agent-leftover2');
    writeFile(path.join(liveDir, 'settings.json'), 40);
    writeFile(path.join(leftoverDir, 'settings.json'), 60);

    const duringStartup = await scanReport({ paths, runningAgentTempDirs: () => [liveDir] });
    expect(itemById(duringStartup, 'tmp-agent-boot1')).toMatchObject({
      status: 'info',
      statusLabel: 'Live',
      meta: 'Live — referenced by a Running Session',
    });
    expect(itemById(duringStartup, 'tmp-agent-leftover2')).toMatchObject({
      status: 'safe',
      statusLabel: 'Stale',
    });

    const afterExit = await scanReport({ paths, runningAgentTempDirs: () => [] });
    expect(itemById(afterExit, 'tmp-agent-boot1')).toMatchObject({
      status: 'safe',
      statusLabel: 'Stale',
    });
  });

  it('matches references canonically and fails closed when the lookup throws', async () => {
    const { paths } = setupHome();
    const liveDir = path.join(paths.systemTemp, 'pocockpit-agent-ref999');
    writeFile(path.join(liveDir, 'settings.json'), 10);

    const canonical = await scanReport({
      paths,
      runningAgentTempDirs: () => [`${liveDir}/`],
    });
    expect(itemById(canonical, 'tmp-agent-ref999')).toMatchObject({
      status: 'info',
      statusLabel: 'Live',
    });
    expect(tempItems(canonical).filter((item) => item.status === 'safe')).toEqual([]);

    const failed = await scanReport({
      paths,
      runningAgentTempDirs: () => {
        throw new Error('session lookup failed');
      },
    });
    expect(itemById(failed, 'tmp-agent-ref999')).toEqual({
      id: 'tmp-agent-ref999',
      path: liveDir,
      meta: 'Agent temp dir — reference state unknown',
      size: 10,
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(tempItems(failed).filter((item) => item.status === 'safe')).toEqual([]);
  });

  it('keeps agent temp dirs info Kept when the running temp provider is absent', async () => {
    const { paths } = setupHome();
    const staleDir = path.join(paths.systemTemp, 'pocockpit-agent-absent1');
    writeFile(path.join(staleDir, 'settings.json'), 30);
    const podman = fakePodman({ image: null, ps: null });
    const scanner = createFootprintScanner({
      paths,
      runPodman: podman.runner,
      sandboxEnvironment: ENVIRONMENT,
      appTemp: defaultAppTemp(paths),
      now: () => '2026-01-02T03:04:05.000Z',
    });
    const result = await scanner.scan();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(itemById(result.report, 'tmp-agent-absent1')).toEqual({
      id: 'tmp-agent-absent1',
      path: staleDir,
      meta: 'Agent temp dir — reference state unknown',
      size: 30,
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(tempItems(result.report).filter((item) => item.status === 'safe')).toEqual([]);
  });

  it('lists subagent runs, caches, pi bash logs and loose proof files as Report only', async () => {
    const { home, paths, appTemp } = setupHome();
    writeFile(path.join(appTemp.subagentsTempRoot, 'async-subagent-runs', 'run.json'), 250);
    writeFile(path.join(appTemp.jitiCacheDir, 'chunk.cjs'), 80);
    writeFile(path.join(appTemp.nodeCompileCacheDir, 'cache.bin'), 90);
    writeFile(path.join(paths.systemTemp, 'pi-bash-0123456789abcdef.log'), 40);
    writeFile(path.join(paths.systemTemp, 'pi-bash-fedcba9876543210.log'), 60);
    writeFile(path.join(paths.systemTemp, 'pi-bash-notes.txt'), 7);
    writeFile(path.join(paths.systemTemp, 'pi-bash-zzz.log'), 7);
    writeFile(path.join(appTemp.proofDir, 'pr-137', 'capture.webm'), 25);
    writeFile(path.join(appTemp.proofDir, 'loose.bin'), 5);

    const report = await scanReport({ paths });
    const temp = tempItems(report);

    expect(temp.map((item) => item.id)).toEqual([
      'tmp-subagents',
      'tmp-jiti',
      'tmp-node-cache',
      'pi-bash-logs',
      'loose-proof-loose.bin',
      'loose-proof-pr-137',
    ]);
    expect(temp.every((item) => item.status === 'report')).toBe(true);
    expect(temp.every((item) => item.statusLabel === 'Report only')).toBe(true);
    expect(itemById(report, 'tmp-subagents')).toEqual({
      id: 'tmp-subagents',
      path: appTemp.subagentsTempRoot,
      meta: 'Subagent runs',
      size: 250,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -rf '${appTemp.subagentsTempRoot}'`,
    });
    expect(itemById(report, 'tmp-jiti')).toEqual({
      id: 'tmp-jiti',
      path: appTemp.jitiCacheDir,
      meta: 'Transient module cache',
      size: 80,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -rf '${appTemp.jitiCacheDir}'`,
    });
    expect(itemById(report, 'tmp-node-cache')).toEqual({
      id: 'tmp-node-cache',
      path: appTemp.nodeCompileCacheDir,
      meta: 'Node compile cache',
      size: 90,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -rf '${appTemp.nodeCompileCacheDir}'`,
    });
    expect(itemById(report, 'pi-bash-logs')).toEqual({
      id: 'pi-bash-logs',
      path: `${paths.systemTemp}/pi-bash-*.log`,
      meta: 'Pi bash logs',
      size: 100,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -f '${path.join(paths.systemTemp, 'pi-bash-')}'*.log`,
    });
    expect(itemById(report, 'loose-proof-loose.bin')).toEqual({
      id: 'loose-proof-loose.bin',
      path: `~${path.join(appTemp.proofDir, 'loose.bin').slice(home.length)}`,
      meta: 'Loose proof file',
      size: 5,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -r '${path.join(appTemp.proofDir, 'loose.bin')}'`,
    });
    expect(itemById(report, 'loose-proof-pr-137')).toEqual({
      id: 'loose-proof-pr-137',
      path: `~${path.join(appTemp.proofDir, 'pr-137').slice(home.length)}`,
      meta: 'Loose proof files',
      size: 25,
      status: 'report',
      statusLabel: 'Report only',
      command: `rm -r '${path.join(appTemp.proofDir, 'pr-137')}'`,
    });
    expect(itemById(report, 'pi-bash-notes.txt')).toBeUndefined();
    expect(itemById(report, 'pi-bash-zzz.log')).toBeUndefined();
  });

  it('omits absent temp paths and tolerates failing reads for them', async () => {
    const { home, paths } = setupHome();
    const absent = await scanReport({ paths });
    expect(tempItems(absent)).toEqual([]);
    expect(absent.groups).toHaveLength(4);

    const failingPrefixes = [paths.systemTemp, path.join(home, 'workspace')];
    const failingFs: FootprintFileSystem = {
      listDirectory: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('readdir failed');
        }
        return [];
      },
      isDirectory: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return false;
      },
      isFile: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return false;
      },
      sizeOf: (target) => {
        if (failingPrefixes.some((prefix) => target.startsWith(prefix))) {
          throw new Error('stat failed');
        }
        return 0;
      },
      removeTree: () => {
        throw new Error('remove should not be called');
      },
    };
    const report = await scanReport({ paths, fileSystem: failingFs });
    expect(tempItems(report)).toEqual([]);
  });
});

describe('Footprint main scanner: App data and Temp totals', () => {
  it('includes both new groups in the reported total and safe count', async () => {
    const { home, paths, appTemp } = setupHome();
    writeFile(path.join(paths.appConfigDir, 'state.json'), 400);
    writeFile(path.join(home, '.pi', 'agent', 'sessions', '--work--', 's.jsonl'), 1000);
    writeFile(path.join(paths.systemTemp, 'pocockpit-agent-stale1', 'settings.json'), 300);
    writeFile(path.join(paths.systemTemp, 'pocockpit-agent-live1', 'settings.json'), 120);
    writeFile(path.join(appTemp.proofDir, 'pr-1', 'capture.webm'), 25);

    const report = await scanReport({
      paths,
      podman: { image: null, ps: null },
      sessionCounts: () => ({ total: 4, archived: 2 }),
      runningAgentTempDirs: () => [path.join(paths.systemTemp, 'pocockpit-agent-live1')],
    });

    expect(footprintGroupStats(report, 'app-data')).toEqual({
      count: 3,
      bytes: 1400,
      safeCount: 0,
      safeBytes: 0,
      reportBytes: 1000,
    });
    expect(footprintGroupStats(report, 'temp')).toEqual({
      count: 3,
      bytes: 445,
      safeCount: 1,
      safeBytes: 300,
      reportBytes: 25,
    });
    expect(footprintReportTotals(report)).toEqual({
      count: 6,
      bytes: 1845,
      safeCount: 1,
      safeBytes: 300,
      reportBytes: 1025,
    });
  });
});

describe('resolvePiSubagentsTempRoot', () => {
  it('matches the pi-subagents temp root scope and honours its override', () => {
    expect(resolvePiSubagentsTempRoot('/tmp', {}, 1000)).toBe('/tmp/pi-subagents-uid-1000');
    expect(
      resolvePiSubagentsTempRoot('/tmp', { PI_SUBAGENTS_TEMP_ROOT: ' /custom/runs ' }, 1000),
    ).toBe('/custom/runs');
    expect(resolvePiSubagentsTempRoot('/tmp', { USER: 'My User' }, null)).toBe(
      '/tmp/pi-subagents-user-My-User',
    );
    expect(resolvePiSubagentsTempRoot('/tmp', {}, null)).toBe('/tmp/pi-subagents-shared');
  });
});
