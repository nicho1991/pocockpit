import { execFile } from 'node:child_process';
import { join } from 'node:path';

import { discoverRepos } from './repo-discovery';
import type { DiscoveredRepo, RepoDiscoveryDeps } from './repo-discovery';
import type { ProjectRecord } from '../shared/project';

import { pullRequestStatus } from '../shared/project-repos';
import type {
  ProjectPullRequest,
  ProjectRepoState,
  ProjectReposSnapshot,
  PullRequestStatus,
} from '../shared/project-repos';

export interface CommandResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly missing: boolean;
}

export type CommandRunner = (
  command: string,
  args: readonly string[],
  cwd: string,
) => Promise<CommandResult>;

const GH_TIMEOUT_MS = 8000;
const GH_MAX_BUFFER = 4 * 1024 * 1024;

export function runCommand(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args],
      { cwd, timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER },
      (error, stdout, stderr) => {
        if (error !== null) {
          const code = (error as NodeJS.ErrnoException).code;
          resolve({
            ok: false,
            stdout: typeof stdout === 'string' ? stdout : '',
            stderr: typeof stderr === 'string' ? stderr : error.message,
            missing: code === 'ENOENT',
          });
          return;
        }
        resolve({
          ok: true,
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          missing: false,
        });
      },
    );
  });
}

const GH_PR_LIST_FIELDS =
  'number,title,isDraft,state,url,headRefName,baseRefName,updatedAt,mergedAt';

interface GhPullRequestJson {
  readonly number?: unknown;
  readonly title?: unknown;
  readonly isDraft?: unknown;
  readonly state?: unknown;
  readonly url?: unknown;
  readonly headRefName?: unknown;
  readonly baseRefName?: unknown;
  readonly updatedAt?: unknown;
}

function parseGhPullRequests(stdout: string): ProjectPullRequest[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: ProjectPullRequest[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as GhPullRequestJson;
    const number = record.number;
    const title = record.title;
    const state = record.state;
    const url = record.url;
    if (typeof number !== 'number' || typeof title !== 'string' || typeof url !== 'string') {
      continue;
    }
    if (state !== 'OPEN' && state !== 'MERGED' && state !== 'CLOSED') {
      continue;
    }
    result.push({
      number,
      title,
      draft: record.isDraft === true,
      state: state === 'OPEN' ? 'open' : state === 'MERGED' ? 'merged' : 'closed',
      url,
      headRefName: typeof record.headRefName === 'string' ? record.headRefName : '',
      baseRefName: typeof record.baseRefName === 'string' ? record.baseRefName : '',
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
    });
  }
  return result;
}

export interface ProjectRepoDeps extends RepoDiscoveryDeps {
  readonly run?: CommandRunner;
}

export async function listPullRequestsForRepo(
  repoPath: string,
  branch: string,
  run: CommandRunner = runCommand,
): Promise<{ readonly available: boolean; readonly pullRequests: readonly ProjectPullRequest[] }> {
  const result = await run(
    'gh',
    [
      'pr',
      'list',
      '--head',
      branch,
      '--state',
      'all',
      '--json',
      GH_PR_LIST_FIELDS,
      '--limit',
      '50',
    ],
    repoPath,
  );
  if (!result.ok) {
    return { available: false, pullRequests: [] };
  }
  return { available: true, pullRequests: parseGhPullRequests(result.stdout) };
}

function addBranchName(names: Set<string>, name: string): void {
  if (name.length === 0) {
    return;
  }
  names.add(name);
  const slash = name.indexOf('/');
  if (slash > 0) {
    names.add(name.slice(slash + 1));
  }
}

export async function listBranchNames(
  repoPath: string,
  run: CommandRunner = runCommand,
): Promise<readonly string[]> {
  const result = await run(
    'git',
    ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'],
    repoPath,
  );
  if (!result.ok) {
    return [];
  }
  const names = new Set<string>();
  for (const line of result.stdout.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed.startsWith('refs/heads/')) {
      names.add(trimmed.slice('refs/heads/'.length));
      continue;
    }
    if (trimmed.startsWith('refs/remotes/')) {
      addBranchName(names, trimmed.slice('refs/remotes/'.length));
      continue;
    }
    addBranchName(names, trimmed);
  }
  return [...names];
}

function repoPathFor(directory: string, repo: DiscoveredRepo): string {
  return repo.relativePath.length === 0 ? directory : join(directory, repo.relativePath);
}

export async function branchExistsInRepo(
  repoPath: string,
  branch: string,
  run: CommandRunner = runCommand,
): Promise<boolean> {
  const names = await listBranchNames(repoPath, run);
  return names.includes(branch);
}

export async function collectTakenBranches(
  directory: string | null | undefined,
  deps: ProjectRepoDeps = {},
): Promise<readonly string[]> {
  if (directory === null || directory === undefined || directory.trim().length === 0) {
    return [];
  }
  const run = deps.run ?? runCommand;
  const repos = discoverRepos(directory, deps);
  const taken = new Set<string>();
  for (const repo of repos) {
    for (const name of await listBranchNames(repoPathFor(directory, repo), run)) {
      taken.add(name);
    }
  }
  return [...taken];
}

export async function readProjectRepos(
  project: ProjectRecord,
  deps: ProjectRepoDeps = {},
): Promise<ProjectReposSnapshot> {
  const directory = project.directory;
  const branch = project.branch;
  if (directory === null || branch === null) {
    return {
      projectId: project.id,
      branch,
      directory,
      repos: [],
      pullRequestsUnavailable: false,
    };
  }
  const run = deps.run ?? runCommand;
  const discovered: readonly DiscoveredRepo[] = discoverRepos(directory, deps);
  const baseline = new Set(project.initialRepoPaths);
  const repos: ProjectRepoState[] = [];
  let pullRequestsUnavailable = false;
  for (const repo of discovered) {
    const repoPath = repoPathFor(directory, repo);
    const inBaseline = baseline.has(repo.relativePath);
    const conflict = !inBaseline && (await branchExistsInRepo(repoPath, branch, run));
    let pullRequests: readonly ProjectPullRequest[] = [];
    if (!conflict) {
      const listed = await listPullRequestsForRepo(repoPath, branch, run);
      if (!listed.available) {
        pullRequestsUnavailable = true;
      }
      pullRequests = [...listed.pullRequests].sort((a, b) => {
        const rank = (status: PullRequestStatus): number => (status === 'merged' ? 1 : 0);
        return rank(pullRequestStatus(a)) - rank(pullRequestStatus(b));
      });
    }
    repos.push({
      name: repo.name,
      relativePath: repo.relativePath,
      conflict,
      pullRequests,
    });
  }
  return {
    projectId: project.id,
    branch,
    directory,
    repos,
    pullRequestsUnavailable,
  };
}
