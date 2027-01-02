import { describe, expect, it } from 'vitest';

import {
  IPC_CHANNELS,
  parseSpeechModelDownloadRequest as parseBridgeDownloadRequest,
  parseSpeechModelDownloadResult as parseBridgeDownloadResult,
  parseSpeechModelStatus as parseBridgeStatus,
  parseSpeechVoiceResult as parseBridgeVoiceResult,
  parseSpeechVoiceStatus as parseBridgeVoiceStatus,
} from '../src/shared/bridge';
import {
  EMPTY_SPEECH_MODEL_STATUS,
  EMPTY_SPEECH_VOICE_STATUS,
  SPEECH_COPY,
  SPEECH_VOICE_COPY,
  SPEECH_VOICE_STATES,
  insertDictation,
  normalizeDictation,
  parseSpeechVoiceResult,
  parseSpeechVoiceStatus,
  speechVoiceAriaLabel,
  speechVoiceHint,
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

describe('Voice Input vocabulary', () => {
  it('settles the voice states, inline statuses and mic aria-labels', () => {
    expect(SPEECH_VOICE_STATES).toEqual([
      'idle',
      'listening',
      'transcribing',
      'no-speech',
      'unavailable',
    ]);
    expect(SPEECH_VOICE_COPY).toEqual({
      start: 'Start voice input',
      stop: 'Stop voice input',
      transcribing: 'Transcribing voice input',
      listening: 'Listening…',
      transcribingStatus: 'Transcribing…',
      noSpeech: 'No speech detected',
      unavailable: 'Microphone unavailable',
    });
    expect(EMPTY_SPEECH_VOICE_STATUS).toEqual({ state: 'idle', dictation: '' });
  });

  it('maps each voice state to its inline hint and mic aria-label', () => {
    expect(speechVoiceHint('idle')).toBeNull();
    expect(speechVoiceHint('listening')).toBe('Listening…');
    expect(speechVoiceHint('transcribing')).toBe('Transcribing…');
    expect(speechVoiceHint('no-speech')).toBe('No speech detected');
    expect(speechVoiceHint('unavailable')).toBe('Microphone unavailable');

    expect(speechVoiceAriaLabel('idle')).toBe('Start voice input');
    expect(speechVoiceAriaLabel('listening')).toBe('Stop voice input');
    expect(speechVoiceAriaLabel('transcribing')).toBe('Transcribing voice input');
    expect(speechVoiceAriaLabel('no-speech')).toBe('Start voice input');
    expect(speechVoiceAriaLabel('unavailable')).toBe('Start voice input');
  });
});

describe('Dictation insertion rule', () => {
  it('inserts into an empty prompt at the start', () => {
    expect(insertDictation('', 'hello there', 0)).toEqual({ text: 'hello there', caret: 11 });
  });

  it('separates mid-sentence Dictation with a single leading space and keeps the tail', () => {
    expect(insertDictation('Hello world', 'there', 5)).toEqual({
      text: 'Hello there world',
      caret: 11,
    });
  });

  it('adds a leading space at the end after text and after punctuation', () => {
    expect(insertDictation('Hello', 'there', 5)).toEqual({ text: 'Hello there', caret: 11 });
    expect(insertDictation('Hello.', 'there', 6)).toEqual({ text: 'Hello. there', caret: 12 });
  });

  it('adds a trailing space only when text follows the caret', () => {
    expect(insertDictation('world', 'hello', 0)).toEqual({ text: 'hello world', caret: 6 });
    expect(insertDictation('a   b', 'there', 2)).toEqual({
      text: 'a there  b',
      caret: 7,
    });
    expect(insertDictation('Hello world', 'there', 6)).toEqual({
      text: 'Hello there world',
      caret: 12,
    });
  });

  it('preserves the text before and after the caret', () => {
    expect(insertDictation('abc def', 'X', 3)).toEqual({ text: 'abc X def', caret: 5 });
  });

  it('normalizes whitespace in the Dictation and ignores an empty result', () => {
    expect(normalizeDictation('  hi there\n')).toBe('hi there');
    expect(normalizeDictation('a\n\tb')).toBe('a b');
    expect(insertDictation('Hello ', '  hi  ', 6)).toEqual({ text: 'Hello hi', caret: 8 });
    expect(insertDictation('Hello', '   ', 5)).toEqual({ text: 'Hello', caret: 5 });
  });
});

describe('Voice Input payloads', () => {
  it('parses a valid voice status and rejects malformed ones', () => {
    expect(parseSpeechVoiceStatus({ state: 'listening', dictation: '' })).toEqual({
      state: 'listening',
      dictation: '',
    });
    expect(parseSpeechVoiceStatus({ state: 'idle', dictation: 'hello there' })).toEqual({
      state: 'idle',
      dictation: 'hello there',
    });
    expect(parseSpeechVoiceStatus(null)).toBeNull();
    expect(parseSpeechVoiceStatus([])).toBeNull();
    expect(parseSpeechVoiceStatus({ state: 'bogus', dictation: '' })).toBeNull();
    expect(parseSpeechVoiceStatus({ state: 'idle' })).toBeNull();
    expect(parseSpeechVoiceStatus({ state: 'idle', dictation: 5 })).toBeNull();
    expect(parseSpeechVoiceStatus({ state: 'listening', dictation: 'hello' })).toBeNull();
    expect(parseSpeechVoiceStatus({ state: 'idle', dictation: 'x'.repeat(5000) })).toEqual({
      state: 'idle',
      dictation: 'x'.repeat(5000),
    });
  });

  it('parses voice operation results both ways', () => {
    expect(parseSpeechVoiceResult({ ok: true })).toEqual({ ok: true });
    expect(parseSpeechVoiceResult({ ok: false, error: 'Voice Input failed.' })).toEqual({
      ok: false,
      error: 'Voice Input failed.',
    });
    expect(parseSpeechVoiceResult({ ok: 'yes' })).toBeNull();
    expect(parseSpeechVoiceResult({ ok: false, error: '' })).toBeNull();
    expect(parseSpeechVoiceResult(null)).toBeNull();
  });

  it('exposes the Voice Input IPC channels and re-exports its parsers through the bridge module', () => {
    expect(IPC_CHANNELS.speechVoiceStart).toBe('speech:voice-start');
    expect(IPC_CHANNELS.speechVoiceStop).toBe('speech:voice-stop');
    expect(IPC_CHANNELS.speechVoiceCancel).toBe('speech:voice-cancel');
    expect(IPC_CHANNELS.speechVoiceChanged).toBe('speech:voice-changed');
    expect(parseBridgeVoiceStatus).toBe(parseSpeechVoiceStatus);
    expect(parseBridgeVoiceResult).toBe(parseSpeechVoiceResult);
  });
});
