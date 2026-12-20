import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hooksSourceDir = path.join(rootDir, 'scripts', 'git-hooks');

// --git-path resolves the shared hooks directory from inside git worktrees too.
const hooksDir = path.resolve(
  rootDir,
  execFileSync('git', ['rev-parse', '--git-path', 'hooks'], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim(),
);

mkdirSync(hooksDir, { recursive: true });

for (const hookName of readdirSync(hooksSourceDir)) {
  const destination = path.join(hooksDir, hookName);
  copyFileSync(path.join(hooksSourceDir, hookName), destination);
  chmodSync(destination, 0o755);
  console.log(`Installed git hook ${hookName} -> ${destination}`);
}
