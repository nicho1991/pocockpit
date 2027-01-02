import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const indexSource = readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');

describe('Speech Model main-process wiring', () => {
  it('creates the manager under the app config whisper directory and verifies at startup', () => {
    expect(indexSource).toMatch(
      /createSpeechModelManager\(\{\s*modelDirectory:\s*speechDirectory,\s*\}\)/,
    );
    expect(indexSource).toContain(
      'const speechDirectory = join(userDataDir, SPEECH_MODEL_DIRECTORY_NAME);',
    );
    expect(indexSource).toContain('void speechManager.initialize()');
  });

  it('registers the Speech bridge for the main window and disposes it on shutdown', () => {
    expect(indexSource).toMatch(
      /registerSpeechBridge\(\s*ipcMain,\s*\(\)\s*=>\s*mainWindow,\s*speechManager,\s*speechVoice,\s*\)/,
    );
    expect(indexSource).toContain('speechBridge.dispose()');
    expect(indexSource).toContain('speechManager.shutdown()');
  });
});

describe('Voice Input main-process wiring', () => {
  it('creates the voice controller with the local Speech Model and the bundled transcriber', () => {
    expect(indexSource).toMatch(
      /createSpeechVoiceController\(\{\s*modelPath:\s*join\(speechDirectory,\s*SPEECH_MODEL_FILE_NAME\),/,
    );
    expect(indexSource).toMatch(
      /transcriberPath:\s*resolveTranscriberPath\(\[\s*join\(\s*app\.getAppPath\(\),\s*'assets',\s*SPEECH_TRANSCRIBER_ASSETS_DIRECTORY_NAME,\s*SPEECH_TRANSCRIBER_BINARY_NAME,\s*\),\s*join\(\s*process\.resourcesPath,\s*'assets',\s*SPEECH_TRANSCRIBER_ASSETS_DIRECTORY_NAME,\s*SPEECH_TRANSCRIBER_BINARY_NAME,\s*\),\s*\]\)/,
    );
    expect(indexSource).toContain('temporaryDirectory: prepareVoiceTempDirectory(tmpdir())');
  });

  it('cancels Voice Input when the window goes away or the renderer reloads', () => {
    expect(indexSource).toMatch(/did-start-navigation[\s\S]*speechVoice\.cancel\(\)/);
  });

  it('cancels Voice Input on shutdown', () => {
    expect(indexSource).toContain('speechVoice.shutdown()');
  });
});
