import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createFootprintScanner } from '../src/main/footprint';
import type { FootprintFileSystem, FootprintPaths } from '../src/main/footprint';
import { resolvePiSubagentsTempRoot } from '../src/main/footprint-app-temp';
import type { FootprintAppTempOptions } from '../src/main/footprint-app-temp';
import type { CommandResult, CommandRunner } from '../src/main/project-repos';
import type { PodmanCommandResult } from '../src/main/sandbox-observation';
import { FOOTPRINT_CLEANUP_REFUSED_ERROR } from '../src/shared/footprint';
import { SPEECH_MODEL_DIRECTORY_NAME, SPEECH_MODEL_FILE_NAME } from '../src/shared/speech';
import type { FootprintReport } from '../src/shared/footprint';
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

function writeBytes(filePath: string, bytes: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.alloc(bytes, 1));
}

interface FakeWorktree {
  readonly path: string;
  readonly branch?: string;
  readonly detached?: boolean;
  readonly bare?: boolean;
}

interface FakeRepoState {
  branches: string[];
  merged: string[];
  originHead: string | null;
  worktrees: FakeWorktree[];
  failWorktreeRemove?: boolean;
  failBranchDelete?: boolean;
  dirtyWorktrees?: readonly string[];
  refuseUnmergedDelete?: readonly string[];
}

interface GitCall {
  readonly args: readonly string[];
  readonly cwd: string;
}

const GIT_FAILED: CommandResult = { ok: false, stdout: '', stderr: 'git failed', missing: false };

function okResult(stdout: string): CommandResult {
  return { ok: true, stdout, stderr: '', missing: false };
}

function refLines(names: readonly string[]): string {
  return names.map((name) => `refs/heads/${name}`).join('\n');
}

function worktreePorcelain(entries: readonly FakeWorktree[]): string {
  const blocks = entries.map((entry) => {
    const lines = [`worktree ${entry.path}`, 'HEAD 0000000000000000000000000000000000000000'];
    if (entry.bare === true) {
      lines.push('bare');
    } else if (entry.branch !== undefined) {
      lines.push(`branch refs/heads/${entry.branch}`);
    } else if (entry.detached === true) {
      lines.push('detached');
    }
    return lines.join('\n');
  });
  return `${blocks.join('\n\n')}\n`;
}

function createFakeGit(repos: Record<string, FakeRepoState>): {
  readonly run: CommandRunner;
  readonly calls: readonly GitCall[];
} {
  const calls: GitCall[] = [];
  const run: CommandRunner = (command, args, cwd) => {
    calls.push({ args: [...args], cwd });
    if (command !== 'git') {
      return Promise.resolve(GIT_FAILED);
    }
    const repo = repos[cwd];
    if (repo === undefined) {
      return Promise.resolve(GIT_FAILED);
    }
    if (args[0] === 'symbolic-ref') {
      if (repo.originHead === null) {
        return Promise.resolve({ ok: false, stdout: '', stderr: 'no origin HEAD', missing: false });
      }
      return Promise.resolve(okResult(`${repo.originHead}\n`));
    }
    if (args[0] === 'for-each-ref') {
      if (args.some((arg) => arg.startsWith('--merged'))) {
        return Promise.resolve(okResult(refLines(repo.merged)));
      }
      return Promise.resolve(okResult(refLines(repo.branches)));
    }
    if (args[0] === 'worktree' && args[1] === 'list') {
      return Promise.resolve(okResult(worktreePorcelain(repo.worktrees)));
    }
    if (args[0] === 'worktree' && args[1] === 'remove') {
      if (repo.failWorktreeRemove === true) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: 'worktree remove failed',
          missing: false,
        });
      }
      const target = args[args.length - 1] ?? '';
      if (repo.dirtyWorktrees?.includes(target) === true) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: `fatal: '${target}' contains modified or untracked files, use --force to delete it`,
          missing: false,
        });
      }
      const index = repo.worktrees.findIndex((entry) => entry.path === target);
      if (index >= 0) {
        repo.worktrees.splice(index, 1);
      }
      rmSync(target, { recursive: true, force: true });
      return Promise.resolve(okResult(''));
    }
    if (args[0] === 'worktree' && args[1] === 'prune') {
      return Promise.resolve(okResult(''));
    }
    if (args[0] === 'branch' && (args[1] === '-d' || args[1] === '-D')) {
      if (repo.failBranchDelete === true) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: 'branch delete failed',
          missing: false,
        });
      }
      const branch = args[2] ?? '';
      if (repo.refuseUnmergedDelete?.includes(branch) === true) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: `error: the branch '${branch}' is not fully merged`,
          missing: false,
        });
      }
      repo.branches = repo.branches.filter((entry) => entry !== branch);
      repo.merged = repo.merged.filter((entry) => entry !== branch);
      return Promise.resolve(okResult(''));
    }
    return Promise.resolve(GIT_FAILED);
  };
  return { run, calls };
}

function noPodman(): Promise<PodmanCommandResult> {
  return Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
}

interface Harness {
  readonly home: string;
  readonly workspace: string;
  readonly paths: FootprintPaths;
  readonly appTemp: FootprintAppTempOptions;
  readonly repos: Record<string, FakeRepoState>;
  readonly calls: readonly GitCall[];
  readonly scanner: ReturnType<typeof createFootprintScanner>;
  readonly setLive: (names: readonly string[]) => void;
  readonly setAttached: (names: readonly string[]) => void;
  readonly setRunningAgentTempDirs: (dirs: readonly string[]) => void;
  readonly setRunningLookupError: (fail: boolean) => void;
  readonly setProjectDirectories: (directories: readonly string[]) => void;
  readonly setProjects: (
    projects: readonly { directory: string; branch: string; archived: boolean }[],
  ) => void;
  readonly scan: () => Promise<FootprintReport>;
}

function createHarness(
  options: {
    readonly fileSystem?: (paths: FootprintPaths) => FootprintFileSystem;
  } = {},
): Harness {
  const home = tempDir('pocockpit-footprint-cleanup-home-');
  const systemTemp = tempDir('pocockpit-footprint-cleanup-tmp-');
  const workspace = path.join(home, 'workspace');
  mkdirSync(workspace, { recursive: true });
  const repos: Record<string, FakeRepoState> = {};
  const fakeGit = createFakeGit(repos);
  const paths: FootprintPaths = {
    appConfigDir: path.join(home, '.config', 'pocockpit'),
    stateFile: path.join(home, '.config', 'pocockpit', 'state.json'),
    home,
    systemTemp,
    sandboxCacheDir: path.join(home, '.cache', 'kde-sandbox'),
    runtimeSnapshotDir: path.join(home, 'runtime-snapshots'),
    projectDirectories: () => projectDirectories,
  };
  const appTemp: FootprintAppTempOptions = {
    piAgentDir: path.join(home, '.pi', 'agent'),
    piBashLogDir: systemTemp,
    jitiCacheDir: path.join(systemTemp, 'jiti'),
    nodeCompileCacheDir: path.join(systemTemp, 'node-compile-cache'),
    subagentsTempRoot: resolvePiSubagentsTempRoot(systemTemp, {}, 1000),
    proofDir: path.join(home, 'workspace', 'proof'),
  };
  let live: readonly string[] = [];
  let attached: readonly string[] = [];
  let runningAgentTempDirs: readonly string[] = [];
  let runningLookupFails = false;
  let projectDirectories: readonly string[] = [workspace];
  let projects: readonly { directory: string; branch: string; archived: boolean }[] = [
    { directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false },
  ];
  const scanner = createFootprintScanner({
    paths,
    ...(options.fileSystem !== undefined ? { fileSystem: options.fileSystem(paths) } : {}),
    runGit: fakeGit.run,
    runPodman: noPodman,
    sandboxEnvironment: ENVIRONMENT,
    liveSandboxNames: () => live,
    sandboxAttachmentNames: () => attached,
    projectCatalog: () => projects,
    appTemp: {
      ...appTemp,
      runningAgentTempDirs: () => {
        if (runningLookupFails) {
          throw new Error('running lookup failed');
        }
        return runningAgentTempDirs;
      },
    },
    now: () => '2026-01-02T03:04:05.000Z',
  });
  return {
    home,
    workspace,
    paths,
    appTemp,
    repos,
    calls: fakeGit.calls,
    scanner,
    setLive: (names) => {
      live = names;
    },
    setAttached: (names) => {
      attached = names;
    },
    setRunningAgentTempDirs: (dirs) => {
      runningAgentTempDirs = dirs;
    },
    setRunningLookupError: (fail) => {
      runningLookupFails = fail;
    },
    setProjectDirectories: (directories) => {
      projectDirectories = directories;
    },
    setProjects: (next) => {
      projects = next;
    },
    scan: async () => {
      const result = await scanner.scan();
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error(result.error);
      }
      return result.report;
    },
  };
}

function itemIdByPath(report: FootprintReport, target: string): string {
  const item = report.groups.flatMap((group) => group.items).find((entry) => entry.path === target);
  if (item === undefined) {
    throw new Error(`No Footprint item at ${target}`);
  }
  return item.id;
}

function makeRepo(workspace: string, name: string): string {
  const repoPath = path.join(workspace, name);
  mkdirSync(path.join(repoPath, '.git'), { recursive: true });
  return repoPath;
}

function addRepo(harness: Harness, name: string, state: Partial<FakeRepoState> = {}): string {
  const repoPath = makeRepo(harness.workspace, name);
  harness.repos[repoPath] = {
    branches: state.branches ?? ['main'],
    merged: state.merged ?? ['main'],
    originHead: state.originHead === undefined ? 'origin/main' : state.originHead,
    worktrees: state.worktrees ?? [{ path: repoPath, branch: 'main' }],
    ...(state.failWorktreeRemove === true ? { failWorktreeRemove: true } : {}),
    ...(state.failBranchDelete === true ? { failBranchDelete: true } : {}),
    ...(state.dirtyWorktrees !== undefined ? { dirtyWorktrees: state.dirtyWorktrees } : {}),
    ...(state.refuseUnmergedDelete !== undefined
      ? { refuseUnmergedDelete: state.refuseUnmergedDelete }
      : {}),
  };
  return repoPath;
}

function repoState(harness: Harness, repoPath: string): FakeRepoState {
  const state = harness.repos[repoPath];
  if (state === undefined) {
    throw new Error(`missing fake git repo state for ${repoPath}`);
  }
  return state;
}

function display(home: string, target: string): string {
  const relative = path.relative(home, target);
  if (relative === '') {
    return '~';
  }
  return relative.startsWith('..') ? target : `~/${relative.split(path.sep).join('/')}`;
}

describe('Footprint main cleanup: Sandboxes and Temp', () => {
  it('removes an orphan sandbox dir and reports its freed bytes', async () => {
    const harness = createHarness();
    const orphan = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    writeBytes(path.join(orphan, 'out', 'old.bin'), 2048);
    writeBytes(path.join(orphan, 'logs', 'old.log'), 128);
    const liveDir = path.join(harness.paths.sandboxCacheDir, 'live-one');
    writeBytes(path.join(liveDir, 'out', 'keep.bin'), 300);
    harness.setLive(['live-one']);

    const report = await harness.scan();
    const orphanId = itemIdByPath(report, display(harness.home, orphan));
    const liveId = itemIdByPath(report, display(harness.home, liveDir));

    const result = await harness.scanner.remove([orphanId]);
    expect(result).toEqual({ ok: true, removed: [orphanId], freedBytes: 2176, failed: [] });
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(liveDir)).toBe(true);

    const refused = await harness.scanner.remove([liveId]);
    expect(refused).toEqual({ ok: false, error: FOOTPRINT_CLEANUP_REFUSED_ERROR });
    expect(existsSync(liveDir)).toBe(true);
  });

  it('refuses an orphan that became live or attached after the report', async () => {
    const harness = createHarness();
    const first = path.join(harness.paths.sandboxCacheDir, 'race-live');
    const second = path.join(harness.paths.sandboxCacheDir, 'race-attached');
    writeBytes(path.join(first, 'out', 'a.bin'), 10);
    writeBytes(path.join(second, 'out', 'b.bin'), 20);
    const report = await harness.scan();
    const firstId = itemIdByPath(report, display(harness.home, first));
    const secondId = itemIdByPath(report, display(harness.home, second));

    harness.setLive(['race-live']);
    harness.setAttached(['race-attached']);
    await expect(harness.scanner.remove([firstId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    await expect(harness.scanner.remove([secondId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(first)).toBe(true);
    expect(existsSync(second)).toBe(true);
  });

  it('refuses report-only and crafted sandbox ids without deleting anything', async () => {
    const harness = createHarness();
    const orphan = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    writeBytes(path.join(orphan, 'out', 'a.bin'), 10);
    const runtime = path.join(harness.paths.runtimeSnapshotDir, 'snapshot.json');
    writeBytes(runtime, 64);
    const report = await harness.scan();
    const runtimeId = itemIdByPath(report, display(harness.home, harness.paths.runtimeSnapshotDir));

    for (const id of [
      runtimeId,
      'sandbox-podman-image',
      'app-config',
      'speech-model-dir',
      'speech-model-file',
      'sandbox-dir-../escape',
      'sandbox-dir-Not_Valid',
    ]) {
      const result = await harness.scanner.remove([id]);
      expect(result).toEqual({ ok: false, error: FOOTPRINT_CLEANUP_REFUSED_ERROR });
    }
    expect(existsSync(orphan)).toBe(true);
    expect(existsSync(runtime)).toBe(true);
  });

  it('refuses cleanup of the Speech Model rows and never offers them a command', async () => {
    const harness = createHarness();
    const whisperDir = path.join(harness.paths.appConfigDir, SPEECH_MODEL_DIRECTORY_NAME);
    const modelFile = path.join(whisperDir, SPEECH_MODEL_FILE_NAME);
    writeBytes(modelFile, 640);
    writeBytes(path.join(whisperDir, 'notes.txt'), 12);
    const report = await harness.scan();
    const appData = report.groups.find((group) => group.id === 'app-data')?.items ?? [];
    const whisperRows = appData.filter(
      (item) => item.id === 'speech-model-dir' || item.id === 'speech-model-file',
    );
    expect(whisperRows).toHaveLength(2);
    expect(whisperRows.every((item) => item.status === 'info')).toBe(true);
    expect(whisperRows.every((item) => item.command === undefined)).toBe(true);

    for (const id of ['speech-model-dir', 'speech-model-file', 'app-config']) {
      const result = await harness.scanner.remove([id]);
      expect(result).toEqual({ ok: false, error: FOOTPRINT_CLEANUP_REFUSED_ERROR });
    }
    expect(existsSync(modelFile)).toBe(true);
    expect(existsSync(path.join(whisperDir, 'notes.txt'))).toBe(true);
  });

  it('removes a stale agent temp dir but refuses a referenced one', async () => {
    const harness = createHarness();
    const stale = path.join(harness.paths.systemTemp, 'pocockpit-agent-stale1');
    const live = path.join(harness.paths.systemTemp, 'pocockpit-agent-live1');
    writeBytes(path.join(stale, 'settings.json'), 300);
    writeBytes(path.join(live, 'settings.json'), 120);
    harness.setRunningAgentTempDirs([live]);
    const report = await harness.scan();
    const staleId = itemIdByPath(report, stale);
    const liveId = itemIdByPath(report, live);

    const removed = await harness.scanner.remove([staleId]);
    expect(removed).toEqual({ ok: true, removed: [staleId], freedBytes: 300, failed: [] });
    expect(existsSync(stale)).toBe(false);

    const raceDir = path.join(harness.paths.systemTemp, 'pocockpit-agent-race1');
    writeBytes(path.join(raceDir, 'settings.json'), 50);
    const raceReport = await harness.scan();
    const raceId = itemIdByPath(raceReport, raceDir);
    harness.setRunningAgentTempDirs([live, raceDir]);
    await expect(harness.scanner.remove([raceId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(raceDir)).toBe(true);
    expect(existsSync(live)).toBe(true);
    await expect(harness.scanner.remove([liveId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
  });

  it('fails closed when the running Session lookup fails at cleanup time', async () => {
    const harness = createHarness();
    const stale = path.join(harness.paths.systemTemp, 'pocockpit-agent-stale2');
    writeBytes(path.join(stale, 'settings.json'), 40);
    const report = await harness.scan();
    const staleId = itemIdByPath(report, stale);
    harness.setRunningLookupError(true);
    await expect(harness.scanner.remove([staleId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(stale)).toBe(true);
  });

  it('deletes only still-qualifying items in a mixed request and refuses empty ids', async () => {
    const harness = createHarness();
    const orphan = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    const live = path.join(harness.paths.sandboxCacheDir, 'live-one');
    writeBytes(path.join(orphan, 'out', 'a.bin'), 100);
    writeBytes(path.join(live, 'out', 'b.bin'), 200);
    harness.setLive(['live-one']);
    const report = await harness.scan();
    const orphanId = itemIdByPath(report, display(harness.home, orphan));
    const liveId = itemIdByPath(report, display(harness.home, live));

    const result = await harness.scanner.remove([orphanId, liveId, 'missing-id']);
    expect(result).toEqual({
      ok: true,
      removed: [orphanId],
      freedBytes: 100,
      failed: [
        { id: liveId, message: FOOTPRINT_CLEANUP_REFUSED_ERROR },
        { id: 'missing-id', message: FOOTPRINT_CLEANUP_REFUSED_ERROR },
      ],
    });
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(live)).toBe(true);

    await expect(harness.scanner.remove([])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
  });

  it('reports deletion failures without crashing and keeps the item', async () => {
    const name = 'orphan-fail';
    const harness = createHarness({
      fileSystem: (paths) => {
        const target = path.join(paths.sandboxCacheDir, name);
        return {
          listDirectory: (directory) => (directory === paths.sandboxCacheDir ? [name] : []),
          isDirectory: (directory) => directory === target,
          isFile: () => false,
          sizeOf: (entry) => (entry === target ? 50 : 0),
          removeTree: () => {
            throw new Error('permission denied');
          },
        };
      },
    });
    const orphan = path.join(harness.paths.sandboxCacheDir, name);
    writeBytes(path.join(orphan, 'out', 'a.bin'), 50);
    const report = await harness.scan();
    const id = itemIdByPath(report, display(harness.home, orphan));
    const result = await harness.scanner.remove([id]);
    expect(result).toMatchObject({ ok: false });
    if (result.ok) {
      throw new Error('expected a failure');
    }
    expect(result.error).toContain('permission denied');
    expect(existsSync(orphan)).toBe(true);
  });
});

describe('Footprint main cleanup: Repos', () => {
  it('removes an orphan .worktrees dir and refuses one that becomes listed', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app');
    const orphan = path.join(repoPath, '.worktrees', 'orphan-dir');
    writeBytes(path.join(orphan, 'a.bin'), 300);
    const report = await harness.scan();
    const orphanId = itemIdByPath(report, display(harness.home, orphan));
    const removed = await harness.scanner.remove([orphanId]);
    expect(removed).toEqual({ ok: true, removed: [orphanId], freedBytes: 300, failed: [] });
    expect(existsSync(orphan)).toBe(false);

    const second = path.join(repoPath, '.worktrees', 'race-dir');
    writeBytes(path.join(second, 'a.bin'), 10);
    const secondReport = await harness.scan();
    const secondId = itemIdByPath(secondReport, display(harness.home, second));
    harness.repos[repoPath]?.worktrees.push({ path: second, branch: 'feat/listed' });
    await expect(harness.scanner.remove([secondId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(second)).toBe(true);
  });

  it('removes stale linked worktrees with merged or gone branches', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      worktrees: [],
    });
    const mergedWt = path.join(repoPath, '.worktrees', 'merged-wt');
    const goneWt = path.join(repoPath, '.worktrees', 'gone-wt');
    writeBytes(path.join(mergedWt, 'work.bin'), 700);
    writeBytes(path.join(goneWt, 'work.bin'), 400);
    repoState(harness, repoPath).worktrees.push(
      { path: repoPath, branch: 'main' },
      { path: mergedWt, branch: 'feat/merged' },
      { path: goneWt, branch: 'feat/deleted' },
    );
    const report = await harness.scan();
    const mergedId = itemIdByPath(report, display(harness.home, mergedWt));
    const goneId = itemIdByPath(report, display(harness.home, goneWt));

    const mergedResult = await harness.scanner.remove([mergedId]);
    expect(mergedResult).toEqual({ ok: true, removed: [mergedId], freedBytes: 700, failed: [] });
    expect(existsSync(mergedWt)).toBe(false);
    const removeCalls = harness.calls.filter(
      (call) => call.args[0] === 'worktree' && call.args[1] === 'remove' && call.cwd === repoPath,
    );
    expect(removeCalls).toContainEqual({
      args: ['worktree', 'remove', mergedWt],
      cwd: repoPath,
    });
    expect(removeCalls.every((call) => !call.args.includes('--force'))).toBe(true);
    expect(
      harness.calls.some(
        (call) => call.args[0] === 'worktree' && call.args[1] === 'prune' && call.cwd === repoPath,
      ),
    ).toBe(true);

    const goneResult = await harness.scanner.remove([goneId]);
    expect(goneResult).toEqual({ ok: true, removed: [goneId], freedBytes: 400, failed: [] });
    expect(existsSync(goneWt)).toBe(false);
  });

  it('refuses a stale worktree that became unmerged, missing, or failed to delete', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      worktrees: [],
    });
    const staleWt = path.join(repoPath, '.worktrees', 'stale-wt');
    const missingWt = path.join(repoPath, '.worktrees', 'missing-wt');
    const failingWt = path.join(repoPath, '.worktrees', 'failing-wt');
    writeBytes(path.join(staleWt, 'work.bin'), 100);
    writeBytes(path.join(missingWt, 'work.bin'), 100);
    writeBytes(path.join(failingWt, 'work.bin'), 100);
    repoState(harness, repoPath).worktrees.push(
      { path: repoPath, branch: 'main' },
      { path: staleWt, branch: 'feat/merged' },
      { path: missingWt, branch: 'feat/merged' },
      { path: failingWt, branch: 'feat/merged' },
    );
    const report = await harness.scan();
    const staleId = itemIdByPath(report, display(harness.home, staleWt));
    const missingId = itemIdByPath(report, display(harness.home, missingWt));
    const failingId = itemIdByPath(report, display(harness.home, failingWt));

    repoState(harness, repoPath).merged = ['main'];
    await expect(harness.scanner.remove([staleId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(staleWt)).toBe(true);

    repoState(harness, repoPath).merged = ['main', 'feat/merged'];
    rmSync(missingWt, { recursive: true, force: true });
    await expect(harness.scanner.remove([missingId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(
      harness.calls.some(
        (call) =>
          call.args[0] === 'worktree' && call.args[1] === 'remove' && call.args[2] === missingWt,
      ),
    ).toBe(false);

    repoState(harness, repoPath).failWorktreeRemove = true;
    const failed = await harness.scanner.remove([failingId]);
    expect(failed).toMatchObject({ ok: false });
    if (failed.ok) {
      throw new Error('expected a failure');
    }
    expect(failed.error).toContain('worktree remove failed');
    expect(existsSync(failingWt)).toBe(true);
  });

  it('fails a dirty stale worktree removal without --force and keeps the item', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      worktrees: [],
    });
    const dirtyWt = path.join(repoPath, '.worktrees', 'dirty-wt');
    writeBytes(path.join(dirtyWt, 'uncommitted.bin'), 100);
    repoState(harness, repoPath).worktrees.push(
      { path: repoPath, branch: 'main' },
      { path: dirtyWt, branch: 'feat/merged' },
    );
    repoState(harness, repoPath).dirtyWorktrees = [dirtyWt];
    const report = await harness.scan();
    const dirtyId = itemIdByPath(report, display(harness.home, dirtyWt));

    const result = await harness.scanner.remove([dirtyId]);
    expect(result).toMatchObject({ ok: false });
    if (result.ok) {
      throw new Error('expected a failure');
    }
    expect(result.error).toContain('contains modified or untracked files');
    expect(existsSync(dirtyWt)).toBe(true);
    const removeCalls = harness.calls.filter(
      (call) => call.args[0] === 'worktree' && call.args[1] === 'remove',
    );
    expect(removeCalls).toEqual([{ args: ['worktree', 'remove', dirtyWt], cwd: repoPath }]);
    expect(removeCalls.some((call) => call.args.includes('--force'))).toBe(false);
    expect(
      harness.calls.some((call) => call.args[0] === 'worktree' && call.args[1] === 'prune'),
    ).toBe(false);
  });

  it('deletes a merged local branch but refuses defaults, Project Branches and races', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/teal-kyoto-otter', 'feat/merged', 'feat/unmerged'],
      merged: ['main', 'feat/teal-kyoto-otter', 'feat/merged'],
      worktrees: [{ path: path.join(harness.workspace, 'app'), branch: 'main' }],
    });
    const repoLabel = display(harness.home, repoPath);
    const report = await harness.scan();
    const mergedId = itemIdByPath(report, `${repoLabel} — feat/merged`);
    const defaultId = itemIdByPath(report, `${repoLabel} — main`);
    const projectId = itemIdByPath(report, `${repoLabel} — feat/teal-kyoto-otter`);
    const unmergedId = itemIdByPath(report, `${repoLabel} — feat/unmerged`);

    for (const refusedId of [defaultId, projectId, unmergedId]) {
      await expect(harness.scanner.remove([refusedId])).resolves.toEqual({
        ok: false,
        error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
      });
    }
    expect(repoState(harness, repoPath).branches).toHaveLength(4);

    const removed = await harness.scanner.remove([mergedId]);
    expect(removed).toEqual({ ok: true, removed: [mergedId], freedBytes: 0, failed: [] });
    expect(repoState(harness, repoPath).branches).not.toContain('feat/merged');
    expect(harness.calls).toContainEqual({
      args: ['branch', '-d', 'feat/merged'],
      cwd: repoPath,
    });
    expect(harness.calls.some((call) => call.args[0] === 'branch' && call.args[1] === '-D')).toBe(
      false,
    );

    repoState(harness, repoPath).branches.push('feat/race');
    repoState(harness, repoPath).merged.push('feat/race');
    const raceReport = await harness.scan();
    const raceId = itemIdByPath(raceReport, `${repoLabel} — feat/race`);
    repoState(harness, repoPath).merged = ['main'];
    await expect(harness.scanner.remove([raceId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(repoState(harness, repoPath).branches).toContain('feat/race');

    repoState(harness, repoPath).merged.push('feat/race');
    repoState(harness, repoPath).worktrees.push({ path: '/tmp/other', branch: 'feat/race' });
    await expect(harness.scanner.remove([raceId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(repoState(harness, repoPath).branches).toContain('feat/race');
  });

  it('reports merged branch deletion failure without removing the branch', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      failBranchDelete: true,
    });
    const report = await harness.scan();
    const mergedId = itemIdByPath(report, `${display(harness.home, repoPath)} — feat/merged`);
    const result = await harness.scanner.remove([mergedId]);
    expect(result).toMatchObject({ ok: false });
    if (result.ok) {
      throw new Error('expected a failure');
    }
    expect(result.error).toContain('branch delete failed');
    expect(repoState(harness, repoPath).branches).toContain('feat/merged');
  });

  it('surfaces a git refusal of branch -d when the branch is not fully merged', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      refuseUnmergedDelete: ['feat/merged'],
    });
    const report = await harness.scan();
    const mergedId = itemIdByPath(report, `${display(harness.home, repoPath)} — feat/merged`);
    const result = await harness.scanner.remove([mergedId]);
    expect(result).toMatchObject({ ok: false });
    if (result.ok) {
      throw new Error('expected a failure');
    }
    expect(result.error).toContain('is not fully merged');
    expect(repoState(harness, repoPath).branches).toContain('feat/merged');
    expect(harness.calls).toContainEqual({
      args: ['branch', '-d', 'feat/merged'],
      cwd: repoPath,
    });
  });

  it('refuses repo items once the repo leaves the Project Directories', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app');
    const orphan = path.join(repoPath, '.worktrees', 'orphan-dir');
    writeBytes(path.join(orphan, 'a.bin'), 100);
    const report = await harness.scan();
    const orphanId = itemIdByPath(report, display(harness.home, orphan));
    harness.setProjectDirectories([]);
    harness.setProjects([]);
    await expect(harness.scanner.remove([orphanId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(orphan)).toBe(true);
  });
});

describe('Footprint main cleanup: group batch', () => {
  it('removes a multi-item batch across kinds and totals freed bytes', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged', 'feat/other'],
      merged: ['main', 'feat/merged', 'feat/other'],
      worktrees: [],
    });
    const orphanOne = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    const orphanTwo = path.join(harness.paths.sandboxCacheDir, 'orphan-two');
    const liveDir = path.join(harness.paths.sandboxCacheDir, 'live-one');
    writeBytes(path.join(orphanOne, 'out', 'a.bin'), 100);
    writeBytes(path.join(orphanTwo, 'out', 'b.bin'), 200);
    writeBytes(path.join(liveDir, 'out', 'keep.bin'), 300);
    harness.setLive(['live-one']);
    const staleTemp = path.join(harness.paths.systemTemp, 'pocockpit-agent-stale1');
    writeBytes(path.join(staleTemp, 'settings.json'), 400);
    const mergedWt = path.join(repoPath, '.worktrees', 'merged-wt');
    writeBytes(path.join(mergedWt, 'work.bin'), 500);
    repoState(harness, repoPath).worktrees.push(
      { path: repoPath, branch: 'main' },
      { path: mergedWt, branch: 'feat/merged' },
    );

    const report = await harness.scan();
    const sandboxOneId = itemIdByPath(report, display(harness.home, orphanOne));
    const sandboxTwoId = itemIdByPath(report, display(harness.home, orphanTwo));
    const tempId = itemIdByPath(report, staleTemp);
    const worktreeId = itemIdByPath(report, display(harness.home, mergedWt));
    const repoLabel = display(harness.home, repoPath);
    const branchId = itemIdByPath(report, `${repoLabel} — feat/other`);
    const liveId = itemIdByPath(report, display(harness.home, liveDir));

    const result = await harness.scanner.remove([
      sandboxOneId,
      sandboxTwoId,
      tempId,
      worktreeId,
      branchId,
    ]);
    expect(result).toEqual({
      ok: true,
      removed: [sandboxOneId, sandboxTwoId, tempId, worktreeId, branchId],
      freedBytes: 1200,
      failed: [],
    });
    expect(existsSync(orphanOne)).toBe(false);
    expect(existsSync(orphanTwo)).toBe(false);
    expect(existsSync(staleTemp)).toBe(false);
    expect(existsSync(mergedWt)).toBe(false);
    expect(repoState(harness, repoPath).branches).not.toContain('feat/other');
    expect(existsSync(liveDir)).toBe(true);
    expect(repoState(harness, repoPath).branches).toContain('main');

    const after = await harness.scan();
    expect(after.groups.flatMap((group) => group.items).some((item) => item.id === liveId)).toBe(
      true,
    );
  });

  it('reports a stale batch item as refused and keeps it while removing the rest', async () => {
    const harness = createHarness();
    const orphanOne = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    const orphanTwo = path.join(harness.paths.sandboxCacheDir, 'orphan-two');
    writeBytes(path.join(orphanOne, 'out', 'a.bin'), 100);
    writeBytes(path.join(orphanTwo, 'out', 'b.bin'), 200);
    const report = await harness.scan();
    const oneId = itemIdByPath(report, display(harness.home, orphanOne));
    const twoId = itemIdByPath(report, display(harness.home, orphanTwo));

    harness.setLive(['orphan-one']);
    const result = await harness.scanner.remove([oneId, twoId]);
    expect(result).toEqual({
      ok: true,
      removed: [twoId],
      freedBytes: 200,
      failed: [{ id: oneId, message: FOOTPRINT_CLEANUP_REFUSED_ERROR }],
    });
    expect(existsSync(orphanOne)).toBe(true);
    expect(existsSync(orphanTwo)).toBe(false);
  });

  it('keeps an item whose deletion fails in a batch and reports the failure message', async () => {
    const harness = createHarness();
    const repoPath = addRepo(harness, 'app', {
      branches: ['main', 'feat/merged'],
      merged: ['main', 'feat/merged'],
      worktrees: [],
      failWorktreeRemove: true,
    });
    const orphan = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    writeBytes(path.join(orphan, 'out', 'a.bin'), 100);
    const mergedWt = path.join(repoPath, '.worktrees', 'merged-wt');
    writeBytes(path.join(mergedWt, 'work.bin'), 700);
    repoState(harness, repoPath).worktrees.push(
      { path: repoPath, branch: 'main' },
      { path: mergedWt, branch: 'feat/merged' },
    );
    const report = await harness.scan();
    const orphanId = itemIdByPath(report, display(harness.home, orphan));
    const worktreeId = itemIdByPath(report, display(harness.home, mergedWt));

    const result = await harness.scanner.remove([orphanId, worktreeId]);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error('expected a partial failure');
    }
    expect(result.removed).toEqual([orphanId]);
    expect(result.freedBytes).toBe(100);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0]?.id).toBe(worktreeId);
    expect(result.failed[0]?.message).toContain('worktree remove failed');
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(mergedWt)).toBe(true);
  });

  it('fails the whole batch when every item is refused and keeps all items', async () => {
    const harness = createHarness();
    const orphanOne = path.join(harness.paths.sandboxCacheDir, 'orphan-one');
    const orphanTwo = path.join(harness.paths.sandboxCacheDir, 'orphan-two');
    writeBytes(path.join(orphanOne, 'out', 'a.bin'), 100);
    writeBytes(path.join(orphanTwo, 'out', 'b.bin'), 200);
    const report = await harness.scan();
    const oneId = itemIdByPath(report, display(harness.home, orphanOne));
    const twoId = itemIdByPath(report, display(harness.home, orphanTwo));

    harness.setLive(['orphan-one']);
    harness.setAttached(['orphan-two']);
    await expect(harness.scanner.remove([oneId, twoId])).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_REFUSED_ERROR,
    });
    expect(existsSync(orphanOne)).toBe(true);
    expect(existsSync(orphanTwo)).toBe(true);
  });
});
