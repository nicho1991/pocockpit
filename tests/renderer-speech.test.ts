import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { speechTabProjection } from '../src/renderer/speech-model';
import { SPEECH_COPY } from '../src/shared/speech';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const settingsPageSource = readFileSync(path.join(root, 'src/renderer/settings-page.ts'), 'utf8');
const speechPageSource = readFileSync(path.join(root, 'src/renderer/speech-page.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

const identity = {
  modelValue: 'Whisper base.en',
  languageValue: 'English',
  locationValue: '~/.config/pocockpit/whisper/ggml-base.en.bin',
};

describe('Speech-to-Text Tab projection', () => {
  it('shows the model identity and a Download action when missing', () => {
    expect(speechTabProjection({ state: 'missing', percent: 0 })).toEqual({
      ...identity,
      statusLabel: 'Not downloaded',
      statusPillClass: 'fp-pill-info',
      action: 'download',
      actionLabel: 'Download',
      progressPercent: null,
      failureLine: null,
    });
  });

  it('shows the clamped progress label, bar percent and no action while downloading', () => {
    expect(speechTabProjection({ state: 'downloading', percent: 42.7 })).toEqual({
      ...identity,
      statusLabel: 'Downloading… 42%',
      statusPillClass: 'fp-pill-info',
      action: null,
      actionLabel: null,
      progressPercent: 42,
      failureLine: null,
    });
  });

  it('shows Ready with no action when the model is verified', () => {
    expect(speechTabProjection({ state: 'ready', percent: 0 })).toEqual({
      ...identity,
      statusLabel: 'Ready',
      statusPillClass: 'fp-pill-safe',
      action: null,
      actionLabel: null,
      progressPercent: null,
      failureLine: null,
    });
  });

  it('shows the failure line and a Retry action when the download failed', () => {
    expect(speechTabProjection({ state: 'failed', percent: 0 })).toEqual({
      ...identity,
      statusLabel: 'Download failed',
      statusPillClass: 'fp-pill-report',
      action: 'retry',
      actionLabel: 'Retry',
      progressPercent: null,
      failureLine: 'Download failed — check your connection and try again.',
    });
  });
});

describe('Speech-to-Text Tab renderer', () => {
  it('routes the speech tab to the Speech-to-Text page branch in Settings', () => {
    expect(settingsPageSource).toContain("import { renderSpeechTab } from './speech-page';");
    expect(settingsPageSource).toContain("} else if (activeTab.id === 'speech') {");
    expect(settingsPageSource).toContain('renderSpeechTab(body, model.speech);');
    expect(settingsPageSource).not.toMatch(/dialog|modal|aria-modal/iu);
  });

  it('renders a flat four-row panel with read-only values, status pill and progress bar', () => {
    expect(speechPageSource).toContain('speechTabProjection(model.status)');
    expect(speechPageSource).toContain('SPEECH_COPY');
    expect(speechPageSource).toContain("createElement('ul', 'speech-rows')");
    expect(speechPageSource).toContain("createElement('li', 'speech-row')");
    expect(speechPageSource).toContain("'speech-row-label'");
    expect(speechPageSource).toContain("'speech-row-value'");
    expect(speechPageSource).toContain('fp-pill');
    expect(speechPageSource).toContain("bar.setAttribute('role', 'progressbar');");
    expect(speechPageSource).toContain("bar.setAttribute('aria-valuenow'");
    expect(speechPageSource).toContain("bar.setAttribute('aria-valuemin', '0');");
    expect(speechPageSource).toContain("bar.setAttribute('aria-valuemax', '100');");
    expect(speechPageSource).toContain("button.dataset['action'] = projection.action;");
    expect(speechPageSource).toContain('model.actions.download');
    expect(speechPageSource).not.toContain('innerHTML');
    expect(speechPageSource.toLowerCase()).not.toContain('prototype');
    expect(speechPageSource).not.toMatch(/dialog|modal|aria-modal/iu);
  });

  it('wires Speech Model state pushes, status fetch and the download action in the renderer', () => {
    expect(rendererSource).toContain(
      'window.pocockpit.onSpeechModelChanged(applySpeechModelStatus)',
    );
    expect(rendererSource).toContain('window.pocockpit.getSpeechModelStatus()');
    expect(rendererSource).toContain('function applySpeechModelStatus');
    expect(rendererSource).toContain('function renderSpeechIfVisible');
    expect(rendererSource).toContain('window.pocockpit.startSpeechModelDownload');
    const pane = rendererSource.slice(
      rendererSource.indexOf('function renderSettingsPaneDom'),
      rendererSource.indexOf('function renderNewProjectPaneDom'),
    );
    expect(pane).toContain('speech: {');
    expect(pane).toContain('status: speechModelStatus,');
    expect(pane).toContain('actions: { download: startSpeechModelDownload }');
    expect(pane).toContain('renderSettingsPaneDom();');
  });

  it('styles the flat Speech-to-Text panel and progress bar with theme tokens', () => {
    for (const selector of [
      '.speech-rows',
      '.speech-row',
      '.speech-row-label',
      '.speech-row-value',
      '.speech-row-control',
      '.speech-failure-line',
      '.speech-progress-row',
      '.speech-progress-bar',
      '.speech-progress-fill',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(SPEECH_COPY.progressLabel).toBe('Speech Model download progress');
  });
});
