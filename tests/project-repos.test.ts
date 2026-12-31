import { describe, expect, it } from 'vitest';

import { pullRequestStatus } from '../src/shared/project-repos';
import {
  branchExistsInRepo,
  listBranchNames,
  listPullRequestsForRepo,
  readProjectRepos,
} from '../src/main/project-repos';
import type { CommandRunner } from '../src/main/project-repos';
import type { ProjectRecord } from '../src/shared/project';
import { okCommandResult as ok, projectPullRequestFixture as pr } from './helpers/project-repos';

const project: ProjectRecord = {
  id: 'p_acme',
  name: 'Acme',
  notes: '',
  archived: false,
  directory: '/proj',
  branch: 'feat/teal-kyoto-otter',
  initialRepoPaths: ['stripe_tax'],
};

function discoveryDeps(repoNames: readonly string[]) {
  return {
    readdir: (directory: string) => (directory === '/proj' ? [...repoNames] : []),
    isDirectory: (path: string) =>
      path === '/proj' || repoNames.some((name) => path === `/proj/${name}`),
    hasGitEntry: (path: string) => repoNames.some((name) => path === `/proj/${name}`),
  };
}

describe('PR status mapping and meta', () => {
  it('maps open draft, open ready and merged/closed PRs to Draft/Ready/Merged', () => {
    expect(pullRequestStatus(pr({ draft: true }))).toBe('draft');
    expect(pullRequestStatus(pr({ draft: false }))).toBe('ready');
    expect(pullRequestStatus(pr({ state: 'merged' }))).toBe('merged');
    expect(pullRequestStatus(pr({ state: 'closed', draft: true }))).toBe('merged');
  });
});

describe('git branch name discovery', () => {
  it('recognizes local and remote branches under any remote prefix', async () => {
    const run: CommandRunner = () =>
      Promise.resolve(
        ok(
          [
            'refs/heads/main',
            'refs/heads/feat/already-local',
            'refs/remotes/origin/HEAD',
            'refs/remotes/upstream/feat/teal-kyoto-otter',
            'refs/remotes/fork/feat/amber-lisbon-otter',
          ].join('\n'),
        ),
      );
    const names = await listBranchNames('/proj/repo', run);
    expect(names).toContain('main');
    expect(names).toContain('feat/already-local');
    expect(names).toContain('feat/teal-kyoto-otter');
    expect(names).toContain('feat/amber-lisbon-otter');
    expect(await branchExistsInRepo('/proj/repo', 'feat/teal-kyoto-otter', run)).toBe(true);
  });

  it('fails closed to no branch names when git is unavailable', async () => {
    const run: CommandRunner = () =>
      Promise.resolve({ ok: false, stdout: '', stderr: 'missing', missing: true });
    expect(await listBranchNames('/proj/repo', run)).toEqual([]);
  });
});

describe('gh PR query service', () => {
  it('runs gh with explicit repo cwd and head branch args, mapping JSON to PRs', async () => {
    const calls: { command: string; args: readonly string[]; cwd: string }[] = [];
    const run: CommandRunner = (command, args, cwd) => {
      calls.push({ command, args, cwd });
      return Promise.resolve(
        ok(
          JSON.stringify([
            {
              number: 142,
              title: 'Add payouts',
              isDraft: true,
              state: 'OPEN',
              url: 'https://github.com/acme/stripe_tax/pull/142',
              headRefName: 'feat/teal-kyoto-otter',
              baseRefName: 'main',
              updatedAt: '2025-01-02T00:00:00.000Z',
            },
          ]),
        ),
      );
    };
    const result = await listPullRequestsForRepo('/proj/stripe_tax', 'feat/teal-kyoto-otter', run);
    expect(result.available).toBe(true);
    expect(result.pullRequests).toEqual([pr({ draft: true })]);
    expect(calls[0]?.command).toBe('gh');
    expect(calls[0]?.cwd).toBe('/proj/stripe_tax');
    expect(calls[0]?.args).toContain('--head');
    expect(calls[0]?.args).toContain('feat/teal-kyoto-otter');
  });

  it('yields unavailable rather than throwing when gh is missing or fails', async () => {
    const missing: CommandRunner = () =>
      Promise.resolve({ ok: false, stdout: '', stderr: '', missing: true });
    const failed: CommandRunner = () =>
      Promise.resolve({ ok: false, stdout: '', stderr: 'auth', missing: false });
    expect(await listPullRequestsForRepo('/proj/a', 'feat/x-y-z', missing)).toEqual({
      available: false,
      pullRequests: [],
    });
    expect(await listPullRequestsForRepo('/proj/a', 'feat/x-y-z', failed)).toEqual({
      available: false,
      pullRequests: [],
    });
  });

  it('marks later-discovered repos with the Project Branch as conflicts and clears when branch disappears', async () => {
    let conflictExists = true;
    const run: CommandRunner = (command, _args, cwd) => {
      if (command === 'git') {
        if (cwd === '/proj/new_repo' && conflictExists) {
          return Promise.resolve(ok('feat/teal-kyoto-otter\norigin/feat/teal-kyoto-otter\n'));
        }
        return Promise.resolve(ok('main\n'));
      }
      if (cwd === '/proj/stripe_tax') {
        return Promise.resolve(
          ok(
            JSON.stringify([
              {
                number: 142,
                title: 'Add payouts',
                isDraft: false,
                state: 'OPEN',
                url: 'https://github.com/acme/stripe_tax/pull/142',
                headRefName: 'feat/teal-kyoto-otter',
                baseRefName: 'main',
                updatedAt: '2025-01-02T00:00:00.000Z',
              },
            ]),
          ),
        );
      }
      return Promise.resolve(ok('[]'));
    };
    const deps = { ...discoveryDeps(['stripe_tax', 'new_repo']), run };
    const withConflict = await readProjectRepos(project, deps);
    expect(withConflict.repos.find((repo) => repo.name === 'new_repo')?.conflict).toBe(true);
    expect(withConflict.repos.find((repo) => repo.name === 'new_repo')?.pullRequests).toEqual([]);
    expect(withConflict.repos.find((repo) => repo.name === 'stripe_tax')?.conflict).toBe(false);
    expect(withConflict.pullRequestsUnavailable).toBe(false);

    conflictExists = false;
    const cleared = await readProjectRepos(project, deps);
    expect(cleared.repos.find((repo) => repo.name === 'new_repo')?.conflict).toBe(false);
  });

  it('matches an empty baseline path to the Project Directory repo without conflict', async () => {
    const run: CommandRunner = (command) =>
      Promise.resolve(command === 'git' ? ok('refs/heads/feat/teal-kyoto-otter\n') : ok('[]'));
    const snapshot = await readProjectRepos(
      { ...project, initialRepoPaths: [''] },
      {
        readdir: () => [],
        isDirectory: (path) => path === '/proj',
        hasGitEntry: (path) => path === '/proj',
        run,
      },
    );
    expect(snapshot.repos).toEqual([
      { name: 'proj', relativePath: '', conflict: false, pullRequests: [] },
    ]);
  });

  it('marks pull requests unavailable while keeping repo discovery and conflicts', async () => {
    const run: CommandRunner = (command) => {
      if (command === 'git') {
        return Promise.resolve(ok('main\n'));
      }
      return Promise.resolve({ ok: false, stdout: '', stderr: 'missing', missing: true });
    };
    const snapshot = await readProjectRepos(project, { ...discoveryDeps(['stripe_tax']), run });
    expect(snapshot.pullRequestsUnavailable).toBe(true);
    expect(snapshot.repos.map((repo) => repo.name)).toEqual(['stripe_tax']);
  });
});
