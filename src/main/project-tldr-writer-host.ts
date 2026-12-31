import { join } from 'node:path';

import type { ProjectTldrWriterRunner } from './project-tldr-coordinator';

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

interface UtilityProcessLike {
  postMessage(message: unknown): void;
  on(event: string, listener: (arg: never) => void): void;
  kill(): void;
}

function isResultMessage(message: unknown): message is { readonly text: string } {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { readonly type?: unknown }).type === 'result' &&
    typeof (message as { readonly text?: unknown }).text === 'string'
  );
}

function errorMessageOf(message: unknown): string {
  if (typeof message === 'object' && message !== null) {
    const error = (message as { readonly message?: unknown }).message;
    if (typeof error === 'string' && error.length > 0) {
      return error;
    }
  }
  return 'Project TLDR writer failed.';
}

const writerPath = join(__dirname, 'project-tldr-writer.js');

export const defaultProjectTldrWriterRunner: ProjectTldrWriterRunner = (request) => {
  if (request.signal.aborted) {
    return Promise.reject(new Error('Project TLDR writer cancelled.'));
  }
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let child: UtilityProcessLike | null = null;
    const settle = (callback: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      request.signal.removeEventListener('abort', onAbort);
      try {
        child?.kill();
      } catch {
        // The utility process may already be gone.
      }
      callback();
    };
    const onAbort = (): void => {
      settle(() => {
        reject(new Error('Project TLDR writer cancelled.'));
      });
    };
    request.signal.addEventListener('abort', onAbort, { once: true });
    void import('electron').then(
      ({ utilityProcess }) => {
        if (settled) {
          return;
        }
        const proc = utilityProcess.fork(writerPath, [], {
          serviceName: `pocockpit-tldr-${request.projectId}`,
        });
        child = proc as unknown as UtilityProcessLike;
        proc.on('message', (raw: unknown) => {
          const message = unwrapChildMessage(raw);
          if (isResultMessage(message)) {
            settle(() => {
              resolve(message.text);
            });
            return;
          }
          if (
            typeof message === 'object' &&
            message !== null &&
            (message as { readonly type?: unknown }).type === 'error'
          ) {
            settle(() => {
              reject(new Error(errorMessageOf(message)));
            });
          }
        });
        proc.on('exit', (code: number) => {
          settle(() => {
            reject(new Error(`Project TLDR writer exited with code ${String(code)}.`));
          });
        });
        proc.postMessage({
          type: 'run',
          prompt: request.prompt,
          cwd: request.cwd,
        });
      },
      (error: unknown) => {
        settle(() => {
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      },
    );
  });
};
