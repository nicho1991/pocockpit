import { SPEECH_COPY } from '../shared/speech';
import type { SpeechModelStatus } from '../shared/speech';
import { createButton, createElement } from './dom';
import { speechTabProjection } from './speech-projection';

export interface SpeechTabActions {
  readonly download: () => void;
}

export interface SpeechTabModel {
  readonly status: SpeechModelStatus;
  readonly actions: SpeechTabActions;
}

function buildValueRow(rowId: string, label: string, value: string): HTMLElement {
  const row = createElement('li', 'speech-row');
  row.dataset['row'] = rowId;
  row.append(
    createElement('span', 'speech-row-label', label),
    createElement('span', 'speech-row-value mono', value),
  );
  return row;
}

function buildProgressRow(percent: number, statusLabel: string): HTMLElement {
  const row = createElement('li', 'speech-progress-row');
  const bar = createElement('div', 'speech-progress-bar');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', SPEECH_COPY.progressLabel);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', String(percent));
  bar.setAttribute('aria-valuetext', statusLabel);
  const fill = createElement('span', 'speech-progress-fill');
  fill.style.width = `${String(percent)}%`;
  bar.append(fill);
  row.append(bar);
  return row;
}

export function renderSpeechTab(container: HTMLElement, model: SpeechTabModel): void {
  const projection = speechTabProjection(model.status);
  const rows = createElement('ul', 'speech-rows');
  rows.append(
    buildValueRow('model', SPEECH_COPY.modelRow, projection.modelValue),
    buildValueRow('language', SPEECH_COPY.languageRow, projection.languageValue),
    buildValueRow('location', SPEECH_COPY.locationRow, projection.locationValue),
  );

  const statusRow = createElement('li', 'speech-row speech-row-status');
  statusRow.dataset['row'] = 'status';
  const value = createElement('div', 'speech-row-value');
  const pill = createElement(
    'span',
    `fp-pill ${projection.statusPillClass}`,
    projection.statusLabel,
  );
  pill.setAttribute('role', 'status');
  pill.setAttribute('aria-live', 'polite');
  value.append(pill);
  if (projection.failureLine !== null) {
    value.append(createElement('span', 'speech-failure-line', projection.failureLine));
  }
  const control = createElement('div', 'speech-row-control');
  if (projection.action !== null && projection.actionLabel !== null) {
    const button = createButton(projection.actionLabel, 'btn btn-primary btn-small');
    button.id = 'speech-model-action';
    button.dataset['action'] = projection.action;
    button.addEventListener('click', model.actions.download);
    control.append(button);
  }
  statusRow.append(
    createElement('span', 'speech-row-label', SPEECH_COPY.statusRow),
    value,
    control,
  );
  rows.append(statusRow);

  if (projection.progressPercent !== null) {
    rows.append(buildProgressRow(projection.progressPercent, projection.statusLabel));
  }
  container.append(rows);
}
