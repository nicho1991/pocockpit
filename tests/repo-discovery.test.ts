import { describe, expect, it } from 'vitest';

import { discoverRepos } from '../src/main/repo-discovery';

function fakeFs(tree: Record<string, readonly string[]>, repos: readonly string[]) {
  const repoSet = new Set(repos);
  return {
    readdir: (directory: string) => tree[directory] ?? [],
    isDirectory: (path: string) =>
      Object.prototype.hasOwnProperty.call(tree, path) || repoSet.has(path),
    hasGitEntry: (path: string) => repoSet.has(path),
  };
}

describe('repo discovery', () => {
  it('discovers the Project Directory itself and sorted child repos, skipping hidden, worktrees and node_modules', () => {
    const deps = fakeFs(
      {
        '/proj': ['zeta', 'alpha', '.hidden', '.worktrees', 'node_modules', 'plain'],
        '/proj/zeta': [],
        '/proj/alpha': [],
        '/proj/plain': [],
      },
      [
        '/proj',
        '/proj/zeta',
        '/proj/alpha',
        '/proj/.hidden',
        '/proj/.worktrees',
        '/proj/node_modules',
      ],
    );
    expect(discoverRepos('/proj', deps)).toEqual([
      { name: 'alpha', relativePath: 'alpha' },
      { name: 'proj', relativePath: '' },
      { name: 'zeta', relativePath: 'zeta' },
    ]);
  });

  it('returns no repos for a missing or blank directory', () => {
    expect(discoverRepos('/missing', fakeFs({}, []))).toEqual([]);
    expect(discoverRepos('  ', fakeFs({}, []))).toEqual([]);
  });
});
