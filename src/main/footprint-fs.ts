import { join, resolve } from 'node:path';

export interface FootprintFsReader {
  readonly listDirectory: (path: string) => readonly string[];
  readonly isDirectory: (path: string) => boolean;
  readonly sizeOf: (path: string) => number;
}

export interface FootprintFsFileReader extends FootprintFsReader {
  readonly isFile: (path: string) => boolean;
}

export function displayPath(path: string, home: string): string {
  const normalizedHome = home.replace(/\/+$/u, '');
  if (normalizedHome.length === 0) {
    return path;
  }
  if (path === normalizedHome) {
    return '~';
  }
  return path.startsWith(`${normalizedHome}/`) ? `~${path.slice(normalizedHome.length)}` : path;
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/gu, `'\\''`)}'`;
}

export function listEntries(
  fileSystem: Pick<FootprintFsReader, 'listDirectory'>,
  directory: string,
): string[] {
  try {
    return [...fileSystem.listDirectory(directory)];
  } catch {
    return [];
  }
}

export function safeIsDirectory(
  fileSystem: Pick<FootprintFsReader, 'isDirectory'>,
  path: string,
): boolean {
  try {
    return fileSystem.isDirectory(path);
  } catch {
    return false;
  }
}

export function safeIsFile(
  fileSystem: Pick<FootprintFsFileReader, 'isFile'>,
  path: string,
): boolean {
  try {
    return fileSystem.isFile(path);
  } catch {
    return false;
  }
}

export function safeSizeOf(fileSystem: Pick<FootprintFsReader, 'sizeOf'>, path: string): number {
  try {
    return fileSystem.sizeOf(path);
  } catch {
    return 0;
  }
}

export function directorySizeExcluding(
  fileSystem: FootprintFsFileReader,
  directory: string,
  excludedPath: string | null,
): number {
  const excluded = excludedPath === null ? null : resolve(excludedPath);
  let total = 0;
  for (const entry of listEntries(fileSystem, directory)) {
    const target = join(directory, entry);
    if (excluded !== null && resolve(target) === excluded) {
      continue;
    }
    if (safeIsDirectory(fileSystem, target)) {
      total += directorySizeExcluding(fileSystem, target, excludedPath);
    } else {
      total += safeSizeOf(fileSystem, target);
    }
  }
  return total;
}
