import { describe, expect, it } from 'vitest';

import {
  createSpeechVoiceController,
  parecordArgs,
  recorderExitFailed,
  transcribeArgs,
} from '../src/main/speech-voice';
import type {
  RecorderOutcome,
  TranscriberRequest,
  TranscriberResult,
} from '../src/main/speech-voice';
import type { SpeechVoiceStatus } from '../src/shared/speech';

interface FakeRecorder {
  readonly args: readonly string[];
  stopCalls: number;
  abortCalls: number;
  stopResult: RecorderOutcome;
  stopGate: Promise<void> | null;
  watch(listener: (outcome: RecorderOutcome) => void): void;
  stop(): Promise<RecorderOutcome>;
  abort(): void;
  emitExit(failed: boolean): void;
}

function createFakeRecorder(binary: string, args: readonly string[]): FakeRecorder {
  expect(binary).toBe('parecord');
  const watchers: ((outcome: RecorderOutcome) => void)[] = [];
  const recorder: FakeRecorder = {
    args,
    stopCalls: 0,
    abortCalls: 0,
    stopResult: { failed: false },
    stopGate: null,
    watch(listener) {
      watchers.push(listener);
    },
    stop() {
      recorder.stopCalls += 1;
      const gate = recorder.stopGate;
      if (gate === null) {
        return Promise.resolve(recorder.stopResult);
      }
      return gate.then(() => recorder.stopResult);
    },
    abort() {
      recorder.abortCalls += 1;
    },
    emitExit(failed) {
      for (const watcher of watchers) {
        watcher({ failed });
      }
    },
  };
  return recorder;
}

interface Harness {
  readonly controller: ReturnType<typeof createSpeechVoiceController>;
  readonly statuses: SpeechVoiceStatus[];
  readonly recorders: FakeRecorder[];
  readonly recorderPaths: string[];
  readonly transcriberCalls: {
    readonly request: TranscriberRequest;
    readonly signal: AbortSignal;
  }[];
  readonly removals: string[];
  transcriberResult: TranscriberResult;
  transcriberGate: Promise<void> | null;
  failRecorderStart: boolean;
}

function createHarness(options: { readonly enginePath?: string | null } = {}): Harness {
  const statuses: SpeechVoiceStatus[] = [];
  const recorders: FakeRecorder[] = [];
  const recorderPaths: string[] = [];
  const transcriberCalls: Harness['transcriberCalls'] = [];
  const removals: string[] = [];
  const harness: Harness = {
    controller: undefined as never,
    statuses,
    recorders,
    recorderPaths,
    transcriberCalls,
    removals,
    transcriberResult: { ok: true, text: 'hello there\n' },
    transcriberGate: null,
    failRecorderStart: false,
  };
  const controller = createSpeechVoiceController({
    modelPath: '/models/ggml-base.en.bin',
    transcriberPath:
      options.enginePath === undefined ? '/app/assets/whisper/whisper-cli' : options.enginePath,
    temporaryDirectory: '/tmp/pocockpit-voice',
    createId: () => 'abc',
    fileSystem: {
      remove: (path) => {
        removals.push(path);
        return Promise.resolve();
      },
      readText: () => Promise.resolve(''),
    },
    startRecorder: (request) => {
      if (harness.failRecorderStart) {
        throw new Error('spawn parecord ENOENT');
      }
      recorderPaths.push(request.path);
      const recorder = createFakeRecorder(request.binary, request.args);
      recorders.push(recorder);
      return recorder;
    },
    runTranscriber: async (request, signal) => {
      transcriberCalls.push({ request, signal });
      if (harness.transcriberGate !== null) {
        await harness.transcriberGate;
      }
      return harness.transcriberResult;
    },
  });
  (harness as { controller: ReturnType<typeof createSpeechVoiceController> }).controller =
    controller;
  controller.onChange((status) => statuses.push(status));
  return harness;
}

describe('Voice Input recorder and engine arguments', () => {
  it('records a 16 kHz mono s16le WAV through parecord', () => {
    const args = parecordArgs('/tmp/voice.wav');
    expect(args).toContain('--file-format=wav');
    expect(args).toContain('--rate=16000');
    expect(args).toContain('--channels=1');
    expect(args).toContain('--format=s16le');
    expect(args[args.length - 1]).toBe('/tmp/voice.wav');
  });

  it('treats a recorder exit as a failure only when no stop was requested', () => {
    expect(recorderExitFailed(0, false)).toBe(false);
    expect(recorderExitFailed(3, false)).toBe(true);
    expect(recorderExitFailed(null, false)).toBe(true);
    expect(recorderExitFailed(null, true)).toBe(false);
    expect(recorderExitFailed(0, true)).toBe(false);
    expect(recorderExitFailed(3, true)).toBe(false);
  });

  it('runs the bundled whisper-cli with the model, the WAV, -t 4 and a text output file', () => {
    const args = transcribeArgs({
      modelPath: '/models/ggml-base.en.bin',
      wavPath: '/tmp/voice.wav',
      outputPrefix: '/tmp/voice',
    });
    expect(args).toContain('-m');
    expect(args[args.indexOf('-m') + 1]).toBe('/models/ggml-base.en.bin');
    expect(args[args.indexOf('-f') + 1]).toBe('/tmp/voice.wav');
    expect(args[args.indexOf('-t') + 1]).toBe('4');
    expect(args).toContain('-otxt');
    expect(args[args.indexOf('-of') + 1]).toBe('/tmp/voice');
  });
});

describe('Voice Input controller', () => {
  it('starts listening with parecord writing a temp WAV', async () => {
    const harness = createHarness();
    expect(await harness.controller.start()).toEqual({ ok: true });
    expect(harness.statuses).toEqual([{ state: 'listening', dictation: '' }]);
    expect(harness.controller.status()).toEqual({ state: 'listening', dictation: '' });
    expect(harness.recorderPaths).toEqual(['/tmp/pocockpit-voice/pocockpit-voice-abc.wav']);
    expect(harness.recorders[0]?.args[harness.recorders[0].args.length - 1]).toBe(
      '/tmp/pocockpit-voice/pocockpit-voice-abc.wav',
    );
  });

  it('reports Microphone unavailable when the recorder cannot start', async () => {
    const harness = createHarness();
    harness.failRecorderStart = true;
    expect(await harness.controller.start()).toEqual({ ok: true });
    expect(harness.statuses).toEqual([
      { state: 'listening', dictation: '' },
      { state: 'unavailable', dictation: '' },
    ]);
    expect(harness.transcriberCalls).toHaveLength(0);
  });

  it('reports Microphone unavailable and cleans up when the recorder exits early', async () => {
    const harness = createHarness();
    await harness.controller.start();
    harness.recorders[0]?.emitExit(true);
    await Promise.resolve();
    expect(harness.controller.status()).toEqual({ state: 'unavailable', dictation: '' });
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
    expect(await harness.controller.start()).toEqual({ ok: true });
    expect(harness.recorders).toHaveLength(2);
  });

  it('stops the recorder, transcribes with the model and -t 4, and yields the Dictation', async () => {
    const harness = createHarness();
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.recorders[0]?.stopCalls).toBe(1);
    const call = harness.transcriberCalls[0];
    expect(call?.request.binary).toBe('/app/assets/whisper/whisper-cli');
    expect(call?.request.args[call.request.args.indexOf('-m') + 1]).toBe(
      '/models/ggml-base.en.bin',
    );
    expect(call?.request.args[call.request.args.indexOf('-f') + 1]).toBe(
      '/tmp/pocockpit-voice/pocockpit-voice-abc.wav',
    );
    expect(call?.request.args[call.request.args.indexOf('-t') + 1]).toBe('4');
    expect(call?.request.textPath).toBe('/tmp/pocockpit-voice/pocockpit-voice-abc.txt');
    expect(harness.statuses).toEqual([
      { state: 'listening', dictation: '' },
      { state: 'transcribing', dictation: '' },
      { state: 'idle', dictation: 'hello there' },
    ]);
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.txt');
  });

  it('reports No speech detected for an empty transcription and deletes the WAV', async () => {
    const harness = createHarness();
    harness.transcriberResult = { ok: true, text: '  \n' };
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.status()).toEqual({ state: 'no-speech', dictation: '' });
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
  });

  it('reports Microphone unavailable when transcription fails and still deletes the WAV', async () => {
    const harness = createHarness();
    harness.transcriberResult = { ok: false, text: '' };
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.status()).toEqual({ state: 'unavailable', dictation: '' });
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
  });

  it('reports Microphone unavailable when the recorder fails on stop', async () => {
    const harness = createHarness();
    await harness.controller.start();
    const recorder = harness.recorders[0];
    if (recorder !== undefined) {
      recorder.stopResult = { failed: true };
    }
    await harness.controller.stop();
    expect(harness.transcriberCalls).toHaveLength(0);
    expect(harness.controller.status()).toEqual({ state: 'unavailable', dictation: '' });
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
  });

  it('reports Microphone unavailable when the bundled engine is missing', async () => {
    const harness = createHarness({ enginePath: null });
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.transcriberCalls).toHaveLength(0);
    expect(harness.controller.status()).toEqual({ state: 'unavailable', dictation: '' });
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
  });

  it('ignores a second start while transcribing', async () => {
    const harness = createHarness();
    let openGate: () => void = () => undefined;
    harness.transcriberGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    await harness.controller.start();
    const stopping = harness.controller.stop();
    await Promise.resolve();
    expect(harness.controller.status()).toEqual({ state: 'transcribing', dictation: '' });
    await harness.controller.start();
    expect(harness.recorders).toHaveLength(1);
    openGate();
    await stopping;
    expect(harness.controller.status()).toEqual({ state: 'idle', dictation: 'hello there' });
  });

  it('cancels a recording silently and deletes the WAV', async () => {
    const harness = createHarness();
    await harness.controller.start();
    await harness.controller.cancel();
    expect(harness.recorders[0]?.abortCalls).toBe(1);
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
    expect(harness.controller.status()).toEqual({ state: 'idle', dictation: '' });
    expect(harness.statuses[harness.statuses.length - 1]).toEqual({ state: 'idle', dictation: '' });
    await harness.controller.stop();
    expect(harness.transcriberCalls).toHaveLength(0);
  });

  it('cancels a transcription silently and discards the outcome', async () => {
    const harness = createHarness();
    let openGate: () => void = () => undefined;
    harness.transcriberGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    await harness.controller.start();
    const stopping = harness.controller.stop();
    await Promise.resolve();
    await harness.controller.cancel();
    openGate();
    await stopping;
    expect(harness.transcriberCalls[0]?.signal.aborted).toBe(true);
    expect(harness.controller.status()).toEqual({ state: 'idle', dictation: '' });
    expect(harness.statuses.every((status) => status.dictation === '')).toBe(true);
    expect(harness.removals).toContain('/tmp/pocockpit-voice/pocockpit-voice-abc.wav');
  });

  it('aborts the recorder when cancel arrives before it finishes stopping', async () => {
    const harness = createHarness();
    await harness.controller.start();
    const recorder = harness.recorders[0];
    let openGate: () => void = () => undefined;
    if (recorder !== undefined) {
      recorder.stopGate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
    }
    const stopping = harness.controller.stop();
    await Promise.resolve();
    await harness.controller.cancel();
    expect(recorder?.abortCalls).toBe(1);
    openGate();
    await stopping;
    expect(harness.transcriberCalls).toHaveLength(0);
    expect(harness.controller.status()).toEqual({ state: 'idle', dictation: '' });
    expect(harness.statuses.every((status) => status.dictation === '')).toBe(true);
  });

  it('resets a lingering No speech detected status on cancel and shutdown', async () => {
    const harness = createHarness();
    harness.transcriberResult = { ok: true, text: '' };
    await harness.controller.start();
    await harness.controller.stop();
    expect(harness.controller.status()).toEqual({ state: 'no-speech', dictation: '' });
    await harness.controller.cancel();
    expect(harness.controller.status()).toEqual({ state: 'idle', dictation: '' });
  });
});
