import { describe, expect, it } from 'vitest';

import {
  IPC_CHANNELS,
  parseSpeechModelDownloadRequest as parseBridgeDownloadRequest,
  parseSpeechModelDownloadResult as parseBridgeDownloadResult,
  parseSpeechModelStatus as parseBridgeStatus,
} from '../src/shared/bridge';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  SPEECH_COPY,
  SPEECH_MODEL_DOWNLOAD_URL,
  SPEECH_MODEL_FILE_NAME,
  SPEECH_MODEL_ID,
  SPEECH_MODEL_LABEL,
  SPEECH_MODEL_LANGUAGE,
  SPEECH_MODEL_LOCATION_DISPLAY,
  SPEECH_MODEL_SHA256,
  SPEECH_MODEL_STATES,
  SPEECH_TAB_LABEL,
  clampDownloadPercent,
  parseSpeechModelDownloadRequest,
  parseSpeechModelDownloadResult,
  parseSpeechModelStatus,
  speechDownloadingLabel,
} from '../src/shared/speech';

describe('Speech Model vocabulary', () => {
  it('settles the model states and identity', () => {
    expect(SPEECH_MODEL_STATES).toEqual(['missing', 'downloading', 'ready', 'failed']);
    expect(SPEECH_TAB_LABEL).toBe('Speech-to-Text');
    expect(SPEECH_MODEL_ID).toBe('base.en');
    expect(SPEECH_MODEL_LABEL).toBe('Whisper base.en');
    expect(SPEECH_MODEL_LANGUAGE).toBe('English');
    expect(SPEECH_MODEL_FILE_NAME).toBe('ggml-base.en.bin');
    expect(SPEECH_MODEL_LOCATION_DISPLAY).toBe('~/.config/pocockpit/whisper/ggml-base.en.bin');
    expect(SPEECH_MODEL_DOWNLOAD_URL).toBe(
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
    );
    expect(SPEECH_MODEL_SHA256).toBe(
      'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
    );
  });

  it('uses the settled Speech-to-Text Tab copy', () => {
    expect(SPEECH_COPY).toEqual({
      tabLabel: 'Speech-to-Text',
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
    });
    expect(EMPTY_SPEECH_MODEL_STATUS).toEqual({ state: 'missing', percent: 0 });
  });

  it('formats the downloading status with a clamped whole percent', () => {
    expect(speechDownloadingLabel(0)).toBe('Downloading… 0%');
    expect(speechDownloadingLabel(42.9)).toBe('Downloading… 42%');
    expect(speechDownloadingLabel(150)).toBe('Downloading… 100%');
    expect(clampDownloadPercent(-5)).toBe(0);
    expect(clampDownloadPercent(Number.NaN)).toBe(0);
    expect(clampDownloadPercent(1000)).toBe(100);
  });
});

describe('parseSpeechModelStatus', () => {
  it('accepts a valid model status and clamps the percent', () => {
    expect(parseSpeechModelStatus({ state: 'downloading', percent: 37 })).toEqual({
      state: 'downloading',
      percent: 37,
    });
    expect(parseSpeechModelStatus({ state: 'ready', percent: 0 })).toEqual({
      state: 'ready',
      percent: 0,
    });
    expect(parseSpeechModelStatus({ state: 'missing', percent: 140 })).toEqual({
      state: 'missing',
      percent: 100,
    });
  });

  it('rejects malformed status payloads', () => {
    expect(parseSpeechModelStatus(null)).toBeNull();
    expect(parseSpeechModelStatus([])).toBeNull();
    expect(parseSpeechModelStatus({ state: 'bogus', percent: 0 })).toBeNull();
    expect(parseSpeechModelStatus({ state: 'ready', percent: '0' })).toBeNull();
    expect(parseSpeechModelStatus({ state: 'ready', percent: -1 })).toBeNull();
    expect(parseSpeechModelStatus({ state: 'ready' })).toBeNull();
  });
});

describe('Speech Model download payloads', () => {
  it('accepts the pinned base.en model request only', () => {
    expect(parseSpeechModelDownloadRequest({ modelId: 'base.en' })).toEqual({ modelId: 'base.en' });
    expect(parseSpeechModelDownloadRequest({ modelId: 'tiny.en' })).toBeNull();
    expect(parseSpeechModelDownloadRequest({})).toBeNull();
    expect(parseSpeechModelDownloadRequest('base.en')).toBeNull();
    expect(parseSpeechModelDownloadRequest(null)).toBeNull();
  });

  it('exposes the Speech Model IPC channels and re-exports the parsers through the bridge module', () => {
    expect(IPC_CHANNELS.speechModelStatus).toBe('speech:model-status');
    expect(IPC_CHANNELS.speechModelDownload).toBe('speech:model-download');
    expect(IPC_CHANNELS.speechModelChanged).toBe('speech:model-changed');
    expect(parseBridgeStatus).toBe(parseSpeechModelStatus);
    expect(parseBridgeDownloadRequest).toBe(parseSpeechModelDownloadRequest);
    expect(parseBridgeDownloadResult).toBe(parseSpeechModelDownloadResult);
  });

  it('parses download results both ways and rejects malformed results', () => {
    expect(parseSpeechModelDownloadResult({ ok: true })).toEqual({ ok: true });
    expect(parseSpeechModelDownloadResult({ ok: false, error: 'Download failed.' })).toEqual({
      ok: false,
      error: 'Download failed.',
    });
    expect(parseSpeechModelDownloadResult({ ok: 'yes' })).toBeNull();
    expect(parseSpeechModelDownloadResult({ ok: false, error: '' })).toBeNull();
    expect(parseSpeechModelDownloadResult({ ok: false })).toBeNull();
    expect(parseSpeechModelDownloadResult(null)).toBeNull();
  });
});
