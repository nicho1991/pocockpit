import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export function findCommand(command, env) {
  const pathValue = env['PATH'] ?? '';
  for (const directory of pathValue.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    const candidate = join(directory, command);
    try {
      if (!statSync(candidate).isFile()) {
        continue;
      }
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}
