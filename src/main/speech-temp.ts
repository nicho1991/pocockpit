import { chmodSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const VOICE_TEMP_DIRECTORY_NAME = 'pocockpit-voice';

export function prepareVoiceTempDirectory(baseDirectory: string): string {
  const directory = join(baseDirectory, VOICE_TEMP_DIRECTORY_NAME);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  for (const entry of readdirSync(directory)) {
    rmSync(join(directory, entry), { force: true });
  }
  return directory;
}
