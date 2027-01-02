import { accessSync, constants as fsConstants, statSync } from 'node:fs';

export function isExecutableFile(path: string): boolean {
  try {
    accessSync(path, fsConstants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function resolveExecutablePath(
  candidates: readonly string[],
  executable: (path: string) => boolean = isExecutableFile,
): string | null {
  for (const candidate of candidates) {
    if (candidate.length > 0 && executable(candidate)) {
      return candidate;
    }
  }
  return null;
}
