import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { createFootprintScanner } from '../src/main/footprint';
import type { FootprintPaths } from '../src/main/footprint';
import type { CommandResult, CommandRunner } from '../src/main/project-repos';
import {
  footprintGroupStats,
  footprintReportTotals,
  parseFootprintReport,
} from '../src/shared/footprint';
import type { FootprintItem, FootprintReport } from '../src/shared/footprint';
import type { SandboxEnvironment } from '../src/shared/sandbox';
import type { PodmanCommandResult } from '../src/main/sandbox-observation';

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

function makeProjectDir(home: string, name: string): string {
  const directory = path.join(home, name);
  mkdirSync(directory, { recursive: true });
  return directory;
}

function makeRepo(directory: string, name: string): string {
  const repoPath = path.join(directory, name);
  mkdirSync(path.join(repoPath, '.git'), { recursive: true });
  return repoPath;
}

function writeBytes(filePath: string, bytes: number): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.alloc(bytes, 1));
}

function display(home: string, target: string): string {
  const relative = path.relative(home, target);
  if (relative === '') {
    return '~';
  }
  if (relative.startsWith('..')) {
    return target;
  }
  return `~/${relative.split(path.sep).join('/')}`;
}

function branchPath(home: string, repoPath: string, branch: string): string {
  return `${display(home, repoPath)} — ${branch}`;
}

interface FakeWorktree {
  readonly path: string;
  readonly branch?: string;
  readonly detached?: boolean;
  readonly bare?: boolean;
}

interface FakeRepoGit {
  readonly branches?: readonly string[] | null;
  readonly merged?: readonly string[] | null;
  readonly originHead?: string | null;
  readonly worktrees?: readonly FakeWorktree[] | null;
  readonly failAll?: boolean;
  readonly missing?: boolean;
}

interface GitCall {
  readonly args: readonly string[];
  readonly cwd: string;
}

const GIT_FAILED: CommandResult = { ok: false, stdout: '', stderr: 'git failed', missing: false };
const GIT_MISSING: CommandResult = { ok: false, stdout: '', stderr: 'git missing', missing: true };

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

function createFakeGit(configs: Readonly<Record<string, FakeRepoGit>>): {
  readonly run: CommandRunner;
  readonly calls: readonly GitCall[];
} {
  const calls: GitCall[] = [];
  const run: CommandRunner = (command, args, cwd) => {
    calls.push({ args: [...args], cwd });
    if (command !== 'git') {
      return Promise.resolve(GIT_FAILED);
    }
    const config = configs[cwd];
    if (config === undefined) {
      return Promise.resolve(GIT_FAILED);
    }
    if (config.failAll === true) {
      return Promise.resolve(GIT_FAILED);
    }
    if (config.missing === true) {
      return Promise.resolve(GIT_MISSING);
    }
    if (args[0] === 'symbolic-ref') {
      const head = config.originHead;
      if (head === undefined || head === null) {
        return Promise.resolve({ ok: false, stdout: '', stderr: 'no origin HEAD', missing: false });
      }
      return Promise.resolve(okResult(`${head}\n`));
    }
    if (args[0] === 'for-each-ref') {
      if (args.some((arg) => arg.startsWith('--merged'))) {
        const merged = config.merged;
        if (merged === null) {
          return Promise.resolve({
            ok: false,
            stdout: '',
            stderr: 'merged failed',
            missing: false,
          });
        }
        return Promise.resolve(okResult(refLines(merged ?? [])));
      }
      const branches = config.branches;
      if (branches === null) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: 'branches failed',
          missing: false,
        });
      }
      return Promise.resolve(okResult(refLines(branches ?? ['main'])));
    }
    if (args[0] === 'worktree' && args[1] === 'list') {
      const worktrees = config.worktrees;
      if (worktrees === null) {
        return Promise.resolve({
          ok: false,
          stdout: '',
          stderr: 'worktree failed',
          missing: false,
        });
      }
      if (worktrees !== undefined) {
        return Promise.resolve(okResult(worktreePorcelain(worktrees)));
      }
      const branch = (config.branches ?? ['main'])[0] ?? 'main';
      return Promise.resolve(okResult(worktreePorcelain([{ path: cwd, branch }])));
    }
    return Promise.resolve(GIT_FAILED);
  };
  return { run, calls };
}

function noPodman(): Promise<PodmanCommandResult> {
  return Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
}

interface ProjectEntry {
  readonly directory: string | null;
  readonly branch: string | null;
  readonly archived: boolean;
}

interface ScanOptions {
  readonly home: string;
  readonly projectDirectories: readonly string[];
  readonly projects?: readonly ProjectEntry[];
  readonly configs: Readonly<Record<string, FakeRepoGit>>;
}

interface ScanResult {
  readonly report: FootprintReport;
  readonly items: readonly FootprintItem[];
  readonly calls: readonly GitCall[];
}

async function scanRepos(options: ScanOptions): Promise<ScanResult> {
  const fake = createFakeGit(options.configs);
  const paths: FootprintPaths = {
    appConfigDir: path.join(options.home, '.config', 'pocockpit'),
    stateFile: path.join(options.home, '.config', 'pocockpit', 'state.json'),
    home: options.home,
    systemTemp: path.join(options.home, 'tmp'),
    sandboxCacheDir: path.join(options.home, '.cache', 'kde-sandbox'),
    runtimeSnapshotDir: path.join(options.home, 'runtime-snapshots'),
    projectDirectories: () => options.projectDirectories,
  };
  const projects = options.projects;
  const scanner = createFootprintScanner({
    paths,
    ...(projects !== undefined ? { projectCatalog: () => projects } : {}),
    runGit: fake.run,
    runPodman: noPodman,
    sandboxEnvironment: ENVIRONMENT,
    liveSandboxNames: () => [],
    sandboxAttachmentNames: () => [],
    now: () => '2026-01-02T03:04:05.000Z',
  });
  const result = await scanner.scan();
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.error);
  }
  const items = result.report.groups.find((group) => group.id === 'repos')?.items ?? [];
  return { report: result.report, items, calls: fake.calls };
}

function itemByPath(items: readonly FootprintItem[], target: string): FootprintItem | undefined {
  return items.find((item) => item.path === target);
}

describe('Footprint main scanner: Repos rules', () => {
  it('marks orphan .worktrees dirs safe Orphan and ignores listed worktrees and plain files', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const repo = makeRepo(workspace, 'app');
    const orphanDir = path.join(repo, '.worktrees', 'orphan-dir');
    const listedDir = path.join(repo, '.worktrees', 'listed-wt');
    writeBytes(path.join(orphanDir, 'a.bin'), 300);
    writeBytes(path.join(listedDir, 'b.bin'), 120);
    writeBytes(path.join(repo, '.worktrees', 'loose-file'), 5);

    const { items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [repo]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/active'],
          merged: ['main'],
          worktrees: [
            { path: repo, branch: 'main' },
            { path: listedDir, branch: 'feat/active' },
          ],
        },
      },
    });

    expect(itemByPath(items, display(home, orphanDir))).toMatchObject({
      path: display(home, orphanDir),
      meta: 'Orphan dir — not listed by git worktree list',
      size: 300,
      status: 'safe',
      statusLabel: 'Orphan',
    });
    expect(itemByPath(items, display(home, listedDir))).toMatchObject({
      status: 'info',
      statusLabel: 'Kept',
      meta: 'Linked worktree — branch feat/active not merged',
    });
    expect(items.some((item) => item.path.endsWith('loose-file'))).toBe(false);
    expect(items.filter((item) => item.statusLabel === 'Orphan')).toHaveLength(1);
  });

  it('marks merged and deleted-branch linked worktrees safe Stale and unmerged ones info Kept', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const repo = makeRepo(workspace, 'app');
    const staleMerged = path.join(repo, '.worktrees', 'stale-merged');
    const staleGone = path.join(repo, '.worktrees', 'stale-gone');
    const activeWt = path.join(repo, '.worktrees', 'active');
    writeBytes(path.join(staleMerged, 'work.bin'), 700);
    writeBytes(path.join(staleGone, 'work.bin'), 400);
    writeBytes(path.join(activeWt, 'work.bin'), 200);

    const { items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [repo]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/merged', 'feat/unmerged'],
          merged: ['main', 'feat/merged'],
          worktrees: [
            { path: repo, branch: 'main' },
            { path: staleMerged, branch: 'feat/merged' },
            { path: staleGone, branch: 'feat/deleted' },
            { path: activeWt, branch: 'feat/unmerged' },
          ],
        },
      },
    });

    expect(itemByPath(items, display(home, staleMerged))).toMatchObject({
      meta: 'Stale linked worktree — feat/merged merged into main',
      size: 700,
      status: 'safe',
      statusLabel: 'Stale',
    });
    expect(itemByPath(items, display(home, staleGone))).toMatchObject({
      meta: 'Stale linked worktree — branch feat/deleted is gone',
      size: 400,
      status: 'safe',
      statusLabel: 'Stale',
    });
    expect(itemByPath(items, display(home, activeWt))).toMatchObject({
      meta: 'Linked worktree — branch feat/unmerged not merged',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(
      items.some((item) => item.path === display(home, activeWt) && item.status === 'safe'),
    ).toBe(false);
  });

  it('classifies merged local branches safe only when not checked out and never default or Project Branch', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const repo = makeRepo(workspace, 'app');

    const { items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [repo]: {
          originHead: null,
          branches: [
            'main',
            'feat/teal-kyoto-otter',
            'feat/merged',
            'feat/checked',
            'feat/unmerged',
          ],
          merged: ['main', 'feat/teal-kyoto-otter', 'feat/merged', 'feat/checked'],
          worktrees: [{ path: repo, branch: 'feat/checked' }],
        },
      },
    });

    expect(itemByPath(items, branchPath(home, repo, 'main'))).toMatchObject({
      meta: 'Default branch — never offered for cleanup',
      size: 0,
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemByPath(items, branchPath(home, repo, 'feat/teal-kyoto-otter'))).toMatchObject({
      meta: 'Project Branch — default and Project Branches are never offered for cleanup',
      size: 0,
      status: 'info',
      statusLabel: 'Kept',
    });
    const mergedItem = itemByPath(items, branchPath(home, repo, 'feat/merged'));
    expect(mergedItem).toMatchObject({
      path: branchPath(home, repo, 'feat/merged'),
      meta: 'Merged branch — fully merged into main, not checked out anywhere',
      size: 0,
      status: 'safe',
      statusLabel: 'Merged',
    });
    expect(typeof mergedItem?.id).toBe('string');
    expect(itemByPath(items, branchPath(home, repo, 'feat/checked'))).toMatchObject({
      meta: 'Merged branch — checked out in a worktree',
      status: 'info',
      statusLabel: 'Kept',
    });
    const unmergedItem = itemByPath(items, branchPath(home, repo, 'feat/unmerged'));
    expect(unmergedItem).toMatchObject({
      path: branchPath(home, repo, 'feat/unmerged'),
      meta: 'Unmerged local branch',
      size: 0,
      status: 'report',
      statusLabel: 'Report only',
      command: `git -C '${repo}' branch -D 'feat/unmerged'`,
    });
    expect(typeof unmergedItem?.id).toBe('string');
  });

  it('resolves the default branch from origin HEAD and falls back to main or master', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const trunkRepo = makeRepo(workspace, 'trunk-repo');
    const legacyRepo = makeRepo(workspace, 'legacy-repo');

    const { items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [trunkRepo]: {
          originHead: 'origin/trunk',
          branches: ['trunk', 'feat/done'],
          merged: ['trunk', 'feat/done'],
          worktrees: [{ path: trunkRepo, branch: 'trunk' }],
        },
        [legacyRepo]: {
          originHead: null,
          branches: ['master', 'feat/unmerged'],
          merged: ['master'],
          worktrees: [{ path: legacyRepo, branch: 'master' }],
        },
      },
    });

    expect(itemByPath(items, branchPath(home, trunkRepo, 'trunk'))).toMatchObject({
      meta: 'Default branch — never offered for cleanup',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemByPath(items, branchPath(home, trunkRepo, 'feat/done'))).toMatchObject({
      meta: 'Merged branch — fully merged into trunk, not checked out anywhere',
      status: 'safe',
      statusLabel: 'Merged',
    });
    expect(itemByPath(items, branchPath(home, legacyRepo, 'master'))).toMatchObject({
      meta: 'Default branch — never offered for cleanup',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemByPath(items, branchPath(home, legacyRepo, 'feat/unmerged'))).toMatchObject({
      meta: 'Unmerged local branch',
      status: 'report',
      statusLabel: 'Report only',
    });
  });

  it('includes active and archived Project Directories and never lists repos outside them', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const activeDir = makeProjectDir(home, 'active');
    const archivedDir = makeProjectDir(home, 'archived');
    const outsideDir = makeProjectDir(home, 'outside');
    const activeRepo = makeRepo(activeDir, 'one');
    const archivedRepo = makeRepo(archivedDir, 'two');
    const outsideRepo = makeRepo(outsideDir, 'three');

    const { items, calls } = await scanRepos({
      home,
      projectDirectories: [activeDir, archivedDir],
      projects: [
        { directory: activeDir, branch: 'feat/teal-kyoto-otter', archived: false },
        { directory: archivedDir, branch: 'feat/amber-lisbon-otter', archived: true },
      ],
      configs: {
        [activeRepo]: {
          originHead: 'origin/main',
          branches: ['main'],
          merged: ['main'],
          worktrees: [{ path: activeRepo, branch: 'main' }],
        },
        [archivedRepo]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/amber-lisbon-otter'],
          merged: ['main', 'feat/amber-lisbon-otter'],
          worktrees: [{ path: archivedRepo, branch: 'main' }],
        },
        [outsideRepo]: {
          originHead: 'origin/main',
          branches: ['main'],
          merged: ['main'],
          worktrees: [{ path: outsideRepo, branch: 'main' }],
        },
      },
    });

    expect(itemByPath(items, display(home, activeRepo))).toMatchObject({
      meta: 'Nothing left behind — no stale worktrees or branches',
      status: 'info',
      statusLabel: 'Clean',
    });
    expect(itemByPath(items, display(home, archivedRepo))).toMatchObject({
      meta: 'Nothing left behind — no stale worktrees or branches',
      status: 'info',
      statusLabel: 'Clean',
    });
    expect(
      itemByPath(items, branchPath(home, archivedRepo, 'feat/amber-lisbon-otter')),
    ).toMatchObject({
      meta: 'Project Branch — default and Project Branches are never offered for cleanup',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(items.some((item) => item.path.includes(outsideRepo))).toBe(false);
    expect(calls.some((call) => call.cwd === outsideRepo)).toBe(false);
    expect(calls.some((call) => call.cwd === archivedRepo)).toBe(true);
  });

  it('degrades to empty or unknown entries when git fails, is missing or directories are absent', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const failedRepo = makeRepo(workspace, 'failed');
    const missingRepo = makeRepo(workspace, 'missing');
    const absentDir = path.join(home, 'absent');

    const failed = await scanRepos({
      home,
      projectDirectories: [workspace, absentDir],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [failedRepo]: { failAll: true },
        [missingRepo]: { missing: true },
      },
    });
    expect(failed.items).toEqual([]);

    const noWorktrees = makeRepo(workspace, 'no-worktrees');
    const worktreeFailed = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: true }],
      configs: {
        [noWorktrees]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/unmerged'],
          merged: ['main'],
          worktrees: null,
        },
      },
    });
    expect(worktreeFailed.items).toEqual([]);

    const noMerged = makeRepo(workspace, 'no-merged');
    const mergedFailed = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [noMerged]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/x'],
          merged: null,
          worktrees: [{ path: noMerged, branch: 'main' }],
        },
      },
    });
    expect(itemByPath(mergedFailed.items, branchPath(home, noMerged, 'main'))).toMatchObject({
      meta: 'Default branch — never offered for cleanup',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(itemByPath(mergedFailed.items, branchPath(home, noMerged, 'feat/x'))).toMatchObject({
      meta: 'Local branch — merge status unknown',
      status: 'info',
      statusLabel: 'Kept',
    });
    expect(mergedFailed.items.filter((item) => item.status !== 'info')).toEqual([]);

    const emptyOutputRepo = makeRepo(workspace, 'empty-output');
    const emptyOutput = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [emptyOutputRepo]: {
          originHead: 'origin/main',
          branches: [],
          merged: [],
          worktrees: [],
        },
      },
    });
    expect(emptyOutput.items).toEqual([]);
  });

  it('quotes copyable branch commands for Project Directories and branches with quotes and spaces', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const repo = makeRepo(workspace, "my 'repo' dir");
    const branch = "feat/o'hara";
    const { items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [repo]: {
          originHead: 'origin/main',
          branches: ['main', branch],
          merged: ['main'],
          worktrees: [{ path: repo, branch: 'main' }],
        },
      },
    });

    const item = itemByPath(items, branchPath(home, repo, branch));
    expect(item).toMatchObject({ status: 'report', statusLabel: 'Report only' });
    expect(item?.command).toContain(`-C '${repo.replaceAll("'", "'\\''")}'`);
    expect(item?.command).toContain("branch -D 'feat/o'\\''hara'");
  });

  it('feeds counts, sizes, safe tags and reported totals from the Repos group', async () => {
    const home = tempDir('pocockpit-footprint-repos-');
    const workspace = makeProjectDir(home, 'workspace');
    const repo = makeRepo(workspace, 'app');
    const orphanDir = path.join(repo, '.worktrees', 'orphan');
    const staleDir = path.join(repo, '.worktrees', 'stale');
    writeBytes(path.join(orphanDir, 'a.bin'), 300);
    writeBytes(path.join(staleDir, 'b.bin'), 200);

    const { report, items } = await scanRepos({
      home,
      projectDirectories: [workspace],
      projects: [{ directory: workspace, branch: 'feat/teal-kyoto-otter', archived: false }],
      configs: {
        [repo]: {
          originHead: 'origin/main',
          branches: ['main', 'feat/teal-kyoto-otter', 'feat/done', 'feat/unmerged'],
          merged: ['main', 'feat/done'],
          worktrees: [
            { path: repo, branch: 'main' },
            { path: staleDir, branch: 'feat/gone' },
          ],
        },
      },
    });

    expect(items.map((item) => item.statusLabel)).toEqual(
      expect.arrayContaining(['Orphan', 'Stale', 'Merged', 'Report only', 'Kept']),
    );
    expect(footprintGroupStats(report, 'repos')).toEqual({
      count: 6,
      bytes: 500,
      safeCount: 3,
      safeBytes: 500,
      reportBytes: 0,
    });
    expect(footprintReportTotals(report)).toEqual({
      count: 6,
      bytes: 500,
      safeCount: 3,
      safeBytes: 500,
      reportBytes: 0,
    });
    const parsed = parseFootprintReport(report);
    expect(parsed).not.toBeNull();
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });
});

describe('Footprint Repos wiring', () => {
  it('wires the app-state Project catalog and git CommandRunner in the main entry', () => {
    const indexSource = readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8');
    expect(indexSource).toContain('runGit: runCommand,');
    expect(indexSource).toContain('projectCatalog: () => {');
    expect(indexSource).toContain('directory: project.directory,');
    expect(indexSource).toContain('branch: project.branch,');
    expect(indexSource).toContain('archived: project.archived,');
    expect(indexSource).not.toContain('!project.archived');
  });
});
