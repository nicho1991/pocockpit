import { beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge } from '../src/shared/bridge';
import { PROJECT_CREATE_FAILED_ERROR } from '../src/shared/project';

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

const request = {
  name: 'Acme',
  directory: '/proj',
  branch: 'feat/teal-kyoto-otter',
  note: '',
};

const rootProject = {
  id: 'p_root',
  name: 'Acme',
  notes: '',
  archived: false,
  directory: '/proj',
  branch: 'feat/teal-kyoto-otter',
  initialRepoPaths: [''],
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Project create preload bridge', () => {
  it('passes through a created Project with a root-repo baseline', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: true, project: rootProject });

    await expect(bridge.createProjectWithDetails(request)).resolves.toEqual({
      ok: true,
      project: rootProject,
    });
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.catalogCreateProject, request);
  });

  it('reports malformed create responses as a generic failure instead of a Name error', async () => {
    mocks.invoke.mockResolvedValueOnce({ ok: true, project: { id: '' } });

    await expect(bridge.createProjectWithDetails(request)).resolves.toEqual({
      ok: false,
      reason: 'failed',
      error: PROJECT_CREATE_FAILED_ERROR,
    });
  });
});
