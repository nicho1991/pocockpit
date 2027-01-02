import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import {
  EMPTY_SPEECH_VOICE_STATUS,
  SPEECH_VOICE_THREADS,
  normalizeDictation,
} from '../shared/speech';
import type { SpeechVoiceResult, SpeechVoiceStatus } from '../shared/speech';
import { resolveSandboxHarnessPath } from './sandbox-start';

const PARECORD_BINARY = 'parecord';
const RECORDER_STOP_GRACE_MS = 2000;
const RECORDER_KILL_SETTLE_MS = 500;

export interface RecorderOutcome {
  readonly failed: boolean;
}

export interface RecorderRequest {
  readonly binary: string;
  readonly args: readonly string[];
  readonly path: string;
}

export interface RecorderHandle {
  watch(listener: (outcome: RecorderOutcome) => void): void;
  stop(): Promise<RecorderOutcome>;
  abort(): void;
}

export type RecorderStarter = (request: RecorderRequest) => RecorderHandle;

export interface TranscriberRequest {
  readonly binary: string;
  readonly args: readonly string[];
  readonly textPath: string;
}

export interface TranscriberResult {
  readonly ok: boolean;
  readonly text: string;
}

export type TranscriberRunner = (
  request: TranscriberRequest,
  signal: AbortSignal,
) => Promise<TranscriberResult>;

export interface SpeechVoiceFileSystem {
  remove(path: string): Promise<void>;
  readText(path: string): Promise<string>;
}

export interface SpeechVoiceControllerOptions {
  readonly modelPath: string;
  readonly enginePath: string | null;
  readonly temporaryDirectory: string;
  readonly startRecorder?: RecorderStarter;
  readonly runTranscriber?: TranscriberRunner;
  readonly fileSystem?: SpeechVoiceFileSystem;
  readonly createId?: () => string;
}

export interface SpeechVoiceController {
  status(): SpeechVoiceStatus;
  start(): Promise<SpeechVoiceResult>;
  stop(): Promise<SpeechVoiceResult>;
  cancel(): Promise<void>;
  shutdown(): Promise<void>;
  onChange(listener: (status: SpeechVoiceStatus) => void): () => void;
}

export function resolveSpeechEnginePath(candidates: readonly string[]): string | null {
  return resolveSandboxHarnessPath(candidates);
}

export function parecordArgs(path: string): readonly string[] {
  return [
    '--client-name=Pocockpit',
    '--stream-name=Voice Input',
    '--file-format=wav',
    '--rate=16000',
    '--channels=1',
    '--format=s16le',
    path,
  ];
}

export function whisperArgs(options: {
  readonly modelPath: string;
  readonly wavPath: string;
  readonly outputPrefix: string;
}): readonly string[] {
  return [
    '-m',
    options.modelPath,
    '-f',
    options.wavPath,
    '-t',
    String(SPEECH_VOICE_THREADS),
    '-otxt',
    '-of',
    options.outputPrefix,
    '-nt',
    '-np',
  ];
}

function killQuietly(
  child: { kill(signal: NodeJS.Signals): boolean },
  signal: NodeJS.Signals,
): void {
  try {
    child.kill(signal);
  } catch {
    // The process already exited.
  }
}

function spawnParecord(request: RecorderRequest): RecorderHandle {
  const child = spawn(request.binary, [...request.args], {
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  const watchers: ((outcome: RecorderOutcome) => void)[] = [];
  let stopRequested = false;
  let settled: RecorderOutcome | null = null;
  let graceTimer: NodeJS.Timeout | null = null;
  let resolveExit: (outcome: RecorderOutcome) => void = () => undefined;

  const finish = (outcome: RecorderOutcome): void => {
    if (settled !== null) {
      return;
    }
    settled = outcome;
    if (graceTimer !== null) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
    resolveExit(outcome);
    if (!stopRequested) {
      for (const watcher of watchers) {
        watcher(outcome);
      }
    }
  };

  const exited = new Promise<RecorderOutcome>((resolve) => {
    resolveExit = resolve;
  });
  child.once('error', () => {
    finish({ failed: true });
  });
  child.once('exit', (code) => {
    finish({ failed: code !== 0 });
  });

  return {
    watch(listener) {
      watchers.push(listener);
    },
    stop() {
      stopRequested = true;
      if (settled !== null) {
        return exited;
      }
      killQuietly(child, 'SIGINT');
      graceTimer = setTimeout(() => {
        killQuietly(child, 'SIGKILL');
        graceTimer = setTimeout(() => {
          finish({ failed: true });
        }, RECORDER_KILL_SETTLE_MS);
      }, RECORDER_STOP_GRACE_MS);
      return exited;
    },
    abort() {
      stopRequested = true;
      killQuietly(child, 'SIGKILL');
    },
  };
}

function runWhisperCli(
  request: TranscriberRequest,
  signal: AbortSignal,
): Promise<TranscriberResult> {
  return new Promise((resolve) => {
    const child = spawn(request.binary, [...request.args], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    let settled = false;
    const finish = (result: TranscriberResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
    child.once('error', () => {
      finish({ ok: false, text: '' });
    });
    child.once('exit', (code) => {
      if (code !== 0) {
        finish({ ok: false, text: '' });
        return;
      }
      void readFile(request.textPath, 'utf8').then(
        (text) => {
          finish({ ok: true, text });
        },
        () => {
          finish({ ok: false, text: '' });
        },
      );
    });
    const abort = (): void => {
      killQuietly(child, 'SIGKILL');
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

const nodeFileSystem: SpeechVoiceFileSystem = {
  async remove(path) {
    await rm(path, { force: true });
  },
  async readText(path) {
    return readFile(path, 'utf8');
  },
};

type VoicePhase = 'idle' | 'listening' | 'transcribing';

export function createSpeechVoiceController(
  options: SpeechVoiceControllerOptions,
): SpeechVoiceController {
  const fileSystem = options.fileSystem ?? nodeFileSystem;
  const startRecorder = options.startRecorder ?? spawnParecord;
  const runTranscriber = options.runTranscriber ?? runWhisperCli;
  const createId = options.createId ?? (() => randomUUID());

  const listeners = new Set<(status: SpeechVoiceStatus) => void>();
  let current: SpeechVoiceStatus = EMPTY_SPEECH_VOICE_STATUS;
  let phase: VoicePhase = 'idle';
  let generation = 0;
  let recorder: RecorderHandle | null = null;
  let abortController: AbortController | null = null;
  let wavPath: string | null = null;
  let textPath: string | null = null;

  function setStatus(next: SpeechVoiceStatus): void {
    if (current.state === next.state && current.dictation === next.dictation) {
      return;
    }
    current = next;
    for (const listener of listeners) {
      listener(current);
    }
  }

  async function removeFile(path: string | null): Promise<void> {
    if (path === null) {
      return;
    }
    try {
      await fileSystem.remove(path);
    } catch (error: unknown) {
      console.error('[pocockpit] failed to remove a Voice Input temp file:', error);
    }
  }

  async function discardRecording(): Promise<void> {
    const paths = { wav: wavPath, text: textPath };
    wavPath = null;
    textPath = null;
    await removeFile(paths.wav);
    await removeFile(paths.text);
  }

  async function failUnavailable(): Promise<void> {
    phase = 'idle';
    recorder = null;
    abortController = null;
    setStatus({ state: 'unavailable', dictation: '' });
    await discardRecording();
  }

  async function start(): Promise<SpeechVoiceResult> {
    if (phase !== 'idle') {
      return { ok: true };
    }
    const activeGeneration = (generation += 1);
    const id = createId();
    const prefix = join(options.temporaryDirectory, `pocockpit-voice-${id}`);
    wavPath = `${prefix}.wav`;
    textPath = `${prefix}.txt`;
    phase = 'listening';
    setStatus({ state: 'listening', dictation: '' });
    let handle: RecorderHandle;
    try {
      handle = startRecorder({
        binary: PARECORD_BINARY,
        args: parecordArgs(wavPath),
        path: wavPath,
      });
    } catch (error: unknown) {
      console.error('[pocockpit] failed to start the microphone recorder:', error);
      await failUnavailable();
      return { ok: true };
    }
    recorder = handle;
    handle.watch((outcome) => {
      if (activeGeneration !== generation || phase !== 'listening' || !outcome.failed) {
        return;
      }
      console.error('[pocockpit] the microphone recorder exited before recording finished');
      void failUnavailable();
    });
    return { ok: true };
  }

  async function stop(): Promise<SpeechVoiceResult> {
    if (phase !== 'listening' || recorder === null) {
      return { ok: true };
    }
    const activeGeneration = generation;
    const handle = recorder;
    recorder = null;
    phase = 'transcribing';
    setStatus({ state: 'transcribing', dictation: '' });
    const outcome = await handle.stop();
    if (activeGeneration !== generation) {
      return { ok: true };
    }
    if (outcome.failed) {
      await failUnavailable();
      return { ok: true };
    }
    const enginePath = options.enginePath;
    if (enginePath === null || wavPath === null || textPath === null) {
      await failUnavailable();
      return { ok: true };
    }
    const controller = new AbortController();
    abortController = controller;
    let result: TranscriberResult;
    try {
      result = await runTranscriber(
        {
          binary: enginePath,
          args: whisperArgs({
            modelPath: options.modelPath,
            wavPath,
            outputPrefix: textPath.slice(0, -'.txt'.length),
          }),
          textPath,
        },
        controller.signal,
      );
    } catch (error: unknown) {
      console.error('[pocockpit] Voice Input transcription failed:', error);
      result = { ok: false, text: '' };
    }
    if (activeGeneration !== generation) {
      return { ok: true };
    }
    await discardRecording();
    abortController = null;
    phase = 'idle';
    if (!result.ok) {
      setStatus({ state: 'unavailable', dictation: '' });
      return { ok: true };
    }
    const dictation = normalizeDictation(result.text);
    setStatus(
      dictation === '' ? { state: 'no-speech', dictation: '' } : { state: 'idle', dictation },
    );
    return { ok: true };
  }

  async function cancel(): Promise<void> {
    generation += 1;
    abortController?.abort();
    abortController = null;
    const active = recorder;
    recorder = null;
    phase = 'idle';
    active?.abort();
    await discardRecording();
    setStatus({ ...EMPTY_SPEECH_VOICE_STATUS });
  }

  return {
    status: () => current,
    start,
    stop,
    cancel,
    shutdown: cancel,
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
