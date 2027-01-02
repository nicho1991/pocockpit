import { describe, expect, it, vi } from 'vitest';

import { createSpeechModelManager } from '../src/main/speech-model';
import {
  SPEECH_MODEL_DOWNLOAD_URL,
  SPEECH_MODEL_FILE_NAME,
  SPEECH_MODEL_SHA256,
} from '../src/shared/speech';
import type { SpeechModelStatus } from '../src/shared/speech';

const MODEL_DIR = '/home/user/.config/pocockpit/whisper';
const MODEL_PATH = `${MODEL_DIR}/${SPEECH_MODEL_FILE_NAME}`;
const PARTIAL_PATH = `${MODEL_PATH}.part`;

interface FakeFileSystem {
  readonly files: Map<string, Uint8Array>;
  readonly dirs: Set<string>;
  readonly fs: {
    mkdir(directory: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    readFile(path: string): Promise<Uint8Array>;
    appendFile(path: string, bytes: Uint8Array): Promise<void>;
    rename(from: string, to: string): Promise<void>;
    remove(path: string): Promise<void>;
  };
}

function createFakeFileSystem(): FakeFileSystem {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>();
  return {
    files,
    dirs,
    fs: {
      mkdir(directory) {
        dirs.add(directory);
        return Promise.resolve();
      },
      exists(path) {
        return Promise.resolve(files.has(path));
      },
      readFile(path) {
        const data = files.get(path);
        if (data === undefined) {
          return Promise.reject(new Error(`ENOENT: ${path}`));
        }
        return Promise.resolve(new Uint8Array(data));
      },
      appendFile(path, bytes) {
        const previous = files.get(path) ?? new Uint8Array();
        const next = new Uint8Array(previous.length + bytes.length);
        next.set(previous);
        next.set(bytes, previous.length);
        files.set(path, next);
        return Promise.resolve();
      },
      rename(from, to) {
        const data = files.get(from);
        if (data === undefined) {
          return Promise.reject(new Error(`ENOENT: ${from}`));
        }
        files.delete(from);
        files.set(to, data);
        return Promise.resolve();
      },
      remove(path) {
        files.delete(path);
        return Promise.resolve();
      },
    },
  };
}

interface FakeFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly contentLength: number | null;
  readonly body: ReadableStream<Uint8Array> | null;
}

function streamedResponse(chunks: readonly Uint8Array[], contentLength: number | null) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return Promise.resolve<FakeFetchResponse>({ ok: true, status: 200, contentLength, body });
}

const GOOD_MODEL = new TextEncoder().encode('good-model');

function goodDigest(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes) === 'good-model' ? SPEECH_MODEL_SHA256 : 'bad-digest';
}

function createManager(
  fileSystem: FakeFileSystem,
  fetchImpl: (url: string, signal: AbortSignal) => Promise<FakeFetchResponse>,
) {
  const events: SpeechModelStatus[] = [];
  const manager = createSpeechModelManager({
    modelDirectory: MODEL_DIR,
    fileSystem: fileSystem.fs,
    fetch: fetchImpl,
    digest: goodDigest,
  });
  manager.onChange((status) => {
    events.push(status);
  });
  return { manager, events };
}

describe('Speech Model manager startup verification', () => {
  it('reports missing without fetching and discards a stale partial file', async () => {
    const fileSystem = createFakeFileSystem();
    fileSystem.files.set(PARTIAL_PATH, new Uint8Array([1, 2, 3]));
    const fetchImpl = vi.fn();
    const { manager } = createManager(fileSystem, fetchImpl);

    await expect(manager.initialize()).resolves.toEqual({ state: 'missing', percent: 0 });
    expect(manager.status()).toEqual({ state: 'missing', percent: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fileSystem.files.has(PARTIAL_PATH)).toBe(false);
  });

  it('reports ready without fetching when a present model matches the pinned sha256', async () => {
    const fileSystem = createFakeFileSystem();
    fileSystem.files.set(MODEL_PATH, GOOD_MODEL);
    const fetchImpl = vi.fn();
    const { manager, events } = createManager(fileSystem, fetchImpl);

    await expect(manager.initialize()).resolves.toEqual({ state: 'ready', percent: 0 });
    expect(manager.status()).toEqual({ state: 'ready', percent: 0 });
    expect(events).toEqual([{ state: 'ready', percent: 0 }]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fileSystem.files.has(MODEL_PATH)).toBe(true);
  });

  it('removes a hash-mismatched model file and reports missing', async () => {
    const fileSystem = createFakeFileSystem();
    fileSystem.files.set(MODEL_PATH, new TextEncoder().encode('corrupt'));
    const fetchImpl = vi.fn();
    const { manager } = createManager(fileSystem, fetchImpl);

    await expect(manager.initialize()).resolves.toEqual({ state: 'missing', percent: 0 });
    expect(fileSystem.files.has(MODEL_PATH)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('Speech Model manager download', () => {
  it('streams to a partial file with progress, verifies sha256, then renames to ready', async () => {
    const fileSystem = createFakeFileSystem();
    const calls: string[] = [];
    const fetchImpl = vi.fn((url: string) => {
      calls.push(url);
      return streamedResponse([GOOD_MODEL.slice(0, 5), GOOD_MODEL.slice(5)], GOOD_MODEL.length);
    });
    const { manager, events } = createManager(fileSystem, fetchImpl);
    await manager.initialize();

    await expect(manager.startDownload()).resolves.toEqual({ ok: true });

    expect(calls).toEqual([SPEECH_MODEL_DOWNLOAD_URL]);
    expect(events).toEqual([
      { state: 'downloading', percent: 0 },
      { state: 'downloading', percent: 50 },
      { state: 'downloading', percent: 100 },
      { state: 'ready', percent: 0 },
    ]);
    expect(fileSystem.files.has(PARTIAL_PATH)).toBe(false);
    expect(fileSystem.files.get(MODEL_PATH)).toEqual(GOOD_MODEL);
    expect(fileSystem.dirs.has(MODEL_DIR)).toBe(true);
  });

  it('reports failed on a network error and retries to ready on the next attempt', async () => {
    const fileSystem = createFakeFileSystem();
    let attempt = 0;
    const fetchImpl = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) {
        return Promise.reject(new Error('offline'));
      }
      return streamedResponse([GOOD_MODEL], GOOD_MODEL.length);
    });
    const { manager } = createManager(fileSystem, fetchImpl);
    await manager.initialize();

    await expect(manager.startDownload()).resolves.toMatchObject({ ok: false });
    expect(manager.status()).toEqual({ state: 'failed', percent: 0 });
    expect(fileSystem.files.has(PARTIAL_PATH)).toBe(false);
    expect(fileSystem.files.has(MODEL_PATH)).toBe(false);

    await expect(manager.startDownload()).resolves.toEqual({ ok: true });
    expect(manager.status()).toEqual({ state: 'ready', percent: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reports failed and removes the partial file when the sha256 does not match', async () => {
    const fileSystem = createFakeFileSystem();
    const bad = new TextEncoder().encode('corrupt');
    const fetchImpl = vi.fn(() => streamedResponse([bad], bad.length));
    const { manager } = createManager(fileSystem, fetchImpl);
    await manager.initialize();

    await expect(manager.startDownload()).resolves.toMatchObject({ ok: false });
    expect(manager.status()).toEqual({ state: 'failed', percent: 0 });
    expect(fileSystem.files.has(PARTIAL_PATH)).toBe(false);
    expect(fileSystem.files.has(MODEL_PATH)).toBe(false);
  });

  it('does not download again when the model is already ready', async () => {
    const fileSystem = createFakeFileSystem();
    fileSystem.files.set(MODEL_PATH, GOOD_MODEL);
    const fetchImpl = vi.fn();
    const { manager } = createManager(fileSystem, fetchImpl);
    await manager.initialize();

    await expect(manager.startDownload()).resolves.toEqual({ ok: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cancels a running download and discards the partial file on shutdown', async () => {
    const fileSystem = createFakeFileSystem();
    let started = false;
    const fetchImpl = vi.fn((_url: string, signal: AbortSignal) => {
      started = true;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(GOOD_MODEL.slice(0, 4));
          signal.addEventListener(
            'abort',
            () => {
              controller.error(new Error('aborted'));
            },
            { once: true },
          );
        },
      });
      return Promise.resolve<FakeFetchResponse>({
        ok: true,
        status: 200,
        contentLength: GOOD_MODEL.length,
        body,
      });
    });
    const { manager } = createManager(fileSystem, fetchImpl);
    await manager.initialize();

    const download = manager.startDownload();
    await vi.waitFor(() => {
      expect(started).toBe(true);
      expect(fileSystem.files.has(PARTIAL_PATH)).toBe(true);
    });

    await manager.shutdown();
    await expect(download).resolves.toMatchObject({ ok: false });
    expect(manager.status()).toEqual({ state: 'missing', percent: 0 });
    expect(fileSystem.files.has(PARTIAL_PATH)).toBe(false);
    expect(fileSystem.files.has(MODEL_PATH)).toBe(false);

    await expect(manager.initialize()).resolves.toEqual({ state: 'missing', percent: 0 });
  });
});
