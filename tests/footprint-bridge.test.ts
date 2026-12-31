import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerFootprintBridge } from '../src/main/footprint-bridge';
import type { FootprintScanner } from '../src/main/footprint';
import { IPC_CHANNELS } from '../src/shared/bridge';
import type { FootprintCleanupResult, FootprintScanResult } from '../src/shared/footprint';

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
  readonly scanHandler: EventListener;
  readonly cleanupHandler: EventListener;
  readonly removed: string[];
  readonly scanCalls: { count: number };
  readonly removeCalls: readonly (readonly string[])[];
  dispose(): void;
}

interface HarnessOptions {
  readonly scanResult?: FootprintScanResult;
  readonly cleanupResult?: FootprintCleanupResult;
}

function createHarness(options: HarnessOptions = {}): Harness {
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
  const scanCalls = { count: 0 };
  const removeCalls: (readonly string[])[] = [];
  const scanner: FootprintScanner = {
    scan() {
      scanCalls.count += 1;
      return Promise.resolve(
        options.scanResult ?? {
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
        },
      );
    },
    remove(ids) {
      removeCalls.push([...ids]);
      return Promise.resolve(
        options.cleanupResult ?? { ok: true, removed: [...ids], freedBytes: 1024, failed: [] },
      );
    },
  };
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  const bridge = registerFootprintBridge(fakeIpc as unknown as IpcMain, () => window, scanner);
  const scanHandler = handlers.get(IPC_CHANNELS.footprintScan);
  const cleanupHandler = handlers.get(IPC_CHANNELS.footprintCleanup);
  if (scanHandler === undefined || cleanupHandler === undefined) {
    throw new Error('Footprint IPC handlers were not registered');
  }
  return {
    sender,
    foreignSender,
    scanHandler,
    cleanupHandler,
    removed,
    scanCalls,
    removeCalls,
    dispose: () => {
      bridge.dispose();
    },
  };
}

describe('Footprint scan bridge', () => {
  it('registers the scan channel and returns scanner results only to the app window', async () => {
    expect(IPC_CHANNELS.footprintScan).toBe('footprint:scan');
    const harness = createHarness();
    const expected: FootprintScanResult = {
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

    await expect(harness.scanHandler({ sender: harness.sender })).resolves.toEqual(expected);
    expect(harness.scanCalls.count).toBe(1);

    const rejected = (await harness.scanHandler({
      sender: harness.foreignSender,
    })) as FootprintScanResult;
    expect(rejected).toMatchObject({ ok: false });
    if (rejected.ok) {
      throw new Error('expected a rejected result');
    }
    expect(rejected.error.length).toBeGreaterThan(0);
    expect(harness.scanCalls.count).toBe(1);
  });

  it('passes through scan failures and disposes its handlers', async () => {
    const failure: FootprintScanResult = { ok: false, error: 'scan failed' };
    const harness = createHarness({ scanResult: failure });

    await expect(harness.scanHandler({ sender: harness.sender })).resolves.toEqual(failure);
    harness.dispose();
    expect(harness.removed).toEqual([IPC_CHANNELS.footprintScan, IPC_CHANNELS.footprintCleanup]);
  });
});

describe('Footprint cleanup bridge', () => {
  it('registers the cleanup channel and passes explicit item ids to the scanner', async () => {
    expect(IPC_CHANNELS.footprintCleanup).toBe('footprint:cleanup');
    const harness = createHarness({
      cleanupResult: { ok: true, removed: ['safe-one'], freedBytes: 2048, failed: [] },
    });

    await expect(
      harness.cleanupHandler({ sender: harness.sender }, { ids: ['safe-one'] }),
    ).resolves.toEqual({ ok: true, removed: ['safe-one'], freedBytes: 2048, failed: [] });
    expect(harness.removeCalls).toEqual([['safe-one']]);
  });

  it('rejects cleanup requests from other windows without calling the scanner', async () => {
    const harness = createHarness();
    const rejected = (await harness.cleanupHandler(
      { sender: harness.foreignSender },
      { ids: ['safe-one'] },
    )) as FootprintCleanupResult;
    expect(rejected).toMatchObject({ ok: false });
    if (rejected.ok) {
      throw new Error('expected a rejected result');
    }
    expect(rejected.error.length).toBeGreaterThan(0);
    expect(harness.removeCalls).toEqual([]);
  });

  it('rejects malformed cleanup payloads without calling the scanner', async () => {
    const harness = createHarness();
    for (const payload of [
      undefined,
      null,
      {},
      { ids: [] },
      { ids: [''] },
      { ids: [7] },
      { ids: 'safe-one' },
    ]) {
      const result = (await harness.cleanupHandler(
        { sender: harness.sender },
        payload,
      )) as FootprintCleanupResult;
      expect(result).toMatchObject({ ok: false });
    }
    expect(harness.removeCalls).toEqual([]);
  });

  it('passes through group batches and partial-failure results with explicit ids', async () => {
    const partial: FootprintCleanupResult = {
      ok: true,
      removed: ['safe-one'],
      freedBytes: 2048,
      failed: [{ id: 'safe-two', message: 'Removal refused — the item no longer qualifies.' }],
    };
    const harness = createHarness({ cleanupResult: partial });
    await expect(
      harness.cleanupHandler({ sender: harness.sender }, { ids: ['safe-one', 'safe-two'] }),
    ).resolves.toEqual(partial);
    expect(harness.removeCalls).toEqual([['safe-one', 'safe-two']]);
  });

  it('passes through cleanup failures', async () => {
    const failure: FootprintCleanupResult = { ok: false, error: 'Removal refused.' };
    const harness = createHarness({ cleanupResult: failure });
    await expect(
      harness.cleanupHandler({ sender: harness.sender }, { ids: ['safe-one'] }),
    ).resolves.toEqual(failure);
  });
});
