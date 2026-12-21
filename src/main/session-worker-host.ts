import { utilityProcess } from 'electron';
import { join } from 'node:path';

import type { MainToWorkerMessage } from '../shared/session-worker-protocol';
import type { SessionWorker, SessionWorkerFactory, SessionWorkerStart } from './session-manager';

export interface UtilityWorkerFactoryOptions {
  readonly workerPath?: string;
}

function unwrapChildMessage(message: unknown): unknown {
  if (typeof message !== 'object' || message === null) {
    return message;
  }
  if ('type' in message) {
    return message;
  }
  if ('data' in message) {
    return (message as { readonly data: unknown }).data;
  }
  return message;
}

export function createUtilityProcessWorkerFactory(
  options: UtilityWorkerFactoryOptions = {},
): SessionWorkerFactory {
  const workerPath = options.workerPath ?? join(__dirname, 'session-worker.js');
  return (start: SessionWorkerStart): SessionWorker => {
    const child = utilityProcess.fork(workerPath, [], {
      serviceName: `pocockpit-session-${start.sessionId}`,
    });
    const messageListeners = new Set<(message: unknown) => void>();
    const exitListeners = new Set<(code: number) => void>();
    child.on('message', (message: unknown) => {
      const payload = unwrapChildMessage(message);
      for (const listener of messageListeners) {
        listener(payload);
      }
    });
    child.on('exit', (code: number) => {
      for (const listener of exitListeners) {
        listener(code);
      }
    });
    return {
      postMessage(message: MainToWorkerMessage): void {
        child.postMessage(message);
      },
      onMessage(listener: (message: unknown) => void): void {
        messageListeners.add(listener);
      },
      onExit(listener: (code: number) => void): void {
        exitListeners.add(listener);
      },
      kill(): void {
        child.kill();
      },
    };
  };
}
