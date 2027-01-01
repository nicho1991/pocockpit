import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge, RetroSnapshot } from '../src/shared/bridge';
import type { RetroRecord } from '../src/shared/retro';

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

const pendingRecord: RetroRecord = {
  id: 'r-1',
  status: 'Pending',
  items: [{ title: 'Tighten the seam', finding: 'Two modules own the same state.' }],
  createdAt: '2026-12-30T10:00:00.000Z',
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Retro preload bridge', () => {
  it('exposes the Retro channels', () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    expect(IPC_CHANNELS.retroSnapshot).toBe('retro:snapshot');
    expect(IPC_CHANNELS.retroChanged).toBe('retro:changed');
    expect(IPC_CHANNELS.retroDismiss).toBe('retro:dismiss');
    expect(IPC_CHANNELS.retroRedo).toBe('retro:redo');
    expect(IPC_CHANNELS.retroSubmit).toBe('retro:submit');
  });

  it('fetches validated snapshots and falls back to an empty Session snapshot', async () => {
    const snapshot: RetroSnapshot = { sessionId: 's1', records: [pendingRecord] };
    mocks.invoke.mockResolvedValueOnce(snapshot);

    await expect(bridge.getRetroSnapshot('s1')).resolves.toEqual(snapshot);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.retroSnapshot, {
      sessionId: 's1',
    });

    mocks.invoke.mockResolvedValueOnce({ sessionId: 's1', records: [{ id: 'malformed' }] });
    await expect(bridge.getRetroSnapshot('s1')).resolves.toEqual({
      sessionId: 's1',
      records: [],
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.getRetroSnapshot('s1')).resolves.toEqual({
      sessionId: 's1',
      records: [],
    });

    mocks.invoke.mockClear();
    await expect(bridge.getRetroSnapshot('')).rejects.toThrow(
      'Refused to send an invalid Retro snapshot request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and dismisses Retros, returning true only for a true payload', async () => {
    mocks.invoke.mockResolvedValueOnce(true);
    await expect(bridge.dismissRetro('s1', 'r-1')).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.retroDismiss, {
      sessionId: 's1',
      id: 'r-1',
    });

    mocks.invoke.mockResolvedValueOnce(false);
    await expect(bridge.dismissRetro('s1', 'r-1')).resolves.toBe(false);

    mocks.invoke.mockResolvedValueOnce(1);
    await expect(bridge.dismissRetro('s1', 'r-1')).resolves.toBe(false);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.dismissRetro('s1', 'r-1')).resolves.toBe(false);

    mocks.invoke.mockClear();
    await expect(bridge.dismissRetro('', 'r-1')).rejects.toThrow(
      'Refused to send an invalid Retro dismiss request',
    );
    await expect(bridge.dismissRetro('s1', '')).rejects.toThrow(
      'Refused to send an invalid Retro dismiss request',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and sends Submit & redo, returning true only for a true payload', async () => {
    const additions = [{ id: 'addition-1', description: 'Check the rail', note: 'Near the top' }];
    mocks.invoke.mockResolvedValueOnce(true);
    await expect(
      bridge.redoRetro('s1', 'r-1', ['Ship the seam', ''], 'Please redo', additions),
    ).resolves.toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.retroRedo, {
      sessionId: 's1',
      id: 'r-1',
      fixes: ['Ship the seam', ''],
      remarks: 'Please redo',
      additions,
    });

    mocks.invoke.mockResolvedValueOnce(false);
    await expect(bridge.redoRetro('s1', 'r-1', [], '', [])).resolves.toBe(false);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.redoRetro('s1', 'r-1', [], '', [])).resolves.toBe(false);

    mocks.invoke.mockClear();
    await expect(bridge.redoRetro('', 'r-1', [], '', [])).rejects.toThrow(
      'Refused to send an invalid Retro redo request',
    );
    await expect(bridge.redoRetro('s1', '', [], '', [])).rejects.toThrow(
      'Refused to send an invalid Retro redo request',
    );
    await expect(
      bridge.redoRetro('s1', 'r-1', [7] as unknown as readonly string[], '', []),
    ).rejects.toThrow('Refused to send an invalid Retro redo request');
    await expect(
      bridge.redoRetro('s1', 'r-1', [], 'remarks', [{ id: '' }] as never),
    ).rejects.toThrow('Refused to send an invalid Retro redo request');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('validates and submits Retros, parsing the submit result', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: true });
    await expect(
      bridge.submitRetro('s1', 'r-1', ['Ship the seam', ''], 'About to ship'),
    ).resolves.toEqual({ ok: true });
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.retroSubmit, {
      sessionId: 's1',
      id: 'r-1',
      fixes: ['Ship the seam', ''],
      remarks: 'About to ship',
    });

    mocks.invoke.mockResolvedValueOnce({ ok: false, error: 'disk full' });
    await expect(bridge.submitRetro('s1', 'r-1', [], '')).resolves.toEqual({
      ok: false,
      error: 'disk full',
    });

    mocks.invoke.mockResolvedValueOnce({ ok: false });
    await expect(bridge.submitRetro('s1', 'r-1', [], '')).resolves.toEqual({
      ok: false,
      error: 'Retro submit failed.',
    });

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.submitRetro('s1', 'r-1', [], '')).resolves.toEqual({
      ok: false,
      error: 'Retro submit failed.',
    });

    mocks.invoke.mockClear();
    await expect(bridge.submitRetro('', 'r-1', [], '')).rejects.toThrow(
      'Refused to send an invalid Retro submit request',
    );
    await expect(bridge.submitRetro('s1', '', [], '')).rejects.toThrow(
      'Refused to send an invalid Retro submit request',
    );
    await expect(
      bridge.submitRetro('s1', 'r-1', [7] as unknown as readonly string[], ''),
    ).rejects.toThrow('Refused to send an invalid Retro submit request');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('delivers validated change snapshots and drops malformed payloads', () => {
    const listener = vi.fn<(snapshot: RetroSnapshot) => void>();
    bridge.onRetroChanged(listener);

    expect(mocks.on).toHaveBeenCalledTimes(1);
    const channel = mocks.on.mock.calls[0]?.[0];
    const handler = mocks.on.mock.calls[0]?.[1];
    expect(channel).toBe(IPC_CHANNELS.retroChanged);
    expect(handler).toBeTypeOf('function');
    if (handler === undefined) {
      throw new Error('no Retro change listener registered');
    }

    const snapshot: RetroSnapshot = { sessionId: 's1', records: [pendingRecord] };
    handler({}, snapshot);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith(snapshot);

    listener.mockClear();
    for (const payload of [
      null,
      undefined,
      {},
      { sessionId: '', records: [] },
      { sessionId: 's1', records: 'nope' },
      { sessionId: 's1', records: [{ id: 'malformed' }] },
    ]) {
      handler({}, payload);
    }
    expect(listener).not.toHaveBeenCalled();
  });
});
