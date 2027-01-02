import {
  SPEECH_COPY,
  SPEECH_MODEL_LABEL,
  SPEECH_MODEL_LANGUAGE,
  SPEECH_MODEL_LOCATION_DISPLAY,
  clampDownloadPercent,
  speechDownloadingLabel,
  speechVoiceAriaLabel,
  speechVoiceHint,
} from '../shared/speech';
import type { SpeechModelStatus, SpeechVoiceState } from '../shared/speech';

export type SpeechRowAction = 'download' | 'retry';

export interface SpeechTabProjection {
  readonly modelValue: string;
  readonly languageValue: string;
  readonly locationValue: string;
  readonly statusLabel: string;
  readonly statusPillClass: string;
  readonly action: SpeechRowAction | null;
  readonly actionLabel: string | null;
  readonly progressPercent: number | null;
  readonly failureLine: string | null;
}

export type ComposerMicPresentation = 'hidden' | 'idle' | 'recording' | 'busy';

export interface ComposerVoiceProjection {
  readonly visible: boolean;
  readonly presentation: ComposerMicPresentation;
  readonly ariaLabel: string | null;
  readonly pressed: boolean;
  readonly disabled: boolean;
  readonly hintOverride: string | null;
}

const HIDDEN_VOICE: ComposerVoiceProjection = {
  visible: false,
  presentation: 'hidden',
  ariaLabel: null,
  pressed: false,
  disabled: true,
  hintOverride: null,
};

export function composerVoiceProjection(
  model: SpeechModelStatus,
  voice: SpeechVoiceState,
): ComposerVoiceProjection {
  if (model.state !== 'ready') {
    return HIDDEN_VOICE;
  }
  const presentation: ComposerMicPresentation =
    voice === 'listening' ? 'recording' : voice === 'transcribing' ? 'busy' : 'idle';
  return {
    visible: true,
    presentation,
    ariaLabel: speechVoiceAriaLabel(voice),
    pressed: voice === 'listening',
    disabled: voice === 'transcribing',
    hintOverride: speechVoiceHint(voice),
  };
}

export function shouldCancelVoiceOnLeave(voice: SpeechVoiceState, pending: boolean): boolean {
  return pending || voice !== 'idle';
}

export function resolveDictationCaret(
  voiceCaret: number | null,
  promptCaret: number | null,
  textLength: number,
): number {
  const caret = voiceCaret ?? promptCaret;
  if (caret === null) {
    return textLength;
  }
  return Math.min(Math.max(caret, 0), textLength);
}

const MODEL_IDENTITY = {
  modelValue: SPEECH_MODEL_LABEL,
  languageValue: SPEECH_MODEL_LANGUAGE,
  locationValue: SPEECH_MODEL_LOCATION_DISPLAY,
} as const;

export function speechTabProjection(status: SpeechModelStatus): SpeechTabProjection {
  switch (status.state) {
    case 'missing':
      return {
        ...MODEL_IDENTITY,
        statusLabel: SPEECH_COPY.notDownloaded,
        statusPillClass: 'fp-pill-info',
        action: 'download',
        actionLabel: SPEECH_COPY.download,
        progressPercent: null,
        failureLine: null,
      };
    case 'downloading':
      return {
        ...MODEL_IDENTITY,
        statusLabel: speechDownloadingLabel(status.percent),
        statusPillClass: 'fp-pill-info',
        action: null,
        actionLabel: null,
        progressPercent: clampDownloadPercent(status.percent),
        failureLine: null,
      };
    case 'ready':
      return {
        ...MODEL_IDENTITY,
        statusLabel: SPEECH_COPY.ready,
        statusPillClass: 'fp-pill-safe',
        action: null,
        actionLabel: null,
        progressPercent: null,
        failureLine: null,
      };
    case 'failed':
      return {
        ...MODEL_IDENTITY,
        statusLabel: SPEECH_COPY.failed,
        statusPillClass: 'fp-pill-report',
        action: 'retry',
        actionLabel: SPEECH_COPY.retry,
        progressPercent: null,
        failureLine: SPEECH_COPY.failureLine,
      };
  }
}
