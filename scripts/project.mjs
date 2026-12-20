import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const appConfig = JSON.parse(
  readFileSync(path.join(rootDir, 'src', 'shared', 'app-config.json'), 'utf8'),
);
