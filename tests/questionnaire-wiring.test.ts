import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const indexSource = readFileSync(path.join(root, 'src/main/index.ts'), 'utf8');

describe('Questionnaire main-process wiring', () => {
  it('creates the Questionnaire store with app state and shares it with SessionManager', () => {
    expect(indexSource).toMatch(/createQuestionnaireStore\(\{\s*appState:\s*stateStore\s*\}\)/);
    expect(indexSource).toMatch(/createSessionManager\(\{[\s\S]*?questionnaires,/);
  });

  it('registers the Questionnaire bridge for the main window and disposes it on shutdown', () => {
    expect(indexSource).toMatch(
      /registerQuestionnaireBridge\(ipcMain,\s*\(\)\s*=>\s*mainWindow,\s*manager\)/,
    );
    expect(indexSource).toContain('questionnaireBridge.dispose()');
  });
});
