import { isRecord } from './record';

export const SPEECH_MODEL_STATES = ['missing', 'downloading', 'ready', 'failed'] as const;

export type SpeechModelState = (typeof SPEECH_MODEL_STATES)[number];

export const SPEECH_TAB_LABEL = 'Speech-to-Text';

export const SPEECH_MODEL_ID = 'base.en';

export const SPEECH_MODEL_LABEL = 'Whisper base.en';

export const SPEECH_MODEL_LANGUAGE = 'English';

export const SPEECH_MODEL_DIRECTORY_NAME = 'whisper';

export const SPEECH_MODEL_FILE_NAME = 'ggml-base.en.bin';

export const SPEECH_ENGINE_DIRECTORY_NAME = 'whisper';

export const SPEECH_ENGINE_BINARY_NAME = 'whisper-cli';

export const SPEECH_VOICE_THREADS = 4;

export const SPEECH_MODEL_LOCATION_DISPLAY = '~/.config/pocockpit/whisper/ggml-base.en.bin';

export const SPEECH_MODEL_DOWNLOAD_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin';

export const SPEECH_MODEL_SHA256 =
  'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002';

export const SPEECH_COPY = {
  tabLabel: SPEECH_TAB_LABEL,
  modelRow: 'Model',
  languageRow: 'Language',
  locationRow: 'Location',
  statusRow: 'Status',
  download: 'Download',
  retry: 'Retry',
  notDownloaded: 'Not downloaded',
  ready: 'Ready',
  failed: 'Download failed',
  failureLine: 'Download failed — check your connection and try again.',
  progressLabel: 'Speech Model download progress',
} as const;

export const SPEECH_MODEL_DOWNLOAD_FAILED_ERROR = 'Couldn’t download the Speech Model.';

export interface SpeechModelStatus {
  readonly state: SpeechModelState;
  readonly percent: number;
}

export const EMPTY_SPEECH_MODEL_STATUS: SpeechModelStatus = { state: 'missing', percent: 0 };

export interface SpeechModelDownloadRequest {
  readonly modelId: typeof SPEECH_MODEL_ID;
}

export type SpeechModelDownloadResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string };

export function clampDownloadPercent(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 100) {
    return 100;
  }
  return Math.floor(value);
}

export function speechDownloadingLabel(percent: number): string {
  return `Downloading… ${String(clampDownloadPercent(percent))}%`;
}

export function isSpeechModelState(value: unknown): value is SpeechModelState {
  return SPEECH_MODEL_STATES.some((state) => state === value);
}

export function parseSpeechModelStatus(value: unknown): SpeechModelStatus | null {
  if (!isRecord(value)) {
    return null;
  }
  const state = value['state'];
  const percent = value['percent'];
  if (!isSpeechModelState(state) || typeof percent !== 'number' || !Number.isFinite(percent)) {
    return null;
  }
  if (percent < 0) {
    return null;
  }
  return { state, percent: clampDownloadPercent(percent) };
}

export function parseSpeechModelDownloadRequest(value: unknown): SpeechModelDownloadRequest | null {
  if (!isRecord(value)) {
    return null;
  }
  const modelId = value['modelId'];
  if (modelId !== SPEECH_MODEL_ID) {
    return null;
  }
  return { modelId: SPEECH_MODEL_ID };
}

export const SPEECH_VOICE_STATES = [
  'idle',
  'listening',
  'transcribing',
  'no-speech',
  'unavailable',
] as const;

export type SpeechVoiceState = (typeof SPEECH_VOICE_STATES)[number];

export const SPEECH_VOICE_COPY = {
  start: 'Start voice input',
  stop: 'Stop voice input',
  transcribing: 'Transcribing voice input',
  listening: 'Listening…',
  transcribingStatus: 'Transcribing…',
  noSpeech: 'No speech detected',
  unavailable: 'Microphone unavailable',
} as const;

export const SPEECH_VOICE_DICTATION_MAX_LENGTH = 4000;

export const SPEECH_VOICE_FAILED_ERROR = 'Voice Input failed.';

export interface SpeechVoiceStatus {
  readonly state: SpeechVoiceState;
  readonly dictation: string;
}

export const EMPTY_SPEECH_VOICE_STATUS: SpeechVoiceStatus = { state: 'idle', dictation: '' };

export type SpeechVoiceResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface DictationInsertion {
  readonly text: string;
  readonly caret: number;
}

export function isSpeechVoiceState(value: unknown): value is SpeechVoiceState {
  return SPEECH_VOICE_STATES.some((state) => state === value);
}

export function speechVoiceHint(state: SpeechVoiceState): string | null {
  switch (state) {
    case 'idle':
      return null;
    case 'listening':
      return SPEECH_VOICE_COPY.listening;
    case 'transcribing':
      return SPEECH_VOICE_COPY.transcribingStatus;
    case 'no-speech':
      return SPEECH_VOICE_COPY.noSpeech;
    case 'unavailable':
      return SPEECH_VOICE_COPY.unavailable;
  }
}

export function speechVoiceAriaLabel(state: SpeechVoiceState): string {
  switch (state) {
    case 'listening':
      return SPEECH_VOICE_COPY.stop;
    case 'transcribing':
      return SPEECH_VOICE_COPY.transcribing;
    case 'idle':
    case 'no-speech':
    case 'unavailable':
      return SPEECH_VOICE_COPY.start;
  }
}

export function normalizeDictation(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function insertDictation(
  text: string,
  dictation: string,
  caret: number,
): DictationInsertion {
  const spoken = normalizeDictation(dictation);
  const at = Math.min(Math.max(Math.trunc(caret), 0), text.length);
  if (spoken === '') {
    return { text, caret: at };
  }
  const before = text.slice(0, at);
  const after = text.slice(at);
  const leading = before.length > 0 && !/\s/u.test(before.slice(-1)) ? ' ' : '';
  const trailing = after.length > 0 && !/\s/u.test(after.slice(0, 1)) ? ' ' : '';
  const inserted = `${leading}${spoken}${trailing}`;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}

export function parseSpeechVoiceStatus(value: unknown): SpeechVoiceStatus | null {
  if (!isRecord(value)) {
    return null;
  }
  const state = value['state'];
  const dictation = value['dictation'];
  if (!isSpeechVoiceState(state) || typeof dictation !== 'string') {
    return null;
  }
  if (dictation.length > SPEECH_VOICE_DICTATION_MAX_LENGTH) {
    return null;
  }
  if (state !== 'idle' && dictation.length > 0) {
    return null;
  }
  return { state, dictation };
}

export function parseSpeechVoiceResult(value: unknown): SpeechVoiceResult | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    return { ok: true };
  }
  if (value['ok'] === false) {
    const error = value['error'];
    return typeof error === 'string' && error.length > 0 ? { ok: false, error } : null;
  }
  return null;
}

export function parseSpeechModelDownloadResult(value: unknown): SpeechModelDownloadResult | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value['ok'] === true) {
    return { ok: true };
  }
  if (value['ok'] === false) {
    const error = value['error'];
    return typeof error === 'string' && error.length > 0 ? { ok: false, error } : null;
  }
  return null;
}
