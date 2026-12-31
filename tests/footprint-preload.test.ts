import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge } from '../src/shared/bridge';
import {
  FOOTPRINT_CLEANUP_FAILED_ERROR,
  FOOTPRINT_SCAN_FAILED_ERROR,
} from '../src/shared/footprint';
import type {
  FootprintCleanupResult,
  FootprintReport,
  FootprintScanResult,
} from '../src/shared/footprint';

const mocks = vi.hoisted(() => {
  const state: { exposedName: string; exposed: unknown } = {
    exposedName: '',
    exposed: null,
  };
  return {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
    send: vi.fn<(channel: string, ...args: unknown[]) => void>(),
    on: vi.fn<(channel: string, listener: (event: unknown, payload: unknown) => void) => void>(),
    state,
  };
});

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld(name: string, api: unknown): void {
      mocks.state.exposedName = name;
      mocks.state.exposed = api;
    },
  },
  ipcRenderer: {
    invoke: mocks.invoke,
    send: mocks.send,
    on: mocks.on,
  },
}));

import '../src/preload/index';

const bridge = mocks.state.exposed as PocockpitBridge;

const report: FootprintReport = {
  scannedAt: '2026-01-02T03:04:05.000Z',
  groups: [
    { id: 'app-data', title: 'App data', items: [] },
    {
      id: 'sandboxes',
      title: 'Sandboxes',
      items: [
        {
          id: 'sandbox-dir-orphan',
          path: '~/.cache/kde-sandbox/orphan-one',
          meta: 'Orphan outbox/logs — no live Sandbox, no Sandbox Attachment',
          size: 1024,
          status: 'safe',
          statusLabel: 'Orphan',
        },
      ],
    },
    { id: 'temp', title: 'Temp & agent scratch', items: [] },
    { id: 'repos', title: 'Repos', items: [] },
  ],
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Footprint preload bridge', () => {
  it('exposes the scan method and validates valid scan results', async () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    const result: FootprintScanResult = { ok: true, report };
    mocks.invoke.mockResolvedValueOnce(result);

    await expect(bridge.scanFootprint()).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.footprintScan);
  });

  it('falls back to a failed result for malformed payloads and IPC rejections', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: true, report: { groups: [] } });
    await expect(bridge.scanFootprint()).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_SCAN_FAILED_ERROR,
    });

    mocks.invoke.mockResolvedValueOnce({ ok: false, error: '' });
    await expect(bridge.scanFootprint()).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_SCAN_FAILED_ERROR,
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.scanFootprint()).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_SCAN_FAILED_ERROR,
    });
  });

  it('passes through validated scan failures', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: false, error: 'scan failed' });
    await expect(bridge.scanFootprint()).resolves.toEqual({ ok: false, error: 'scan failed' });
  });
});

describe('Footprint cleanup preload bridge', () => {
  it('sends explicit item ids and validates cleanup results', async () => {
    const result: FootprintCleanupResult = {
      ok: true,
      removed: ['sandbox-dir-orphan'],
      freedBytes: 1024,
      failed: [],
    };
    mocks.invoke.mockResolvedValueOnce(result);

    await expect(bridge.cleanupFootprint({ ids: ['sandbox-dir-orphan'] })).resolves.toEqual(result);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.footprintCleanup, {
      ids: ['sandbox-dir-orphan'],
    });
  });

  it('refuses malformed cleanup requests before invoking IPC', async () => {
    await expect(bridge.cleanupFootprint({ ids: [] })).rejects.toThrow(
      'Refused to send an invalid Footprint cleanup request',
    );
    await expect(bridge.cleanupFootprint({ ids: [''] })).rejects.toThrow(
      'Refused to send an invalid Footprint cleanup request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('falls back to a failed result for malformed payloads and IPC rejections', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: true, removed: 'safe-one', freedBytes: 1 });
    await expect(bridge.cleanupFootprint({ ids: ['safe-one'] })).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_FAILED_ERROR,
    });

    mocks.invoke.mockResolvedValueOnce({ ok: false, error: '' });
    await expect(bridge.cleanupFootprint({ ids: ['safe-one'] })).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_FAILED_ERROR,
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.cleanupFootprint({ ids: ['safe-one'] })).resolves.toEqual({
      ok: false,
      error: FOOTPRINT_CLEANUP_FAILED_ERROR,
    });
  });

  it('passes through partial-failure cleanup results with per-item failures', async () => {
    const partial: FootprintCleanupResult = {
      ok: true,
      removed: ['sandbox-dir-orphan'],
      freedBytes: 1024,
      failed: [{ id: 'tmp-agent-stale1', message: 'Couldn’t remove the item.' }],
    };
    mocks.invoke.mockResolvedValueOnce(partial);
    await expect(
      bridge.cleanupFootprint({ ids: ['sandbox-dir-orphan', 'tmp-agent-stale1'] }),
    ).resolves.toEqual(partial);

    mocks.invoke.mockResolvedValueOnce({
      ok: true,
      removed: ['sandbox-dir-orphan'],
      freedBytes: 1024,
      failed: [{ id: 'tmp-agent-stale1' }],
    });
    await expect(
      bridge.cleanupFootprint({ ids: ['sandbox-dir-orphan', 'tmp-agent-stale1'] }),
    ).resolves.toEqual({ ok: false, error: FOOTPRINT_CLEANUP_FAILED_ERROR });
  });

  it('passes through validated cleanup failures', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: false, error: 'Removal refused.' });
    await expect(bridge.cleanupFootprint({ ids: ['safe-one'] })).resolves.toEqual({
      ok: false,
      error: 'Removal refused.',
    });
  });
});
