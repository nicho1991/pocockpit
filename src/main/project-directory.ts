import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const STATE_FILE_NAME = 'state.json';

export function resolveStartDirectory(userDataDirectory: string): string {
  const homeDirectory = homedir();
  const lastProject = readLastProject(join(userDataDirectory, STATE_FILE_NAME));
  if (lastProject !== undefined && isDirectory(lastProject)) {
    return lastProject;
  }
  return homeDirectory;
}

function readLastProject(statePath: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null) {
      return undefined;
    }
    const lastProject = (parsed as Record<string, unknown>)['lastProject'];
    return typeof lastProject === 'string' && lastProject.length > 0 ? lastProject : undefined;
  } catch {
    return undefined;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
