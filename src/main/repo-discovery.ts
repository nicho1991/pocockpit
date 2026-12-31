import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

export interface DiscoveredRepo {
  readonly name: string;
  readonly relativePath: string;
}

export interface RepoDiscoveryDeps {
  readonly readdir?: (directory: string) => readonly string[];
  readonly isDirectory?: (path: string) => boolean;
  readonly hasGitEntry?: (path: string) => boolean;
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.worktrees']);

function defaultReadDirectory(directory: string): readonly string[] {
  try {
    return readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function defaultIsDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function defaultHasGitEntry(path: string): boolean {
  return existsSync(join(path, '.git'));
}

function isSkippedDirectoryName(name: string): boolean {
  return name.length === 0 || name.startsWith('.') || SKIPPED_DIRECTORIES.has(name);
}

export function discoverRepos(
  directory: string,
  deps: RepoDiscoveryDeps = {},
): readonly DiscoveredRepo[] {
  const readDirectory = deps.readdir ?? defaultReadDirectory;
  const isDirectory = deps.isDirectory ?? defaultIsDirectory;
  const hasGitEntry = deps.hasGitEntry ?? defaultHasGitEntry;
  if (directory.trim().length === 0 || !isDirectory(directory)) {
    return [];
  }
  const repos: DiscoveredRepo[] = [];
  if (hasGitEntry(directory)) {
    repos.push({ name: basename(directory), relativePath: '' });
  }
  for (const entry of readDirectory(directory)) {
    if (isSkippedDirectoryName(entry)) {
      continue;
    }
    const childPath = join(directory, entry);
    if (!isDirectory(childPath) || !hasGitEntry(childPath)) {
      continue;
    }
    repos.push({ name: entry, relativePath: entry });
  }
  return [...repos].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
