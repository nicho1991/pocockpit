import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function sessionHeaderLine(sessionId: string, cwd: string): string {
  return JSON.stringify({
    type: 'session',
    version: 3,
    id: sessionId,
    timestamp: '2025-01-01T00:00:00.000Z',
    cwd,
  });
}

export function writePiTranscript(filePath: string, sessionId: string, cwd: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${sessionHeaderLine(sessionId, cwd)}\n`);
}

export function piTranscriptEntriesText(
  sessionId: string,
  cwd: string,
  entries: readonly unknown[],
): string {
  const lines = [sessionHeaderLine(sessionId, cwd)];
  for (const entry of entries) {
    lines.push(JSON.stringify(entry));
  }
  return `${lines.join('\n')}\n`;
}

export function writePiTranscriptEntries(
  filePath: string,
  sessionId: string,
  cwd: string,
  entries: readonly unknown[],
): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, piTranscriptEntriesText(sessionId, cwd, entries));
}

export function appendPiTranscriptText(filePath: string, text: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, text);
}
