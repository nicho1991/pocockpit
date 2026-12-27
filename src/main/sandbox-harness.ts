import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

import type { SandboxEnvironment } from '../shared/sandbox';

export interface SandboxHarnessRequest {
  readonly harnessPath: string;
  readonly args: readonly string[];
  readonly environment: SandboxEnvironment;
  readonly timeoutMs: number;
}

export interface SandboxHarnessResult {
  readonly ok: boolean;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly spawnError?: string;
}

export type SandboxHarnessRunner = (
  request: SandboxHarnessRequest,
) => Promise<SandboxHarnessResult>;

export interface SandboxHarnessSpawnOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly stdio: ['ignore', 'pipe', 'pipe'];
}

export type SandboxHarnessSpawner = (
  command: string,
  args: readonly string[],
  options: SandboxHarnessSpawnOptions,
) => ChildProcess;

export function sanitizeHarnessErrorText(text: string, harnessPath: string): string {
  if (harnessPath.length === 0) {
    return text;
  }
  return text.split(harnessPath).join('kde-harness');
}

export function sandboxHarnessEnv(environment: SandboxEnvironment): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    XDG_RUNTIME_DIR: environment.XDG_RUNTIME_DIR,
    HOME: environment.HOME,
  };
  // The attached Sandbox Name is always passed explicitly; never inherit a default selector.
  delete env['KDE_SANDBOX_NAME'];
  return env;
}

const KILL_GRACE_MS = 1000;

const defaultSpawner: SandboxHarnessSpawner = (command, args, options) =>
  spawn(command, [...args], options);

export function createSandboxHarnessRunner(
  spawnProcess: SandboxHarnessSpawner = defaultSpawner,
): SandboxHarnessRunner {
  return (request: SandboxHarnessRequest): Promise<SandboxHarnessResult> =>
    new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (result: SandboxHarnessResult): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeoutTimer !== null) {
          clearTimeout(timeoutTimer);
        }
        if (killTimer !== null) {
          clearTimeout(killTimer);
        }
        resolve(result);
      };
      let child: ChildProcess;
      try {
        child = spawnProcess(request.harnessPath, [...request.args], {
          env: sandboxHarnessEnv(request.environment),
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolve({
          ok: false,
          exitCode: null,
          stdout: '',
          stderr: '',
          timedOut: false,
          spawnError: sanitizeHarnessErrorText(
            error instanceof Error ? error.message : String(error),
            request.harnessPath,
          ),
        });
        return;
      }
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        killTimer = setTimeout(() => {
          child.kill('SIGKILL');
        }, KILL_GRACE_MS);
        killTimer.unref();
      }, request.timeoutMs);
      timeoutTimer.unref();
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', (error) => {
        finish({
          ok: false,
          exitCode: null,
          stdout,
          stderr,
          timedOut,
          spawnError: sanitizeHarnessErrorText(error.message, request.harnessPath),
        });
      });
      child.on('close', (code) => {
        finish({
          ok: code === 0 && !timedOut,
          exitCode: code,
          stdout,
          stderr,
          timedOut,
        });
      });
    });
}
