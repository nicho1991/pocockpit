import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSandboxHarnessRunner, sandboxHarnessEnv } from '../src/main/sandbox-harness';
import type { SandboxHarnessSpawnOptions } from '../src/main/sandbox-harness';

const ENVIRONMENT = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };

class FakeChild extends EventEmitter {
  readonly stdout = new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  });
  readonly stderr = new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  });
  readonly killSignals: (string | undefined)[] = [];
  closeOnKill = false;
  killError: Error | null = null;

  constructor() {
    super();
    this.stdout.on('data', () => undefined);
    this.stderr.on('data', () => undefined);
  }

  kill(signal?: string): boolean {
    this.killSignals.push(signal);
    if (this.closeOnKill) {
      this.closeOnKill = false;
      this.emit('close', null);
    }
    if (this.killError !== null) {
      this.emit('error', this.killError);
      this.killError = null;
    }
    return true;
  }

  pushStdout(text: string): void {
    this.stdout.emit('data', Buffer.from(text, 'utf8'));
  }

  pushStderr(text: string): void {
    this.stderr.emit('data', Buffer.from(text, 'utf8'));
  }
}

interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SandboxHarnessSpawnOptions;
}

function mountRunner(): {
  readonly child: FakeChild;
  readonly calls: SpawnCall[];
  readonly runner: ReturnType<typeof createSandboxHarnessRunner>;
} {
  const child = new FakeChild();
  const calls: SpawnCall[] = [];
  const runner = createSandboxHarnessRunner((command, args, options) => {
    calls.push({ command, args, options });
    return child as unknown as ChildProcess;
  });
  return { child, calls, runner };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sandbox Harness runner', () => {
  it('spawns the Harness with an argv array and explicit Sandbox Name', async () => {
    const { child, calls, runner } = mountRunner();
    const pending = runner({
      harnessPath: '/repo/tools/kde-sandbox/kde-harness',
      args: ['windows', '--name', 'alpha-abc123'],
      environment: ENVIRONMENT,
      timeoutMs: 5000,
    });
    child.pushStdout('[]\n');
    child.emit('close', 0);
    const result = await pending;

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe('/repo/tools/kde-sandbox/kde-harness');
    expect(calls[0]?.args).toEqual(['windows', '--name', 'alpha-abc123']);
    expect(calls[0]?.options.stdio).toEqual(['ignore', 'pipe', 'pipe']);
    expect(result).toEqual({ ok: true, exitCode: 0, stdout: '[]\n', stderr: '', timedOut: false });
  });

  it('uses the shared explicit XDG/HOME contract and drops KDE_SANDBOX_NAME from the Harness env', () => {
    const saved = process.env['KDE_SANDBOX_NAME'];
    process.env['KDE_SANDBOX_NAME'] = 'ambient-box';
    try {
      const env = sandboxHarnessEnv(ENVIRONMENT);
      expect(env['XDG_RUNTIME_DIR']).toBe('/run/user/1000');
      expect(env['HOME']).toBe('/home/tester');
      expect(env['KDE_SANDBOX_NAME']).toBeUndefined();
      const { calls, runner } = mountRunner();
      void runner({
        harnessPath: '/harness',
        args: ['run', '--name', 'alpha-abc123', '--', 'true'],
        environment: ENVIRONMENT,
        timeoutMs: 5000,
      });
      const call = calls[0];
      expect(call?.options.env['XDG_RUNTIME_DIR']).toBe('/run/user/1000');
      expect(call?.options.env['HOME']).toBe('/home/tester');
      expect(call?.options.env['KDE_SANDBOX_NAME']).toBeUndefined();
    } finally {
      if (saved === undefined) {
        delete process.env['KDE_SANDBOX_NAME'];
      } else {
        process.env['KDE_SANDBOX_NAME'] = saved;
      }
    }
  });

  it('captures stdout, stderr, and a nonzero exit code', async () => {
    const { child, runner } = mountRunner();
    const pending = runner({
      harnessPath: '/harness',
      args: ['run', '--name', 'alpha-abc123', '--', 'false'],
      environment: ENVIRONMENT,
      timeoutMs: 5000,
    });
    child.pushStdout('out');
    child.pushStderr('err');
    child.emit('close', 2);
    await expect(pending).resolves.toEqual({
      ok: false,
      exitCode: 2,
      stdout: 'out',
      stderr: 'err',
      timedOut: false,
    });
  });

  it('kills the Harness on timeout and fails closed', async () => {
    const { child, runner } = mountRunner();
    child.closeOnKill = true;
    const result = await runner({
      harnessPath: '/harness',
      args: ['launch', '--name', 'alpha-abc123', '--', 'kwrite'],
      environment: ENVIRONMENT,
      timeoutMs: 10,
    });
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(child.killSignals[0]).toBe('SIGTERM');
  });

  it('reports spawn failures and error events without throwing', async () => {
    const throwing = createSandboxHarnessRunner(() => {
      throw new Error('spawn EACCES');
    });
    await expect(
      throwing({
        harnessPath: '/harness',
        args: ['windows', '--name', 'alpha-abc123'],
        environment: ENVIRONMENT,
        timeoutMs: 5000,
      }),
    ).resolves.toMatchObject({ ok: false, spawnError: 'spawn EACCES', exitCode: null });

    const { child, runner } = mountRunner();
    const pending = runner({
      harnessPath: '/repo/tools/kde-sandbox/kde-harness',
      args: ['windows', '--name', 'alpha-abc123'],
      environment: ENVIRONMENT,
      timeoutMs: 5000,
    });
    child.emit('error', new Error('spawn /repo/tools/kde-sandbox/kde-harness ENOENT'));
    const result = await pending;
    expect(result.spawnError).toBe('spawn kde-harness ENOENT');
    expect(result.spawnError).not.toContain('/repo/tools/kde-sandbox/kde-harness');
  });
});
