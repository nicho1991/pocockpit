import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const indexSource = readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');

describe('Conversation main-process wiring', () => {
  it('creates the Conversation store with app state and the Questionnaire store, and shares it with SessionManager', () => {
    expect(indexSource).toMatch(
      /createConversationStore\(\{\s*appState:\s*stateStore,\s*questionnaires\s*\}\)/,
    );
    expect(indexSource).toMatch(/createSessionManager\(\{[\s\S]*?conversations,/);
  });

  it('registers the Conversation bridge for the main window and disposes it on shutdown', () => {
    expect(indexSource).toMatch(
      /registerConversationBridge\(ipcMain,\s*\(\)\s*=>\s*mainWindow,\s*manager\)/,
    );
    expect(indexSource).toContain('conversationBridge.dispose()');
  });
});
