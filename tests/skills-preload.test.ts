import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EMPTY_SKILLS_OVERVIEW, IPC_CHANNELS } from '../src/shared/bridge';
import type { PocockpitBridge, SkillsOverview } from '../src/shared/bridge';
import type { SkillOrder, SkillWindowKey } from '../src/shared/skills';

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

const overview: SkillsOverview = {
  preferences: { order: 'commands', window: 'all', disabledSkills: ['grill'] },
  skills: [
    {
      name: 'grill',
      description: 'Grill the docs',
      filePath: '/agent/skills/grill/SKILL.md',
      baseDir: '/agent/skills/grill',
      sourceKind: 'user',
      disableModelInvocation: false,
    },
    {
      name: 'deploy',
      description: 'Deploy app',
      filePath: '/work/acme/.pi/skills/deploy/SKILL.md',
      baseDir: '/work/acme/.pi/skills/deploy',
      sourceKind: 'project',
      projectName: 'Acme',
      projectDirectory: '/work/acme',
      disableModelInvocation: true,
    },
  ],
  commands: [
    {
      name: 'model',
      description: 'Select model',
      argumentHint: '<provider/model>',
      commandType: 'builtin',
    },
  ],
  counts: {
    grill: { last30: { explicit: 1, agentLoaded: 2 }, allTime: { explicit: 3, agentLoaded: 4 } },
  },
};

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.send.mockReset();
  mocks.on.mockReset();
});

describe('Skills preload bridge', () => {
  it('loads and validates the Skills overview', async () => {
    expect(mocks.state.exposedName).toBe('pocockpit');
    mocks.invoke.mockResolvedValueOnce(overview);

    await expect(bridge.getSkillsOverview()).resolves.toEqual(overview);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.skillsGetOverview);
  });

  it('falls back to the empty overview for malformed payloads and IPC rejections', async () => {
    mocks.invoke.mockResolvedValueOnce({ ...overview, preferences: { order: 'bad' } });
    await expect(bridge.getSkillsOverview()).resolves.toEqual(EMPTY_SKILLS_OVERVIEW);

    mocks.invoke.mockResolvedValueOnce({
      ...overview,
      commands: [{ name: 'x', commandType: 'x' }],
    });
    await expect(bridge.getSkillsOverview()).resolves.toEqual(EMPTY_SKILLS_OVERVIEW);

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.getSkillsOverview()).resolves.toEqual(EMPTY_SKILLS_OVERVIEW);
  });

  it('sends validated order, window, toggle, and disabled-set updates', async () => {
    mocks.invoke.mockResolvedValue(overview);

    await expect(bridge.setSkillsOrder('commands')).resolves.toEqual(overview);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.skillsUpdatePreferences, {
      type: 'order',
      order: 'commands',
    });

    await expect(bridge.setSkillsWindow('all')).resolves.toEqual(overview);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.skillsUpdatePreferences, {
      type: 'window',
      window: 'all',
    });

    await expect(bridge.toggleSkill('grill', false)).resolves.toEqual(overview);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.skillsUpdatePreferences, {
      type: 'toggle',
      name: 'grill',
      enabled: false,
    });

    await expect(bridge.setDisabledSkills(['grill', 'deploy'])).resolves.toEqual(overview);
    expect(mocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.skillsUpdatePreferences, {
      type: 'disabled-skills',
      disabledSkills: ['grill', 'deploy'],
    });
  });

  it('refuses invalid preference updates before invoking IPC', async () => {
    await expect(bridge.setSkillsOrder('invalid' as SkillOrder)).rejects.toThrow(
      'Refused to send an invalid Skills preference update',
    );
    await expect(bridge.setSkillsWindow('invalid' as SkillWindowKey)).rejects.toThrow(
      'Refused to send an invalid Skills preference update',
    );
    await expect(bridge.toggleSkill('', true)).rejects.toThrow(
      'Refused to send an invalid Skills preference update',
    );
    await expect(bridge.setDisabledSkills(['grill', 1 as unknown as string])).rejects.toThrow(
      'Refused to send an invalid Skills preference update',
    );
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('returns null for malformed update replies and IPC rejections', async () => {
    mocks.invoke.mockResolvedValueOnce({ ...overview, counts: { grill: { last30: {} } } });
    await expect(bridge.setSkillsOrder('skills')).resolves.toBeNull();

    mocks.invoke.mockRejectedValueOnce(new Error('ipc failed'));
    await expect(bridge.toggleSkill('grill', true)).resolves.toBeNull();
  });

  it('subscribes to skill changes and ignores malformed payloads', () => {
    const listener = vi.fn();
    bridge.onSkillsChanged(listener);
    expect(mocks.on).toHaveBeenCalledTimes(1);
    expect(mocks.on.mock.calls[0]?.[0]).toBe(IPC_CHANNELS.skillsChanged);
    const registered = mocks.on.mock.calls[0]?.[1];
    expect(registered).toBeTypeOf('function');

    registered?.(null, overview);
    expect(listener).toHaveBeenCalledWith(overview);

    registered?.(null, { ...overview, skills: [{ name: 'broken' }] });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
