import { join, resolve } from 'node:path';

import { FOOTPRINT_REPORT_STATUS_LABEL } from '../shared/footprint';
import type { FootprintItem } from '../shared/footprint';
import {
  displayPath,
  listEntries as safeList,
  safeIsDirectory,
  safeSizeOf as safeSize,
  shellQuote,
} from './footprint-fs';
import type { FootprintFsReader } from './footprint-fs';
import { discoverRepos } from './repo-discovery';
import type { CommandResult, CommandRunner } from './project-repos';

export interface FootprintProject {
  readonly directory: string | null;
  readonly branch: string | null;
  readonly archived: boolean;
}

interface FootprintReposScanOptions {
  readonly projectDirectories: () => readonly string[];
  readonly projectCatalog?: (() => readonly FootprintProject[]) | undefined;
  readonly run: CommandRunner;
  readonly fileSystem: FootprintFsReader;
  readonly home: string;
}

interface WorktreeEntry {
  readonly path: string;
  readonly branch: string | null;
  readonly detached: boolean;
  readonly bare: boolean;
}

interface DraftWorktree {
  path?: string;
  branch?: string | null;
  detached?: boolean;
  bare?: boolean;
}

interface ProjectDirectoryInfo {
  readonly directories: readonly string[];
  readonly branchesByDirectory: ReadonlyMap<string, ReadonlySet<string>>;
}

const REPO_META = {
  orphanDir: 'Orphan dir — not listed by git worktree list',
  unmergedBranch: 'Unmerged local branch',
  projectBranch: 'Project Branch — default and Project Branches are never offered for cleanup',
  defaultBranch: 'Default branch — never offered for cleanup',
  mergedCheckedOut: 'Merged branch — checked out in a worktree',
  mergeUnknown: 'Local branch — merge status unknown',
  cleanRepo: 'Nothing left behind — no stale worktrees or branches',
  detachedWorktree: 'Linked worktree — detached HEAD',
  defaultWorktree: 'Linked worktree — default branch',
  unknownWorktree: 'Linked worktree — merge status unknown',
} as const;

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function branchDisplayPath(repoPath: string, branch: string, home: string): string {
  return `${displayPath(repoPath, home)} — ${branch}`;
}

async function runGit(
  run: CommandRunner,
  args: readonly string[],
  cwd: string,
): Promise<CommandResult | null> {
  try {
    const result = await run('git', args, cwd);
    return result.ok ? result : null;
  } catch {
    return null;
  }
}

function refLinesToNames(stdout: string): Set<string> {
  const names = new Set<string>();
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (line.startsWith('refs/heads/')) {
      const name = line.slice('refs/heads/'.length);
      if (name.length > 0) {
        names.add(name);
      }
    }
  }
  return names;
}

async function listLocalBranches(
  run: CommandRunner,
  repoPath: string,
): Promise<ReadonlySet<string> | null> {
  const result = await runGit(run, ['for-each-ref', '--format=%(refname)', 'refs/heads'], repoPath);
  if (result === null) {
    return null;
  }
  const branches = refLinesToNames(result.stdout);
  return branches.size === 0 ? null : branches;
}

async function resolveDefaultBranch(
  run: CommandRunner,
  repoPath: string,
  localBranches: ReadonlySet<string>,
): Promise<string | null> {
  const result = await runGit(
    run,
    ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'],
    repoPath,
  );
  if (result !== null) {
    const first = result.stdout
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    if (first !== undefined) {
      const name = first.startsWith('origin/') ? first.slice('origin/'.length) : first;
      if (name.length > 0) {
        return name;
      }
    }
  }
  if (localBranches.has('main')) {
    return 'main';
  }
  if (localBranches.has('master')) {
    return 'master';
  }
  return null;
}

async function listMergedBranches(
  run: CommandRunner,
  repoPath: string,
  defaultBranch: string,
): Promise<ReadonlySet<string> | null> {
  const result = await runGit(
    run,
    ['for-each-ref', `--merged=${defaultBranch}`, '--format=%(refname)', 'refs/heads'],
    repoPath,
  );
  return result === null ? null : refLinesToNames(result.stdout);
}

function parseWorktreeList(stdout: string): readonly WorktreeEntry[] {
  const entries: WorktreeEntry[] = [];
  let current: DraftWorktree | null = null;
  const finish = (): void => {
    if (current?.path !== undefined) {
      entries.push({
        path: current.path,
        branch: current.branch ?? null,
        detached: current.detached === true,
        bare: current.bare === true,
      });
    }
    current = null;
  };
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.replace(/\r$/u, '');
    if (line.trim().length === 0) {
      finish();
      continue;
    }
    if (line.startsWith('worktree ')) {
      finish();
      current = { path: line.slice('worktree '.length) };
      continue;
    }
    if (current === null) {
      continue;
    }
    if (line.startsWith('branch ')) {
      const ref = line.slice('branch '.length).trim();
      current.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      continue;
    }
    if (line === 'detached') {
      current.detached = true;
      continue;
    }
    if (line === 'bare') {
      current.bare = true;
    }
  }
  finish();
  return entries;
}

async function listWorktrees(
  run: CommandRunner,
  repoPath: string,
): Promise<readonly WorktreeEntry[] | null> {
  const result = await runGit(run, ['worktree', 'list', '--porcelain'], repoPath);
  if (result === null) {
    return null;
  }
  const entries = parseWorktreeList(result.stdout);
  return entries.length === 0 ? null : entries;
}

function readProjectCatalog(
  projectCatalog: (() => readonly FootprintProject[]) | undefined,
): readonly FootprintProject[] | null {
  if (projectCatalog === undefined) {
    return null;
  }
  try {
    return projectCatalog();
  } catch {
    return null;
  }
}

function projectDirectoryInfo(projects: readonly FootprintProject[]): ProjectDirectoryInfo {
  const branchesByDirectory = new Map<string, Set<string>>();
  for (const project of projects) {
    const directory = project.directory;
    if (directory === null || directory.trim().length === 0) {
      continue;
    }
    const branches = branchesByDirectory.get(directory) ?? new Set<string>();
    if (project.branch !== null && project.branch.trim().length > 0) {
      branches.add(project.branch);
    }
    branchesByDirectory.set(directory, branches);
  }
  const directories = [...branchesByDirectory.keys()].sort(compareStrings);
  return { directories, branchesByDirectory };
}

function readProjectDirectories(lookup: () => readonly string[]): readonly string[] {
  try {
    const directories = lookup().filter(
      (directory) => typeof directory === 'string' && directory.trim().length > 0,
    );
    return [...new Set(directories)].sort(compareStrings);
  } catch {
    return [];
  }
}

interface RepoScanDeps {
  readonly run: CommandRunner;
  readonly fileSystem: FootprintFsReader;
  readonly home: string;
}

interface ItemClassification {
  readonly meta: string;
  readonly status: FootprintItem['status'];
  readonly statusLabel: FootprintItem['statusLabel'];
  readonly command?: string;
}

interface WorktreeItemBase {
  readonly repoPath: string;
  readonly targetPath: string;
  readonly path: string;
  readonly size: number;
  readonly idPrefix: string;
}

function classifiedItem(
  base: { readonly id: string; readonly path: string; readonly size: number },
  classification: ItemClassification,
): FootprintItem {
  return { ...base, ...classification };
}

function worktreeItem(base: WorktreeItemBase, classification: ItemClassification): FootprintItem {
  return classifiedItem(
    {
      id: `${base.idPrefix}-${encodeURIComponent(base.repoPath)}:${encodeURIComponent(base.targetPath)}`,
      path: base.path,
      size: base.size,
    },
    classification,
  );
}

function classifyLinkedWorktree(
  entry: WorktreeEntry,
  localBranches: ReadonlySet<string> | null,
  defaultBranch: string | null,
  mergedBranches: ReadonlySet<string> | null,
): ItemClassification {
  const branch = entry.branch;
  if (entry.detached || branch === null) {
    return { meta: REPO_META.detachedWorktree, status: 'info', statusLabel: 'Kept' };
  }
  if (localBranches === null) {
    return { meta: REPO_META.unknownWorktree, status: 'info', statusLabel: 'Kept' };
  }
  if (!localBranches.has(branch)) {
    return {
      meta: `Stale linked worktree — branch ${branch} is gone`,
      status: 'safe',
      statusLabel: 'Stale',
    };
  }
  if (defaultBranch !== null && branch !== defaultBranch && mergedBranches?.has(branch) === true) {
    return {
      meta: `Stale linked worktree — ${branch} merged into ${defaultBranch}`,
      status: 'safe',
      statusLabel: 'Stale',
    };
  }
  if (branch === defaultBranch) {
    return { meta: REPO_META.defaultWorktree, status: 'info', statusLabel: 'Kept' };
  }
  if (mergedBranches === null) {
    return { meta: REPO_META.unknownWorktree, status: 'info', statusLabel: 'Kept' };
  }
  return {
    meta: `Linked worktree — branch ${branch} not merged`,
    status: 'info',
    statusLabel: 'Kept',
  };
}

function classifyLocalBranch(
  branch: string,
  repoPath: string,
  defaultBranch: string,
  projectBranches: ReadonlySet<string>,
  mergedBranches: ReadonlySet<string> | null,
  checkedOutBranches: ReadonlySet<string>,
): ItemClassification {
  if (branch === defaultBranch) {
    return { meta: REPO_META.defaultBranch, status: 'info', statusLabel: 'Kept' };
  }
  if (projectBranches.has(branch)) {
    return { meta: REPO_META.projectBranch, status: 'info', statusLabel: 'Kept' };
  }
  if (mergedBranches === null) {
    return { meta: REPO_META.mergeUnknown, status: 'info', statusLabel: 'Kept' };
  }
  if (mergedBranches.has(branch)) {
    if (checkedOutBranches.has(branch)) {
      return { meta: REPO_META.mergedCheckedOut, status: 'info', statusLabel: 'Kept' };
    }
    return {
      meta: `Merged branch — fully merged into ${defaultBranch}, not checked out anywhere`,
      status: 'safe',
      statusLabel: 'Merged',
    };
  }
  return {
    meta: REPO_META.unmergedBranch,
    status: 'report',
    statusLabel: FOOTPRINT_REPORT_STATUS_LABEL,
    command: `git -C ${shellQuote(repoPath)} branch -D ${shellQuote(branch)}`,
  };
}

async function scanRepo(
  repoPath: string,
  projectBranches: ReadonlySet<string> | null,
  deps: RepoScanDeps,
): Promise<readonly FootprintItem[]> {
  const { run, fileSystem, home } = deps;
  const localBranches = await listLocalBranches(run, repoPath);
  const defaultBranch =
    localBranches === null ? null : await resolveDefaultBranch(run, repoPath, localBranches);
  const worktrees = await listWorktrees(run, repoPath);
  const mergedBranches =
    defaultBranch === null ? null : await listMergedBranches(run, repoPath, defaultBranch);
  const items: FootprintItem[] = [];

  if (worktrees !== null) {
    const listedPaths = new Set(worktrees.map((entry) => resolve(entry.path)));
    const worktreeRoot = join(repoPath, '.worktrees');
    const orphanNames = [...safeList(fileSystem, worktreeRoot)].sort(compareStrings);
    for (const name of orphanNames) {
      const orphanPath = join(worktreeRoot, name);
      if (!safeIsDirectory(fileSystem, orphanPath) || listedPaths.has(resolve(orphanPath))) {
        continue;
      }
      items.push(
        worktreeItem(
          {
            idPrefix: 'repo-orphan',
            repoPath,
            targetPath: orphanPath,
            path: displayPath(orphanPath, home),
            size: safeSize(fileSystem, orphanPath),
          },
          { meta: REPO_META.orphanDir, status: 'safe', statusLabel: 'Orphan' },
        ),
      );
    }
  }

  const checkedOutBranches = new Set<string>();
  if (worktrees !== null) {
    for (const entry of worktrees) {
      if (entry.branch !== null) {
        checkedOutBranches.add(entry.branch);
      }
    }
    const repoResolved = resolve(repoPath);
    const linked = worktrees
      .filter((entry, index) => index > 0 && !entry.bare && resolve(entry.path) !== repoResolved)
      .sort((left, right) => compareStrings(left.path, right.path));
    for (const entry of linked) {
      items.push(
        worktreeItem(
          {
            idPrefix: 'repo-worktree',
            repoPath,
            targetPath: resolve(entry.path),
            path: displayPath(entry.path, home),
            size: safeSize(fileSystem, entry.path),
          },
          classifyLinkedWorktree(entry, localBranches, defaultBranch, mergedBranches),
        ),
      );
    }
  }

  if (
    localBranches !== null &&
    worktrees !== null &&
    projectBranches !== null &&
    defaultBranch !== null
  ) {
    const sortedBranches = [...localBranches].sort(compareStrings);
    for (const branch of sortedBranches) {
      items.push(
        classifiedItem(
          {
            id: `repo-branch-${encodeURIComponent(repoPath)}:${encodeURIComponent(branch)}`,
            path: branchDisplayPath(repoPath, branch, home),
            size: 0,
          },
          classifyLocalBranch(
            branch,
            repoPath,
            defaultBranch,
            projectBranches,
            mergedBranches,
            checkedOutBranches,
          ),
        ),
      );
    }
  }

  const inspected =
    localBranches !== null &&
    worktrees !== null &&
    projectBranches !== null &&
    defaultBranch !== null &&
    mergedBranches !== null;
  const hasDebris = items.some((item) => item.status === 'safe' || item.status === 'report');
  if (inspected && !hasDebris) {
    items.push(
      classifiedItem(
        {
          id: `repo-clean-${encodeURIComponent(repoPath)}`,
          path: displayPath(repoPath, home),
          size: 0,
        },
        { meta: REPO_META.cleanRepo, status: 'info', statusLabel: 'Clean' },
      ),
    );
  }
  return items;
}

export async function scanFootprintRepos(
  options: FootprintReposScanOptions,
): Promise<readonly FootprintItem[]> {
  const catalog = readProjectCatalog(options.projectCatalog);
  const info = catalog === null ? null : projectDirectoryInfo(catalog);
  const directories =
    info === null ? readProjectDirectories(options.projectDirectories) : info.directories;
  const branchesByDirectory = info === null ? null : info.branchesByDirectory;

  const reposByPath = new Map<string, Set<string>>();
  for (const directory of directories) {
    for (const repo of discoverRepos(directory)) {
      const repoPath =
        repo.relativePath.length === 0 ? directory : join(directory, repo.relativePath);
      const owners = reposByPath.get(repoPath) ?? new Set<string>();
      owners.add(directory);
      reposByPath.set(repoPath, owners);
    }
  }

  const items: FootprintItem[] = [];
  const deps: RepoScanDeps = {
    run: options.run,
    fileSystem: options.fileSystem,
    home: options.home,
  };
  for (const repoPath of [...reposByPath.keys()].sort(compareStrings)) {
    const owners = reposByPath.get(repoPath);
    let projectBranches: ReadonlySet<string> | null = null;
    if (branchesByDirectory !== null && owners !== undefined) {
      const branches = new Set<string>();
      for (const directory of owners) {
        for (const branch of branchesByDirectory.get(directory) ?? []) {
          branches.add(branch);
        }
      }
      projectBranches = branches;
    }
    const repoItems = await scanRepo(repoPath, projectBranches, deps);
    items.push(...repoItems);
  }
  return items;
}
