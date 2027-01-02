import { isRecord } from './record';

export const SPEECH_MODEL_STATES = ['missing', 'downloading', 'ready', 'failed'] as const;

export type SpeechModelState = (typeof SPEECH_MODEL_STATES)[number];

export const SPEECH_TAB_LABEL = 'Speech-to-Text';

export const SPEECH_MODEL_ID = 'base.en';

export const SPEECH_MODEL_LABEL = 'Whisper base.en';

export const SPEECH_MODEL_LANGUAGE = 'English';

export const SPEECH_MODEL_DIRECTORY_NAME = 'whisper';

export const SPEECH_MODEL_FILE_NAME = 'ggml-base.en.bin';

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
