import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const indexSource = readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');

describe('Speech Model main-process wiring', () => {
  it('creates the manager under the app config whisper directory and verifies at startup', () => {
    expect(indexSource).toMatch(
      /createSpeechModelManager\(\{\s*modelDirectory:\s*join\(userDataDir,\s*SPEECH_MODEL_DIRECTORY_NAME\),\s*\}\)/,
    );
    expect(indexSource).toContain('void speechManager.initialize()');
  });

  it('registers the Speech bridge for the main window and disposes it on shutdown', () => {
    expect(indexSource).toMatch(
      /registerSpeechBridge\(ipcMain,\s*\(\)\s*=>\s*mainWindow,\s*speechManager\)/,
    );
    expect(indexSource).toContain('speechBridge.dispose()');
    expect(indexSource).toContain('speechManager.shutdown()');
  });
});
