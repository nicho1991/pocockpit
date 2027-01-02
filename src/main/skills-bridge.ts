import type { BrowserWindow, IpcMain } from 'electron';

import { IPC_CHANNELS, parseSkillsPreferencesUpdate } from '../shared/bridge';
import type { SkillsOverview } from '../shared/bridge';
import type { SkillPreferences, SkillsPreferencesUpdate } from '../shared/skills';
import { isFromWindow } from './ipc-window';

export interface SkillsBridgeService {
  getOverview(): Promise<SkillsOverview> | SkillsOverview;
  updatePreferences(update: SkillsPreferencesUpdate): Promise<SkillsOverview> | SkillsOverview;
  peekOverview?(): Promise<SkillsOverview | null> | SkillsOverview | null;
}

export interface SkillsBridgeOptions {
  readonly invalidateDraftRuntime?: (preferences: SkillPreferences) => void;
  readonly pushPresentation?: (preferences: SkillPreferences) => void;
}

export interface SkillsBridgeController {
  notifyChanged(): Promise<void>;
  dispose(): void;
}

export function registerSkillsBridge(
  ipc: IpcMain,
  getWindow: () => BrowserWindow | null,
  service: SkillsBridgeService,
  options: SkillsBridgeOptions = {},
): SkillsBridgeController {
  const sendChanged = (overview: SkillsOverview): void => {
    const window = getWindow();
    if (window !== null && !window.isDestroyed()) {
      window.webContents.send(IPC_CHANNELS.skillsChanged, overview);
    }
  };

  ipc.handle(IPC_CHANNELS.skillsGetOverview, async (event): Promise<SkillsOverview | null> => {
    if (!isFromWindow(event.sender, getWindow())) {
      return null;
    }
    try {
      return await service.getOverview();
    } catch (error) {
      console.error('[pocockpit] failed to load the Skills overview:', error);
      return null;
    }
  });

  ipc.handle(
    IPC_CHANNELS.skillsUpdatePreferences,
    async (event, payload: unknown): Promise<SkillsOverview | null> => {
      if (!isFromWindow(event.sender, getWindow())) {
        return null;
      }
      const update = parseSkillsPreferencesUpdate(payload);
      if (update === null) {
        return null;
      }
      try {
        const overview = await service.updatePreferences(update);
        // Window changes only affect Settings counts; order and disabled skills change slash
        // surfaces and must invalidate cached draft runtimes and update running Sessions live.
        if (update.type !== 'window') {
          options.invalidateDraftRuntime?.(overview.preferences);
          options.pushPresentation?.(overview.preferences);
        }
        sendChanged(overview);
        return overview;
      } catch (error) {
        console.error('[pocockpit] failed to update Skills preferences:', error);
        return null;
      }
    },
  );

  return {
    async notifyChanged(): Promise<void> {
      try {
        const overview = (await service.peekOverview?.()) ?? (await service.getOverview());
        sendChanged(overview);
      } catch (error) {
        console.error('[pocockpit] failed to publish the Skills overview:', error);
      }
    },
    dispose(): void {
      ipc.removeHandler(IPC_CHANNELS.skillsGetOverview);
      ipc.removeHandler(IPC_CHANNELS.skillsUpdatePreferences);
    },
  };
}
