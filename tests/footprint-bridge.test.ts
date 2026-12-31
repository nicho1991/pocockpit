import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerFootprintBridge } from '../src/main/footprint-bridge';
import type { FootprintScanner } from '../src/main/footprint';
import { IPC_CHANNELS } from '../src/shared/bridge';
import type { FootprintScanResult } from '../src/shared/footprint';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

function createFakeWebContents(): FakeWebContents {
  return {
    send: () => undefined,
    isDestroyed: () => false,
  };
}

interface Harness {
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly handler: EventListener;
  readonly removed: string[];
  readonly calls: { count: number };
  readonly result: FootprintScanResult;
  dispose(): void;
}

function createHarness(result: FootprintScanResult): Harness {
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const handlers = new Map<string, EventListener>();
  const removed: string[] = [];
  const fakeIpc = {
    handle(channel: string, listener: EventListener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel: string) {
      removed.push(channel);
      handlers.delete(channel);
    },
  };
  const calls = { count: 0 };
  const scanner: FootprintScanner = {
    scan() {
      calls.count += 1;
      return Promise.resolve(result);
    },
  };
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const bridge = registerFootprintBridge(fakeIpc as unknown as IpcMain, () => window, scanner);
  const handler = handlers.get(IPC_CHANNELS.footprintScan);
  if (handler === undefined) {
    throw new Error('no IPC handler registered for Footprint scan');
  }
  return {
    sender,
    foreignSender,
    handler,
    removed,
    calls,
    result,
    dispose: () => {
      bridge.dispose();
    },
  };
}

const emptyResult: FootprintScanResult = {
  ok: true,
  report: {
    scannedAt: '2026-01-02T03:04:05.000Z',
    groups: [
      { id: 'app-data', title: 'App data', items: [] },
      { id: 'sandboxes', title: 'Sandboxes', items: [] },
      { id: 'temp', title: 'Temp & agent scratch', items: [] },
      { id: 'repos', title: 'Repos', items: [] },
    ],
  },
};

describe('Footprint scan bridge', () => {
  it('registers the scan channel and returns scanner results only to the app window', async () => {
    expect(IPC_CHANNELS.footprintScan).toBe('footprint:scan');
    expect(Object.values(IPC_CHANNELS)).not.toContain('footprint:cleanup');
    const harness = createHarness(emptyResult);

    await expect(harness.handler({ sender: harness.sender })).resolves.toEqual(emptyResult);
    expect(harness.calls.count).toBe(1);

    const rejected = (await harness.handler({
      sender: harness.foreignSender,
    })) as FootprintScanResult;
    expect(rejected).toMatchObject({ ok: false });
    if (rejected.ok) {
      throw new Error('expected a rejected result');
    }
    expect(rejected.error.length).toBeGreaterThan(0);
    expect(harness.calls.count).toBe(1);
  });

  it('passes through scan failures and disposes its handler', async () => {
    const failure: FootprintScanResult = { ok: false, error: 'scan failed' };
    const harness = createHarness(failure);

    await expect(harness.handler({ sender: harness.sender })).resolves.toEqual(failure);
    harness.dispose();
    expect(harness.removed).toEqual([IPC_CHANNELS.footprintScan]);
  });
});
