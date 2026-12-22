import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function writePiTranscript(filePath: string, sessionId: string, cwd: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(
    filePath,
    `${JSON.stringify({
      type: 'session',
      version: 3,
      id: sessionId,
      timestamp: '2025-01-01T00:00:00.000Z',
      cwd,
    })}\n`,
  );
}
