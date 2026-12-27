import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it } from 'vitest';

import sandboxChildExtension from '../src/main/sandbox-child-extension';
import { createSandboxExtension } from '../src/main/sandbox-extension';
import type { SandboxHarnessRunner } from '../src/main/sandbox-harness';
import { clearSandboxSnapshotProvider, notifySandboxSnapshot } from '../src/main/sandbox-provider';
import type { WorkerSandboxSnapshot } from '../src/shared/sandbox-agent';
import { createFakeExtensionApi } from './fake-extension-api';

const toolContext = {} as unknown as ExtensionToolContext;
const ENVIRONMENT = { XDG_RUNTIME_DIR: '/run/user/1000', HOME: '/home/tester' };
const HARNESS_PATH = '/repo/tools/kde-sandbox/kde-harness';
const OUTBOX = '/home/tester/.cache/kde-sandbox/alpha-abc123/out';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  clearSandboxSnapshotProvider();
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

function liveSnapshot(overrides: Partial<WorkerSandboxSnapshot> = {}): WorkerSandboxSnapshot {
  return {
    attachedName: 'alpha-abc123',
    state: 'live',
    startError: null,
    outboxHostDir: OUTBOX,
    harnessPath: HARNESS_PATH,
    harnessReason: null,
    environment: ENVIRONMENT,
    ...overrides,
  };
}

function resultText(result: {
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return result.content.map((entry) => (typeof entry.text === 'string' ? entry.text : '')).join('');
}

function toolByName(tools: readonly ToolDefinition[], name: string): ToolDefinition {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`tool ${name} was not registered`);
  }
  return tool;
}

function parentContext(sessionFile: string): unknown {
  return {
    sessionManager: {
      getSessionId: () => 'parent-session',
      getSessionFile: () => sessionFile,
      getHeader: () => ({ type: 'session', id: 'parent-session' }),
    },
  };
}

function childContext(parentSession: string | undefined, sessionFile: string): unknown {
  return {
    sessionManager: {
      getSessionId: () => 'child-session',
      getSessionFile: () => sessionFile,
      getHeader: () => ({ type: 'session', id: 'child-session', parentSession }),
    },
  };
}

describe('detached subagent Sandbox snapshot sharing', () => {
  it('shares the parent snapshot across processes and tracks live state changes', async () => {
    const directory = tempDir('pocockpit-detached-');
    const parentFile = path.join(directory, 'parent.jsonl');
    const childFile = path.join(directory, 'child.jsonl');
    writeFileSync(parentFile, `${JSON.stringify({ type: 'session', id: 'parent' })}\n`);
    writeFileSync(
      childFile,
      `${JSON.stringify({ type: 'session', id: 'child', parentSession: parentFile })}\n`,
    );

    const parentFake = createFakeExtensionApi();
    let current = liveSnapshot();
    await createSandboxExtension({ readSnapshot: () => current })(parentFake.api);
    await parentFake.startHandler?.({}, parentContext(parentFile));

    clearSandboxSnapshotProvider();
    const childFake = createFakeExtensionApi();
    sandboxChildExtension(childFake.api);
    await childFake.startHandler?.({}, childContext(parentFile, childFile));
    const childStatus = toolByName(childFake.registered, 'sandbox_status');
    const childWindows = toolByName(childFake.registered, 'sandbox_windows');

    const usable = await childStatus.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(usable)).toContain('usable: yes');
    expect(resultText(usable)).toContain('sandbox: alpha-abc123');

    current = liveSnapshot({ state: 'stopped' });
    notifySandboxSnapshot(current);
    const stopped = await childWindows.execute('call-2', {}, undefined, undefined, toolContext);
    expect(resultText(stopped)).toBe('usable: no\nreason: stopped\nsandbox: alpha-abc123');

    current = liveSnapshot({ state: 'live' });
    notifySandboxSnapshot(current);
    const usableAgain = await childStatus.execute('call-3', {}, undefined, undefined, toolContext);
    expect(resultText(usableAgain)).toContain('usable: yes');

    await parentFake.shutdownHandler?.({}, {});
    const afterShutdown = await childStatus.execute(
      'call-4',
      {},
      undefined,
      undefined,
      toolContext,
    );
    expect(resultText(afterShutdown)).toBe('usable: no\nreason: no sandbox attached');
    await childFake.shutdownHandler?.({}, {});
  });

  it('resolves nested detached children through the parent session header chain', async () => {
    const directory = tempDir('pocockpit-detached-nested-');
    const parentFile = path.join(directory, 'parent.jsonl');
    const childFile = path.join(directory, 'child.jsonl');
    const grandchildFile = path.join(directory, 'grandchild.jsonl');
    writeFileSync(parentFile, `${JSON.stringify({ type: 'session', id: 'parent' })}\n`);
    writeFileSync(
      childFile,
      `${JSON.stringify({ type: 'session', id: 'child', parentSession: parentFile })}\n`,
    );
    writeFileSync(
      grandchildFile,
      `${JSON.stringify({ type: 'session', id: 'grandchild', parentSession: childFile })}\n`,
    );

    const parentFake = createFakeExtensionApi();
    await createSandboxExtension({ readSnapshot: liveSnapshot })(parentFake.api);
    await parentFake.startHandler?.({}, parentContext(parentFile));

    clearSandboxSnapshotProvider();
    const grandchildFake = createFakeExtensionApi();
    sandboxChildExtension(grandchildFake.api);
    await grandchildFake.startHandler?.({}, childContext(childFile, grandchildFile));
    const status = toolByName(grandchildFake.registered, 'sandbox_status');
    const result = await status.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(result)).toContain('usable: yes');
    await grandchildFake.shutdownHandler?.({}, {});
    await parentFake.shutdownHandler?.({}, {});
  });

  it('fails closed in a detached child when the parent snapshot is missing', async () => {
    const directory = tempDir('pocockpit-detached-missing-');
    const parentFile = path.join(directory, 'missing-parent.jsonl');
    const childFile = path.join(directory, 'child.jsonl');
    writeFileSync(
      childFile,
      `${JSON.stringify({ type: 'session', id: 'child', parentSession: parentFile })}\n`,
    );
    clearSandboxSnapshotProvider();
    const childFake = createFakeExtensionApi();
    sandboxChildExtension(childFake.api);
    await childFake.startHandler?.({}, childContext(parentFile, childFile));
    const status = toolByName(childFake.registered, 'sandbox_status');
    const result = await status.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(result)).toBe('usable: no\nreason: no sandbox attached');
  });

  it('shares the in-process parent provider without recursion for foreground children', async () => {
    let reads = 0;
    const parentFake = createFakeExtensionApi();
    await createSandboxExtension({
      readSnapshot: () => {
        reads += 1;
        return liveSnapshot();
      },
    })(parentFake.api);
    const childFake = createFakeExtensionApi();
    sandboxChildExtension(childFake.api);
    const status = toolByName(childFake.registered, 'sandbox_status');
    const result = await status.execute('call-1', {}, undefined, undefined, toolContext);
    expect(resultText(result)).toContain('usable: yes');
    expect(reads).toBe(1);
  });
});

describe('Sandbox action tool safeguards', () => {
  it('accepts screenshot paths when the Outbox host path crosses a symlink', async () => {
    const root = tempDir('pocockpit-screenshot-');
    const realHome = path.join(root, 'real-home');
    const linkHome = path.join(root, 'link-home');
    const realOutbox = path.join(realHome, '.cache', 'kde-sandbox', 'alpha-abc123', 'out');
    mkdirSync(realOutbox, { recursive: true });
    symlinkSync(realHome, linkHome, 'dir');
    const shotPath = path.join(realOutbox, 'login.png');
    writeFileSync(shotPath, 'png');
    const linkedOutbox = path.join(linkHome, '.cache', 'kde-sandbox', 'alpha-abc123', 'out');

    const fake = createFakeExtensionApi();
    const runner: SandboxHarnessRunner = () =>
      Promise.resolve({
        ok: true,
        exitCode: 0,
        stdout: `${shotPath}\n`,
        stderr: '',
        timedOut: false,
      });
    await createSandboxExtension({
      readSnapshot: () => liveSnapshot({ outboxHostDir: linkedOutbox }),
      runHarness: runner,
    })(fake.api);
    const screenshot = toolByName(fake.registered, 'sandbox_screenshot');
    const result = await screenshot.execute(
      'call-1',
      { filename: 'login' },
      undefined,
      undefined,
      toolContext,
    );
    expect(result.isError).toBeUndefined();
    expect(resultText(result)).toContain(`host path: ${shotPath}`);
  });

  it('sanitizes Harness spawn errors so the absolute Harness path is never returned', async () => {
    const fake = createFakeExtensionApi();
    const runner: SandboxHarnessRunner = () =>
      Promise.reject(new Error(`spawn ${HARNESS_PATH} ENOENT`));
    await createSandboxExtension({ readSnapshot: liveSnapshot, runHarness: runner })(fake.api);
    const windows = toolByName(fake.registered, 'sandbox_windows');
    const result = await windows.execute('call-1', {}, undefined, undefined, toolContext);
    expect(result.isError).toBe(true);
    expect(resultText(result)).toContain('kde-harness');
    expect(resultText(result)).not.toContain(HARNESS_PATH);
  });
});
