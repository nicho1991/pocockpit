import type { BrowserWindow, IpcMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { registerArtifactBridge } from '../src/main/artifact-bridge';
import type { ArtifactOpener } from '../src/main/artifact-bridge';
import type { SessionManager } from '../src/main/session-manager';
import { parseArtifactSnapshot } from '../src/shared/bridge';
import { IPC_CHANNELS, parseOpenArtifactResult, parseSessionArtifact } from '../src/shared/bridge';
import type { SessionArtifact } from '../src/shared/bridge';

type EventListener = (event: { readonly sender: FakeWebContents }, payload?: unknown) => unknown;

interface FakeWebContents {
  readonly sent: { readonly channel: string; readonly payload: unknown }[];
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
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

interface FakeOpener extends ArtifactOpener {
  readonly external: string[];
  readonly paths: string[];
  externalError: Error | null;
  pathFailure: string;
}

function createFakeOpener(): FakeOpener {
  const opener: FakeOpener = {
    external: [],
    paths: [],
    externalError: null,
    pathFailure: '',
    openExternal(url: string): Promise<void> {
      opener.external.push(url);
      return opener.externalError === null
        ? Promise.resolve()
        : Promise.reject(opener.externalError);
    },
    openPath(path: string): Promise<string> {
      opener.paths.push(path);
      return Promise.resolve(opener.pathFailure);
    },
  };
  return opener;
}

interface Harness {
  readonly sender: FakeWebContents;
  readonly foreignSender: FakeWebContents;
  readonly opener: FakeOpener;
  readonly openHandler: EventListener;
  readonly snapshotHandler: EventListener;
  publish(event: SessionArtifact): void;
}

function createHarness(options: { readonly fileExists?: (path: string) => boolean } = {}): Harness {
  const sender = createFakeWebContents();
  const foreignSender = createFakeWebContents();
  const opener = createFakeOpener();
  const listeners: ((event: SessionArtifact) => void)[] = [];
  const handleHandlers = new Map<string, EventListener>();
  const fakeIpc = {
    handle(channel: string, listener: EventListener) {
      handleHandlers.set(channel, listener);
    },
  };
  const storedArtifact = {
    kind: 'image',
    title: 'Stored screenshot',
    ref: '/work/alpha/shots/stored.png',
  };
  const manager = {
    onArtifactPublished(listener: (event: SessionArtifact) => void) {
      listeners.push(listener);
      return () => undefined;
    },
    getArtifactSnapshot() {
      return { sessions: { archived1: [storedArtifact] } };
    },
  } as unknown as SessionManager;
  const window = {
    webContents: sender,
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  registerArtifactBridge(fakeIpc as unknown as IpcMain, () => window, manager, opener, {
    fileExists: options.fileExists ?? (() => true),
  });
  const openHandler = handleHandlers.get(IPC_CHANNELS.artifactOpen);
  if (openHandler === undefined) {
    throw new Error('no IPC handler registered for artifact open');
  }
  const snapshotHandler = handleHandlers.get(IPC_CHANNELS.artifactSnapshot);
  if (snapshotHandler === undefined) {
    throw new Error('no IPC handler registered for artifact snapshot');
  }
  return {
    sender,
    foreignSender,
    opener,
    openHandler,
    snapshotHandler,
    publish(event) {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

describe('artifact bridge', () => {
  it('broadcasts published Artifacts to the window', () => {
    const harness = createHarness();
    const event: SessionArtifact = {
      sessionId: 'a1',
      artifact: {
        kind: 'link',
        title: 'Checkout flow prototype',
        ref: 'http://localhost:5173/checkout',
      },
    };

    harness.publish(event);

    const broadcast = harness.sender.sent.at(-1);
    expect(broadcast?.channel).toBe(IPC_CHANNELS.artifactPublished);
    expect(parseSessionArtifact(broadcast?.payload)).toEqual(event);
  });

  it('returns the stored Artifact snapshot for every Session to the window', async () => {
    const harness = createHarness();

    const snapshot = parseArtifactSnapshot(
      await harness.snapshotHandler({ sender: harness.sender }),
    );
    const foreign = parseArtifactSnapshot(
      await harness.snapshotHandler({ sender: harness.foreignSender }),
    );

    expect(snapshot).toEqual({
      sessions: {
        archived1: [
          {
            kind: 'image',
            title: 'Stored screenshot',
            ref: '/work/alpha/shots/stored.png',
          },
        ],
      },
    });
    expect(foreign).toEqual({ sessions: {} });
  });

  it('opens links externally and files through the default app', async () => {
    const harness = createHarness();

    const link = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'link', ref: 'https://preview.example.dev/pr-42' },
      ),
    );
    const file = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'file', ref: '/work/alpha/report.csv' },
      ),
    );
    const image = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'image', ref: '/work/alpha/hero.png' },
      ),
    );

    expect(link).toEqual({ ok: true });
    expect(file).toEqual({ ok: true });
    expect(image).toEqual({ ok: true });
    expect(harness.opener.external).toEqual(['https://preview.example.dev/pr-42']);
    expect(harness.opener.paths).toEqual(['/work/alpha/report.csv', '/work/alpha/hero.png']);
  });

  it('reports a missing file before asking the OS to open it', async () => {
    const harness = createHarness({ fileExists: () => false });

    const result = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'file', ref: '/work/alpha/missing.csv' },
      ),
    );

    expect(result).toEqual({
      ok: false,
      error: 'The file no longer exists: /work/alpha/missing.csv',
    });
    expect(harness.opener.paths).toEqual([]);
  });

  it('reports a failed file open instead of crashing', async () => {
    const harness = createHarness();
    harness.opener.pathFailure = 'Failed to show item: No such file or directory';

    const result = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'file', ref: '/work/alpha/missing.csv' },
      ),
    );

    expect(result).toEqual({
      ok: false,
      error: 'Failed to show item: No such file or directory',
    });
  });

  it('reports a rejected external URL open', async () => {
    const harness = createHarness();
    harness.opener.externalError = new Error('no browser available');

    const result = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'link', ref: 'https://example.dev' },
      ),
    );

    expect(result).toEqual({ ok: false, error: 'no browser available' });
  });

  it('ignores foreign senders and malformed open requests', async () => {
    const harness = createHarness();

    const foreign = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.foreignSender },
        { kind: 'file', ref: '/work/alpha/report.csv' },
      ),
    );
    const malformed = parseOpenArtifactResult(
      await harness.openHandler(
        { sender: harness.sender },
        { kind: 'link', ref: '/work/alpha/report.csv' },
      ),
    );

    expect(foreign?.ok).toBe(false);
    expect(malformed?.ok).toBe(false);
    expect(harness.opener.external).toEqual([]);
    expect(harness.opener.paths).toEqual([]);
  });
});
