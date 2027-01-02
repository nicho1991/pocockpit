import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it, vi } from 'vitest';

import { registerSkillsBridge } from '../src/main/skills-bridge';
import type { SkillsBridgeService } from '../src/main/skills-bridge';
import { EMPTY_SKILLS_OVERVIEW, IPC_CHANNELS } from '../src/shared/bridge';
import type { SkillsOverview } from '../src/shared/bridge';
import type { SkillPreferences, SkillsPreferencesUpdate } from '../src/shared/skills';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
}

interface FakeIpc {
  readonly handlers: Map<string, EventListener>;
  readonly removed: string[];
  handle(channel: string, listener: EventListener): void;
  removeHandler(channel: string): void;
}

function createFakeWebContents(): FakeWebContents {
  const sent: { readonly channel: string; readonly payload: unknown }[] = [];
  return {
    sent,
    send(channel, ...args) {
      sent.push({ channel, payload: args[0] });
    },
    isDestroyed: () => false,
  };
}

const baseOverview: SkillsOverview = {
  preferences: { order: 'skills', window: '30d', disabledSkills: [] },
  skills: [
    {
      name: 'grill',
      description: 'Grill the docs',
      filePath: '/agent/skills/grill/SKILL.md',
      baseDir: '/agent/skills/grill',
      sourceKind: 'user',
      disableModelInvocation: false,
    },
  ],
  commands: [{ name: 'review', description: 'Review code', commandType: 'prompt' }],
  counts: {
    grill: { last30: { explicit: 1, agentLoaded: 2 }, allTime: { explicit: 3, agentLoaded: 4 } },
  },
};

function withPreferences(preferences: SkillPreferences): SkillsOverview {
  return { ...baseOverview, preferences };
}

function createHarness(
  options: {
    readonly overview?: SkillsOverview;
    readonly getError?: Error;
    readonly updateError?: Error;
  } = {},
) {
  const handlers = new Map<string, EventListener>();
  const removed: string[] = [];
  const fakeIpc: FakeIpc = {
    handlers,
    removed,
    handle(channel, listener) {
      handlers.set(channel, listener);
    },
    removeHandler(channel) {
      removed.push(channel);
      handlers.delete(channel);
    },
  };
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  let overview = options.overview ?? baseOverview;
  const getCalls = { count: 0 };
  const updates: SkillsPreferencesUpdate[] = [];
  const service: SkillsBridgeService = {
    getOverview() {
      getCalls.count += 1;
      if (options.getError !== undefined) {
        return Promise.reject(options.getError);
      }
      return Promise.resolve(overview);
    },
    updatePreferences(update) {
      updates.push(update);
      if (options.updateError !== undefined) {
        return Promise.reject(options.updateError);
      }
      const preferences: SkillPreferences =
        update.type === 'order'
          ? { ...overview.preferences, order: update.order }
          : update.type === 'window'
            ? { ...overview.preferences, window: update.window }
            : update.type === 'toggle'
              ? {
                  ...overview.preferences,
                  disabledSkills: update.enabled
                    ? overview.preferences.disabledSkills.filter((name) => name !== update.name)
                    : [...overview.preferences.disabledSkills, update.name],
                }
              : { ...overview.preferences, disabledSkills: update.disabledSkills };
      overview = withPreferences(preferences);
      return Promise.resolve(overview);
    },
  };
  const invalidated: SkillPreferences[] = [];
  const presented: SkillPreferences[] = [];
  const bridge = registerSkillsBridge(fakeIpc as unknown as IpcMain, () => window, service, {
    invalidateDraftRuntime: (preferences) => invalidated.push(preferences),
    pushPresentation: (preferences) => presented.push(preferences),
  });
  const handler = (channel: string): EventListener => {
    const found = handlers.get(channel);
    if (found === undefined) {
      throw new Error(`no IPC handler registered for ${channel}`);
    }
    return found;
  };
  return {
    sender,
    foreignSender,
    window,
    bridge,
    service,
    getCalls,
    updates,
    invalidated,
    presented,
    handler,
    hasHandler: (channel: string): boolean => handlers.has(channel),
    removed,
    setOverview(next: SkillsOverview): void {
      overview = next;
    },
  };
}

describe('Skills bridge', () => {
  it('returns the overview only to the app window', async () => {
    const harness = createHarness();
    const getHandler = harness.handler(IPC_CHANNELS.skillsGetOverview);

    await expect(getHandler({ sender: harness.sender })).resolves.toEqual(baseOverview);
    expect(harness.getCalls.count).toBe(1);

    await expect(getHandler({ sender: harness.foreignSender })).resolves.toBeNull();
    expect(harness.getCalls.count).toBe(1);
  });

  it('fails soft when the overview cannot be loaded', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const harness = createHarness({ getError: new Error('load failed') });
      await expect(
        harness.handler(IPC_CHANNELS.skillsGetOverview)({ sender: harness.sender }),
      ).resolves.toBeNull();
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('rejects invalid preference payloads and non-app senders without mutating', async () => {
    const harness = createHarness();
    const updateHandler = harness.handler(IPC_CHANNELS.skillsUpdatePreferences);

    await expect(
      updateHandler({ sender: harness.foreignSender }, { type: 'order', order: 'commands' }),
    ).resolves.toBeNull();
    await expect(
      updateHandler({ sender: harness.sender }, { type: 'order', order: 'bogus' }),
    ).resolves.toBeNull();
    await expect(
      updateHandler({ sender: harness.sender }, { type: 'toggle', name: '', enabled: false }),
    ).resolves.toBeNull();

    expect(harness.updates).toEqual([]);
    expect(harness.invalidated).toEqual([]);
    expect(harness.presented).toEqual([]);
    expect(harness.sender.sent).toEqual([]);
  });

  it('persists updates, runs hooks, pushes changed state, and returns the overview', async () => {
    const harness = createHarness();
    const updateHandler = harness.handler(IPC_CHANNELS.skillsUpdatePreferences);

    const result = await updateHandler(
      { sender: harness.sender },
      {
        type: 'toggle',
        name: 'grill',
        enabled: false,
      },
    );
    const expectedPreferences: SkillPreferences = {
      order: 'skills',
      window: '30d',
      disabledSkills: ['grill'],
    };
    expect(harness.updates).toEqual([{ type: 'toggle', name: 'grill', enabled: false }]);
    expect(harness.invalidated).toEqual([expectedPreferences]);
    expect(harness.presented).toEqual([expectedPreferences]);
    expect(harness.sender.sent).toEqual([
      {
        channel: IPC_CHANNELS.skillsChanged,
        payload: withPreferences(expectedPreferences),
      },
    ]);
    expect(result).toEqual(withPreferences(expectedPreferences));
  });

  it('fails soft when updating preferences throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const harness = createHarness({ updateError: new Error('save failed') });
      await expect(
        harness.handler(IPC_CHANNELS.skillsUpdatePreferences)(
          { sender: harness.sender },
          { type: 'window', window: 'all' },
        ),
      ).resolves.toBeNull();
      expect(harness.invalidated).toEqual([]);
      expect(harness.presented).toEqual([]);
      expect(harness.sender.sent).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('notifies the window with a fresh overview and cleans up handlers on dispose', async () => {
    const harness = createHarness();
    harness.setOverview({
      ...baseOverview,
      counts: {
        grill: {
          last30: { explicit: 5, agentLoaded: 0 },
          allTime: { explicit: 5, agentLoaded: 0 },
        },
      },
    });

    await harness.bridge.notifyChanged();
    expect(harness.sender.sent).toHaveLength(1);
    expect(harness.sender.sent[0]?.channel).toBe(IPC_CHANNELS.skillsChanged);
    expect(harness.sender.sent[0]?.payload).toEqual({
      ...baseOverview,
      counts: {
        grill: {
          last30: { explicit: 5, agentLoaded: 0 },
          allTime: { explicit: 5, agentLoaded: 0 },
        },
      },
    });

    harness.bridge.dispose();
    expect(harness.hasHandler(IPC_CHANNELS.skillsGetOverview)).toBe(false);
    expect(harness.hasHandler(IPC_CHANNELS.skillsUpdatePreferences)).toBe(false);
    expect(harness.removed).toEqual([
      IPC_CHANNELS.skillsGetOverview,
      IPC_CHANNELS.skillsUpdatePreferences,
    ]);
  });

  it('exposes the empty overview fallback shape', () => {
    expect(EMPTY_SKILLS_OVERVIEW).toEqual({
      preferences: { order: 'skills', window: '30d', disabledSkills: [] },
      skills: [],
      commands: [],
      counts: {},
    });
  });
});
