import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { SessionWorker } from '../../src/main/session-manager';
import type { MainToWorkerMessage } from '../../src/shared/session-worker-protocol';

export interface FakeWorker extends SessionWorker {
  readonly sent: MainToWorkerMessage[];
  emit(message: unknown): void;
  emitExit(code: number): void;
}

export function createFakeSessionWorker(): FakeWorker {
  const sent: MainToWorkerMessage[] = [];
  const messageListeners: ((message: unknown) => void)[] = [];
  const exitListeners: ((code: number) => void)[] = [];
  let exited = false;
  const emitExit = (code: number): void => {
    if (exited) {
      return;
    }
    exited = true;
    for (const listener of exitListeners) {
      listener(code);
    }
  };
  return {
    sent,
    postMessage(message) {
      sent.push(message);
      if (message.type === 'stop') {
        queueMicrotask(() => {
          emitExit(0);
        });
      }
    },
    onMessage(listener) {
      messageListeners.push(listener);
    },
    onExit(listener) {
      exitListeners.push(listener);
    },
    kill() {
      emitExit(0);
    },
    emit(message) {
      for (const listener of messageListeners) {
        listener(message);
      }
    },
    emitExit,
  };
}

export function createTempDirectory(prefix: string, cleanups: (() => void)[]): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

export function runCleanups(cleanups: (() => void)[]): void {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
}
