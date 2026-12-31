import { join } from 'node:path';

import type { ProjectTldrWriterRunner } from './project-tldr-coordinator';
import {
  parseProjectTldrWriterResponseMessage,
  unwrapUtilityMessage,
} from './project-tldr-writer-protocol';

export interface ProjectTldrWriterProcess {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): void;
  on(event: 'exit', listener: (code: number) => void): void;
  kill(): void;
}

export type ProjectTldrWriterFork = (projectId: string) => Promise<ProjectTldrWriterProcess>;

const writerPath = join(__dirname, 'project-tldr-writer.js');

const forkProjectTldrWriter: ProjectTldrWriterFork = async (projectId) => {
  const { utilityProcess } = await import('electron');
  return utilityProcess.fork(writerPath, [], {
    serviceName: `pocockpit-tldr-${projectId}`,
  });
};

export function createProjectTldrWriterRunner(
  forkWriter: ProjectTldrWriterFork,
): ProjectTldrWriterRunner {
  return (request) => {
    if (request.signal.aborted) {
      return Promise.reject(new Error('Project TLDR writer cancelled.'));
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let child: ProjectTldrWriterProcess | null = null;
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
      void forkWriter(request.projectId).then(
        (proc) => {
          if (settled) {
            return;
          }
          child = proc;
          proc.on('message', (raw: unknown) => {
            const message = parseProjectTldrWriterResponseMessage(unwrapUtilityMessage(raw));
            if (message === null) {
              return;
            }
            if (message.type === 'result') {
              settle(() => {
                resolve(message.text);
              });
              return;
            }
            settle(() => {
              reject(new Error(message.message));
            });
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
}

export const defaultProjectTldrWriterRunner: ProjectTldrWriterRunner =
  createProjectTldrWriterRunner(forkProjectTldrWriter);
