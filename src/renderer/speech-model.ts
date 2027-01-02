import {
  SPEECH_COPY,
  SPEECH_MODEL_LABEL,
  SPEECH_MODEL_LANGUAGE,
  SPEECH_MODEL_LOCATION_DISPLAY,
  clampDownloadPercent,
  speechDownloadingLabel,
} from '../shared/speech';
import type { SpeechModelStatus } from '../shared/speech';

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
