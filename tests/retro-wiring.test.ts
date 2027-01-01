import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const indexSource = readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');
const runtimeSource = readFileSync(path.join(root, 'src/main/pi-runtime.ts'), 'utf8');

describe('Retro main-process wiring', () => {
  it('creates the Retro store with app state and shares it with SessionManager', () => {
    expect(indexSource).toMatch(/createRetroStore\(\{\s*appState:\s*stateStore\s*\}\)/);
    expect(indexSource).toMatch(/createSessionManager\(\{[\s\S]*?retros,/);
  });

  it('constructs the Retro Handoff writer under the pi agent dir and shares it with SessionManager', () => {
    expect(indexSource).toMatch(
      /createRetroHandoffWriter\(\{\s*handoffsDir:\s*resolveRetroHandoffsDir\(\),/,
    );
    expect(indexSource).toContain('const piAgentDir = resolvePiAgentDir();');
    expect(indexSource).toMatch(/createSessionManager\(\{[\s\S]*?retroHandoffWriter,/);
  });

  it('registers the Retro bridge for the main window and disposes it on shutdown', () => {
    expect(indexSource).toMatch(
      /registerRetroBridge\(ipcMain,\s*\(\)\s*=>\s*mainWindow,\s*manager\)/,
    );
    expect(indexSource).toContain('retroBridge.dispose()');
  });

  it('registers the Retro tool and harness note only in the main Session runtime', () => {
    expect(runtimeSource).toContain('createRetroExtension({ requestRetro })');
    expect(runtimeSource).toContain('RETRO_HARNESS_NOTE');
    expect(runtimeSource).toContain('RETRO_UNAVAILABLE_TEXT');
  });
});
