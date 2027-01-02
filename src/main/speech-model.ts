import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_MODEL_DOWNLOAD_FAILED_ERROR,
  SPEECH_MODEL_DOWNLOAD_URL,
  SPEECH_MODEL_FILE_NAME,
  SPEECH_MODEL_SHA256,
  clampDownloadPercent,
} from '../shared/speech';
import type { SpeechModelDownloadResult, SpeechModelStatus } from '../shared/speech';

interface SpeechModelFileSystem {
  mkdir(directory: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array>;
  appendFile(path: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

interface SpeechFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly contentLength: number | null;
  readonly body: ReadableStream<Uint8Array> | null;
}

type SpeechFetch = (url: string, signal: AbortSignal) => Promise<SpeechFetchResponse>;

interface SpeechModelManagerOptions {
  readonly modelDirectory: string;
  readonly fileSystem?: SpeechModelFileSystem;
  readonly fetch?: SpeechFetch;
  readonly digest?: (bytes: Uint8Array) => string;
}

export interface SpeechModelManager {
  status(): SpeechModelStatus;
  initialize(): Promise<SpeechModelStatus>;
  startDownload(): Promise<SpeechModelDownloadResult>;
  shutdown(): Promise<void>;
  onChange(listener: (status: SpeechModelStatus) => void): () => void;
}

const nodeFileSystem: SpeechModelFileSystem = {
  async mkdir(directory) {
    await mkdir(directory, { recursive: true });
  },
  async exists(path) {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  },
  async readFile(path) {
    return new Uint8Array(await readFile(path));
  },
  async appendFile(path, bytes) {
    await appendFile(path, bytes);
  },
  async rename(from, to) {
    await rename(from, to);
  },
  async remove(path) {
    await rm(path, { force: true });
  },
};

function sha256Digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchSpeechModel(url: string, signal: AbortSignal): Promise<SpeechFetchResponse> {
  const response = await fetch(url, { signal });
  const header = response.headers.get('content-length');
  const parsed = header === null ? Number.NaN : Number(header);
  return {
    ok: response.ok,
    status: response.status,
    contentLength: Number.isFinite(parsed) && parsed > 0 ? parsed : null,
    body: response.body,
  };
}

export function createSpeechModelManager(options: SpeechModelManagerOptions): SpeechModelManager {
  const fileSystem = options.fileSystem ?? nodeFileSystem;
  const fetchModel = options.fetch ?? fetchSpeechModel;
  const digest = options.digest ?? sha256Digest;
  const modelPath = join(options.modelDirectory, SPEECH_MODEL_FILE_NAME);
  const partialPath = `${modelPath}.part`;

  const listeners = new Set<(status: SpeechModelStatus) => void>();
  let current: SpeechModelStatus = EMPTY_SPEECH_MODEL_STATUS;
  let activeDownload: Promise<SpeechModelDownloadResult> | null = null;
  let abortController: AbortController | null = null;
  let closing = false;

  function setStatus(next: SpeechModelStatus): void {
    if (current.state === next.state && current.percent === next.percent) {
      return;
    }
    current = next;
    for (const listener of listeners) {
      listener(current);
    }
  }

  async function discardPartial(): Promise<void> {
    try {
      await fileSystem.remove(partialPath);
    } catch (error: unknown) {
      console.error('[pocockpit] failed to remove the partial Speech Model:', error);
    }
  }

  async function initialize(): Promise<SpeechModelStatus> {
    await discardPartial();
    await fileSystem.mkdir(options.modelDirectory).catch(() => undefined);
    let verified = false;
    try {
      if (await fileSystem.exists(modelPath)) {
        const bytes = await fileSystem.readFile(modelPath);
        if (digest(bytes) === SPEECH_MODEL_SHA256) {
          verified = true;
        } else {
          await fileSystem.remove(modelPath);
        }
      }
    } catch (error: unknown) {
      console.error('[pocockpit] failed to verify the Speech Model:', error);
    }
    if (verified) {
      setStatus({ state: 'ready', percent: 0 });
    } else {
      setStatus(EMPTY_SPEECH_MODEL_STATUS);
    }
    return current;
  }

  async function runDownload(controller: AbortController): Promise<SpeechModelDownloadResult> {
    try {
      await fileSystem.mkdir(options.modelDirectory);
      await fileSystem.remove(partialPath);
      const response = await fetchModel(SPEECH_MODEL_DOWNLOAD_URL, controller.signal);
      if (!response.ok || response.body === null) {
        throw new Error(`Speech Model download responded with HTTP ${String(response.status)}`);
      }
      const reader = response.body.getReader();
      const total = response.contentLength;
      let received = 0;
      let lastPercent = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value.length === 0) {
          continue;
        }
        await fileSystem.appendFile(partialPath, value);
        received += value.length;
        if (total !== null) {
          const percent = clampDownloadPercent((received / total) * 100);
          if (percent !== lastPercent) {
            lastPercent = percent;
            setStatus({ state: 'downloading', percent });
          }
        }
      }
      if (controller.signal.aborted) {
        throw new Error('Speech Model download aborted');
      }
      const bytes = await fileSystem.readFile(partialPath);
      if (digest(bytes) !== SPEECH_MODEL_SHA256) {
        throw new Error('Speech Model checksum mismatch');
      }
      await fileSystem.rename(partialPath, modelPath);
      setStatus({ state: 'ready', percent: 0 });
      return { ok: true };
    } catch (error: unknown) {
      await fileSystem.remove(partialPath).catch(() => undefined);
      if (closing || controller.signal.aborted) {
        setStatus(EMPTY_SPEECH_MODEL_STATUS);
      } else {
        console.error('[pocockpit] Speech Model download failed:', error);
        setStatus({ state: 'failed', percent: 0 });
      }
      return { ok: false, error: SPEECH_MODEL_DOWNLOAD_FAILED_ERROR };
    }
  }

  function startDownload(): Promise<SpeechModelDownloadResult> {
    if (current.state === 'ready') {
      return Promise.resolve({ ok: true });
    }
    if (activeDownload !== null) {
      return activeDownload;
    }
    const controller = new AbortController();
    abortController = controller;
    setStatus({ state: 'downloading', percent: 0 });
    const task = runDownload(controller).finally(() => {
      if (abortController === controller) {
        abortController = null;
      }
      if (activeDownload === task) {
        activeDownload = null;
      }
    });
    activeDownload = task;
    return task;
  }

  async function shutdown(): Promise<void> {
    closing = true;
    abortController?.abort();
    const pending = activeDownload;
    if (pending !== null) {
      try {
        await pending;
      } catch {
        // The download reports its own failure result.
      }
    }
    await discardPartial();
    setStatus(EMPTY_SPEECH_MODEL_STATUS);
  }

  return {
    status: () => current,
    initialize,
    startDownload,
    shutdown,
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
