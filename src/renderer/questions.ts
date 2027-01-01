import { fillDraftRecommendation, setDraftAnswer, setDraftRemarks } from '../shared/questionnaire';
import {
  fillRetroDraftRecommendation,
  isRetroItemAccepted,
  setRetroDraftFix,
  setRetroDraftRemarks,
} from '../shared/retro';
import type { PendingRetro, RetroDraft, RetroRecord, RetroStatus } from '../shared/retro';
import type {
  PendingQuestionnaire,
  QuestionnaireDraft,
  QuestionnaireRecord,
  QuestionnaireStatus,
} from '../shared/questionnaire';
import { createButton, createElement } from './dom';
import { FEEDBACK_COPY } from './feedback-model';
import type { FeedbackSectionId, FeedbackSectionSummary } from './feedback-model';
import {
  QUESTIONNAIRE_COPY,
  buildQuestionnaireEntries,
  formatQuestionnaireTimestamp,
  resolveQuestionnaireSelection,
} from './questionnaire-model';
import type { QuestionnaireEntry } from './questionnaire-model';
import {
  RETRO_COPY,
  buildRetroEntries,
  resolveRetroSelection,
  retroStatusClass,
} from './retro-model';
import type { RetroEntry } from './retro-model';

export interface QuestionnairePaneActions {
  readonly select: (id: string) => void;
  readonly toggleSection: (id: FeedbackSectionId) => void;
  readonly draftFor: (pending: PendingQuestionnaire) => QuestionnaireDraft;
  readonly storeDraft: (pending: PendingQuestionnaire, draft: QuestionnaireDraft) => void;
  readonly submit: (pending: PendingQuestionnaire) => void;
  readonly dismiss: (pending: PendingQuestionnaire) => void;
  readonly selectRetro: (id: string) => void;
  readonly retroDraftFor: (pending: PendingRetro) => RetroDraft;
  readonly storeRetroDraft: (pending: PendingRetro, draft: RetroDraft) => void;
  readonly dismissRetro: (pending: PendingRetro) => void;
}

export interface QuestionnairePaneModel {
  readonly pending: PendingQuestionnaire | null;
  readonly records: readonly QuestionnaireRecord[];
  readonly selectedId: string | null;
  readonly sections: readonly FeedbackSectionSummary[];
  readonly retroPending: PendingRetro | null;
  readonly retroRecords: readonly RetroRecord[];
  readonly retroSelectedId: string | null;
  readonly actions: QuestionnairePaneActions;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function buildStatusPill(status: QuestionnaireStatus): HTMLElement {
  return createElement('span', `questionnaire-status ${status.toLowerCase()}`, status);
}

function buildEntryRow(
  entry: QuestionnaireEntry,
  selected: boolean,
  onSelect: (id: string) => void,
): HTMLButtonElement {
  const row = createElement(
    'button',
    `questionnaire-row${selected ? ' selected' : ''}${entry.kind === 'pending' ? ' pending' : ''}`,
  );
  row.type = 'button';
  row.dataset['questionnaireId'] = entry.id;
  row.setAttribute('aria-pressed', String(selected));
  const top = createElement('span', 'questionnaire-row-top');
  top.append(
    buildStatusPill(entry.status),
    createElement('span', 'questionnaire-row-time', entry.timestamp),
  );
  row.append(
    top,
    createElement('span', 'questionnaire-row-snippet', entry.snippet),
    createElement('span', 'questionnaire-row-meta', entry.meta),
  );
  row.addEventListener('click', () => {
    onSelect(entry.id);
  });
  return row;
}

function buildPendingDetail(
  pending: PendingQuestionnaire,
  draft: QuestionnaireDraft,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const detail = createElement('div', 'questionnaire-detail');
  const head = createElement('header', 'questionnaire-detail-head');
  const title = createElement('div', 'questionnaire-detail-title');
  const dot = createElement('span', 'questionnaire-pending-dot');
  dot.setAttribute('aria-hidden', 'true');
  title.append(
    dot,
    createElement('span', '', QUESTIONNAIRE_COPY.pendingHeader),
    createElement(
      'span',
      'questionnaire-detail-time',
      formatQuestionnaireTimestamp(pending.createdAt),
    ),
  );
  head.append(title);
  if (pending.context !== undefined && pending.context.trim().length > 0) {
    head.append(createElement('p', 'questionnaire-context-note', pending.context));
  }
  detail.append(head);

  pending.questions.forEach((question, index) => {
    const block = createElement('section', 'questionnaire-question');
    block.append(
      createElement('p', 'questionnaire-question-number', pad2(index + 1)),
      createElement('p', 'questionnaire-prompt', question.prompt),
    );
    const textarea = createElement('textarea', 'questionnaire-answer-input');
    textarea.rows = 2;
    textarea.placeholder = QUESTIONNAIRE_COPY.answerPlaceholder;
    textarea.value = draft.answers[index] ?? '';
    textarea.setAttribute(
      'aria-label',
      `${QUESTIONNAIRE_COPY.answerLabelPrefix}${String(index + 1)}`,
    );
    textarea.addEventListener('input', () => {
      actions.storeDraft(pending, setDraftAnswer(actions.draftFor(pending), index, textarea.value));
    });
    if (question.recommendation !== undefined && question.recommendation.trim().length > 0) {
      const card = createElement('div', 'questionnaire-recommendation');
      const main = createElement('div', 'questionnaire-recommendation-main');
      main.append(
        createElement(
          'span',
          'questionnaire-recommendation-label',
          QUESTIONNAIRE_COPY.recommendationLabel,
        ),
        createElement('p', 'questionnaire-recommendation-text', question.recommendation),
      );
      const use = createButton(
        QUESTIONNAIRE_COPY.useRecommendation,
        'btn btn-small questionnaire-use-recommendation',
      );
      use.addEventListener('click', () => {
        const next = fillDraftRecommendation(actions.draftFor(pending), pending, index);
        actions.storeDraft(pending, next);
        const value = next.answers[index] ?? '';
        textarea.value = value;
        textarea.focus();
        textarea.setSelectionRange(value.length, value.length);
      });
      card.append(main, use);
      block.append(card);
    }
    block.append(textarea);
    detail.append(block);
  });

  const remarks = createElement('div', 'questionnaire-remarks');
  const remarksId = `questionnaire-remarks-${pending.id}`;
  const remarksLabel = createElement(
    'label',
    'questionnaire-remarks-label',
    QUESTIONNAIRE_COPY.remarksLabel,
  );
  remarksLabel.setAttribute('for', remarksId);
  const remarksInput = createElement('textarea', 'questionnaire-remarks-input');
  remarksInput.id = remarksId;
  remarksInput.rows = 2;
  remarksInput.placeholder = QUESTIONNAIRE_COPY.remarksPlaceholder;
  remarksInput.value = draft.remarks;
  remarksInput.addEventListener('input', () => {
    actions.storeDraft(pending, setDraftRemarks(actions.draftFor(pending), remarksInput.value));
  });
  remarks.append(remarksLabel, remarksInput);
  detail.append(remarks);

  const footer = createElement('footer', 'questionnaire-detail-footer');
  const dismiss = createButton(QUESTIONNAIRE_COPY.dismiss, 'btn questionnaire-dismiss');
  dismiss.addEventListener('click', () => {
    actions.dismiss(pending);
  });
  const submit = createButton(QUESTIONNAIRE_COPY.submit, 'btn btn-primary questionnaire-submit');
  submit.addEventListener('click', () => {
    actions.submit(pending);
  });
  footer.append(dismiss, submit);
  detail.append(footer);
  return detail;
}

function buildRecordDetail(record: QuestionnaireRecord): HTMLElement {
  const detail = createElement('div', 'questionnaire-detail questionnaire-record');
  const head = createElement('header', 'questionnaire-detail-head');
  const title = createElement('div', 'questionnaire-detail-title');
  title.append(
    buildStatusPill(record.status),
    createElement(
      'span',
      'questionnaire-detail-time',
      formatQuestionnaireTimestamp(record.resolvedAt ?? record.createdAt),
    ),
  );
  head.append(title);
  if (record.context !== undefined && record.context.trim().length > 0) {
    head.append(createElement('p', 'questionnaire-context-note', record.context));
  }
  head.append(
    createElement(
      'p',
      'questionnaire-readonly-flag',
      `${QUESTIONNAIRE_COPY.readOnlyPrefix}${String(record.questions.length)} ${record.questions.length === 1 ? 'question' : 'questions'}`,
    ),
  );
  if (record.status === 'Stale') {
    head.append(
      createElement('p', 'questionnaire-record-note stale', QUESTIONNAIRE_COPY.staleNote),
    );
  }
  if (record.status === 'Dismissed') {
    head.append(
      createElement('p', 'questionnaire-record-note dismissed', QUESTIONNAIRE_COPY.dismissedNote),
    );
  }
  detail.append(head);

  const list = createElement('ol', 'questionnaire-record-list');
  record.questions.forEach((question) => {
    const item = createElement('li', 'questionnaire-record-item');
    item.append(createElement('p', 'questionnaire-record-prompt', question.prompt));
    const recommendation =
      question.recommendation !== undefined && question.recommendation.trim().length > 0
        ? `Recommendation: ${question.recommendation}`
        : QUESTIONNAIRE_COPY.noRecommendation;
    item.append(createElement('p', 'questionnaire-record-recommendation', recommendation));
    if (record.status === 'Answered') {
      const answer = typeof question.answer === 'string' ? question.answer.trim() : '';
      if (answer.length > 0) {
        const answerBox = createElement('div', 'questionnaire-record-answer');
        answerBox.append(
          createElement('span', 'questionnaire-record-answer-label', 'Answer'),
          createElement('p', '', question.answer),
        );
        item.append(answerBox);
      } else {
        item.append(
          createElement(
            'div',
            'questionnaire-record-answer blank',
            QUESTIONNAIRE_COPY.skippedAnswer,
          ),
        );
      }
    }
    list.append(item);
  });
  detail.append(list);

  if (record.remarks !== undefined && record.remarks.trim().length > 0) {
    const remarks = createElement('div', 'questionnaire-record-remarks');
    remarks.append(
      createElement('span', 'questionnaire-record-remarks-label', QUESTIONNAIRE_COPY.remarksLabel),
      createElement('p', '', record.remarks),
    );
    detail.append(remarks);
  }
  return detail;
}

function buildQuestionsEmptyState(): HTMLElement {
  const empty = createElement('div', 'questions-empty');
  const dash = createElement('div', 'questions-empty-dash');
  dash.append(
    createElement('span', 'questions-empty-title', QUESTIONNAIRE_COPY.emptyTitle),
    createElement('span', 'questions-empty-body', QUESTIONNAIRE_COPY.emptyBody),
  );
  empty.append(dash);
  return empty;
}

function buildRetroStatusPill(status: RetroStatus): HTMLElement {
  return createElement('span', `questionnaire-status ${retroStatusClass(status)}`, status);
}

function retroBadgeText(value: string): string {
  return isRetroItemAccepted(value) ? RETRO_COPY.accepted : RETRO_COPY.skipped;
}

function syncRetroBadge(badge: HTMLElement, value: string): void {
  const accepted = isRetroItemAccepted(value);
  badge.textContent = retroBadgeText(value);
  badge.classList.toggle('accepted', accepted);
  badge.classList.toggle('skipped', !accepted);
}

function buildRetroEntryRow(
  entry: RetroEntry,
  selected: boolean,
  onSelect: (id: string) => void,
): HTMLButtonElement {
  const row = createElement(
    'button',
    `questionnaire-row retro-row${selected ? ' selected' : ''}${entry.kind === 'pending' ? ' pending' : ''}`,
  );
  row.type = 'button';
  row.dataset['retroId'] = entry.id;
  row.setAttribute('aria-pressed', String(selected));
  const top = createElement('span', 'questionnaire-row-top');
  top.append(
    buildRetroStatusPill(entry.status),
    createElement('span', 'questionnaire-row-time', entry.timestamp),
  );
  row.append(
    top,
    createElement('span', 'questionnaire-row-snippet', entry.snippet),
    createElement('span', 'questionnaire-row-meta', entry.meta),
  );
  row.addEventListener('click', () => {
    onSelect(entry.id);
  });
  return row;
}

function buildPendingRetroDetail(
  pending: PendingRetro,
  draft: RetroDraft,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const detail = createElement('div', 'questionnaire-detail retro-detail');
  const head = createElement('header', 'questionnaire-detail-head');
  const title = createElement('div', 'questionnaire-detail-title');
  const dot = createElement('span', 'questionnaire-pending-dot');
  dot.setAttribute('aria-hidden', 'true');
  title.append(
    dot,
    createElement('span', '', RETRO_COPY.pendingHeader),
    createElement(
      'span',
      'questionnaire-detail-time',
      formatQuestionnaireTimestamp(pending.createdAt),
    ),
  );
  head.append(title);
  if (pending.context !== undefined && pending.context.trim().length > 0) {
    head.append(createElement('p', 'questionnaire-context-note', pending.context));
  }
  detail.append(head);

  pending.items.forEach((item, index) => {
    const block = createElement('section', 'retro-item');
    block.append(
      createElement('p', 'retro-item-title', `${pad2(index + 1)} · ${item.title}`),
      createElement('p', 'retro-item-finding', item.finding),
    );
    if (item.recommendation !== undefined && item.recommendation.trim().length > 0) {
      const card = createElement('div', 'questionnaire-recommendation');
      const main = createElement('div', 'questionnaire-recommendation-main');
      main.append(
        createElement('span', 'questionnaire-recommendation-label', RETRO_COPY.recommendationLabel),
        createElement('p', 'questionnaire-recommendation-text', item.recommendation),
      );
      const use = createButton(
        RETRO_COPY.useRecommendation,
        'btn btn-small questionnaire-use-recommendation retro-use-recommendation',
      );
      card.append(main, use);
      block.append(card);
    }
    const fixId = `retro-fix-${pending.id}-${String(index)}`;
    const fixLabel = createElement('label', 'retro-fix-label', RETRO_COPY.fixLabel);
    fixLabel.setAttribute('for', fixId);
    const value = draft.fixes[index] ?? '';
    const fixInput = createElement('textarea', 'questionnaire-answer-input retro-fix-input');
    fixInput.id = fixId;
    fixInput.rows = 2;
    fixInput.placeholder = RETRO_COPY.fixPlaceholder;
    fixInput.value = value;
    const badge = createElement('span', 'retro-item-badge');
    syncRetroBadge(badge, value);
    fixInput.addEventListener('input', () => {
      actions.storeRetroDraft(
        pending,
        setRetroDraftFix(actions.retroDraftFor(pending), index, fixInput.value),
      );
      syncRetroBadge(badge, fixInput.value);
    });
    if (item.recommendation !== undefined && item.recommendation.trim().length > 0) {
      const use = block.querySelector<HTMLButtonElement>('.retro-use-recommendation');
      use?.addEventListener('click', () => {
        const next = fillRetroDraftRecommendation(actions.retroDraftFor(pending), pending, index);
        actions.storeRetroDraft(pending, next);
        const nextValue = next.fixes[index] ?? '';
        fixInput.value = nextValue;
        syncRetroBadge(badge, nextValue);
        fixInput.focus();
        fixInput.setSelectionRange(nextValue.length, nextValue.length);
      });
    }
    block.append(fixLabel, fixInput, badge);
    detail.append(block);
  });

  const remarks = createElement('div', 'questionnaire-remarks');
  const remarksId = `retro-remarks-${pending.id}`;
  const remarksLabel = createElement(
    'label',
    'questionnaire-remarks-label',
    RETRO_COPY.remarksLabel,
  );
  remarksLabel.setAttribute('for', remarksId);
  const remarksInput = createElement('textarea', 'questionnaire-remarks-input');
  remarksInput.id = remarksId;
  remarksInput.rows = 2;
  remarksInput.placeholder = RETRO_COPY.remarksPlaceholder;
  remarksInput.value = draft.remarks;
  remarksInput.addEventListener('input', () => {
    actions.storeRetroDraft(
      pending,
      setRetroDraftRemarks(actions.retroDraftFor(pending), remarksInput.value),
    );
  });
  remarks.append(remarksLabel, remarksInput);
  detail.append(remarks);

  const footer = createElement('footer', 'questionnaire-detail-footer');
  const dismiss = createButton(RETRO_COPY.dismiss, 'btn questionnaire-dismiss retro-dismiss');
  dismiss.addEventListener('click', () => {
    actions.dismissRetro(pending);
  });
  footer.append(dismiss);
  detail.append(footer);
  return detail;
}

function buildRetroRecordDetail(record: RetroRecord): HTMLElement {
  const detail = createElement('div', 'questionnaire-detail questionnaire-record retro-record');
  const head = createElement('header', 'questionnaire-detail-head');
  const title = createElement('div', 'questionnaire-detail-title');
  title.append(
    buildRetroStatusPill(record.status),
    createElement(
      'span',
      'questionnaire-detail-time',
      formatQuestionnaireTimestamp(record.resolvedAt ?? record.createdAt),
    ),
  );
  head.append(title);
  if (record.context !== undefined && record.context.trim().length > 0) {
    head.append(createElement('p', 'questionnaire-context-note', record.context));
  }
  head.append(
    createElement(
      'p',
      'questionnaire-readonly-flag',
      `${RETRO_COPY.readOnlyPrefix}${String(record.items.length)} ${record.items.length === 1 ? 'item' : 'items'}`,
    ),
  );
  if (record.status === 'Stale') {
    head.append(createElement('p', 'questionnaire-record-note stale', RETRO_COPY.staleNote));
  }
  if (record.status === 'Dismissed') {
    head.append(
      createElement('p', 'questionnaire-record-note dismissed', RETRO_COPY.dismissedNote),
    );
  }
  detail.append(head);

  const list = createElement('ol', 'questionnaire-record-list');
  record.items.forEach((item) => {
    const entry = createElement('li', 'questionnaire-record-item retro-record-item');
    entry.append(
      createElement('p', 'questionnaire-record-prompt', item.title),
      createElement('p', 'retro-item-finding', item.finding),
    );
    if (item.recommendation !== undefined && item.recommendation.trim().length > 0) {
      entry.append(
        createElement(
          'p',
          'questionnaire-record-recommendation',
          `${RETRO_COPY.recommendationLabel}: ${item.recommendation}`,
        ),
      );
    }
    if (item.acceptedFix !== undefined && item.acceptedFix.trim().length > 0) {
      const fix = createElement('div', 'questionnaire-record-answer');
      fix.append(
        createElement('span', 'questionnaire-record-answer-label', RETRO_COPY.accepted),
        createElement('p', '', item.acceptedFix),
      );
      entry.append(fix);
    }
    list.append(entry);
  });
  detail.append(list);

  if (record.remarks !== undefined && record.remarks.trim().length > 0) {
    const remarks = createElement('div', 'questionnaire-record-remarks');
    remarks.append(
      createElement('span', 'questionnaire-record-remarks-label', RETRO_COPY.remarksLabel),
      createElement('p', '', record.remarks),
    );
    detail.append(remarks);
  }
  return detail;
}

function buildRetrosContent(
  model: QuestionnairePaneModel,
  entries: readonly RetroEntry[],
): HTMLElement {
  if (entries.length === 0) {
    return buildRetrosEmptyState();
  }
  const selectedId = resolveRetroSelection(entries, model.retroSelectedId);
  const split = createElement('div', 'questions-split');
  const rail = createElement('aside', 'questions-rail');
  rail.setAttribute('aria-label', RETRO_COPY.railTitle);
  const head = createElement('div', 'questions-rail-head');
  head.append(
    createElement('span', 'questions-rail-label', RETRO_COPY.railTitle),
    createElement('span', 'questions-rail-count', String(entries.length)),
  );
  const scroll = createElement('div', 'questions-rail-scroll');
  for (const entry of entries) {
    scroll.append(
      buildRetroEntryRow(entry, entry.id === selectedId, (id) => {
        model.actions.selectRetro(id);
      }),
    );
  }
  rail.append(head, scroll);

  const detailHost = createElement('div', 'questions-detail');
  const column = createElement('div', 'questions-detail-column');
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0];
  if (selected !== undefined) {
    if (selected.kind === 'pending' && selected.pending !== undefined) {
      column.append(
        buildPendingRetroDetail(
          selected.pending,
          model.actions.retroDraftFor(selected.pending),
          model.actions,
        ),
      );
    } else if (selected.record !== undefined) {
      column.append(buildRetroRecordDetail(selected.record));
    }
  }
  detailHost.append(column);
  split.append(rail, detailHost);
  return split;
}

function buildRetrosEmptyState(): HTMLElement {
  const empty = createElement('div', 'questions-empty retros-empty');
  const dash = createElement('div', 'questions-empty-dash');
  dash.append(
    createElement('span', 'questions-empty-title', FEEDBACK_COPY.retrosEmptyTitle),
    createElement('span', 'questions-empty-body', FEEDBACK_COPY.retrosEmptyBody),
  );
  empty.append(dash);
  return empty;
}

function buildQuestionnairesContent(
  model: QuestionnairePaneModel,
  entries: readonly QuestionnaireEntry[],
): HTMLElement {
  if (entries.length === 0) {
    return buildQuestionsEmptyState();
  }
  const selectedId = resolveQuestionnaireSelection(entries, model.selectedId);
  const split = createElement('div', 'questions-split');
  const rail = createElement('aside', 'questions-rail');
  rail.setAttribute('aria-label', QUESTIONNAIRE_COPY.railTitle);
  const head = createElement('div', 'questions-rail-head');
  head.append(
    createElement('span', 'questions-rail-label', QUESTIONNAIRE_COPY.railTitle),
    createElement('span', 'questions-rail-count', String(entries.length)),
  );
  const scroll = createElement('div', 'questions-rail-scroll');
  for (const entry of entries) {
    scroll.append(
      buildEntryRow(entry, entry.id === selectedId, (id) => {
        model.actions.select(id);
      }),
    );
  }
  rail.append(head, scroll);

  const detailHost = createElement('div', 'questions-detail');
  const column = createElement('div', 'questions-detail-column');
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0];
  if (selected !== undefined) {
    if (selected.kind === 'pending' && selected.pending !== undefined) {
      column.append(
        buildPendingDetail(
          selected.pending,
          model.actions.draftFor(selected.pending),
          model.actions,
        ),
      );
    } else if (selected.record !== undefined) {
      column.append(buildRecordDetail(selected.record));
    }
  }
  detailHost.append(column);
  split.append(rail, detailHost);
  return split;
}

function buildFeedbackSection(
  section: FeedbackSectionSummary,
  body: HTMLElement,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const wrapper = createElement(
    'section',
    `feedback-section${section.pending ? ' pending' : ''}${section.expanded ? ' expanded' : ''}`,
  );
  wrapper.dataset['feedbackSection'] = section.id;
  const bodyId = `feedback-section-body-${section.id}`;
  const head = createElement('button', 'feedback-section-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(section.expanded));
  head.setAttribute('aria-controls', bodyId);
  head.append(
    createElement('span', 'feedback-section-title', section.label),
    createElement('span', 'feedback-section-count', String(section.count)),
  );
  head.addEventListener('click', () => {
    actions.toggleSection(section.id);
  });
  body.id = bodyId;
  body.classList.add('feedback-section-body');
  body.hidden = !section.expanded;
  wrapper.append(head, body);
  return wrapper;
}

export function renderQuestionsPane(container: HTMLElement, model: QuestionnairePaneModel): void {
  container.hidden = false;
  const entries = buildQuestionnaireEntries(model.pending, model.records);
  const retroEntries = buildRetroEntries(model.retroPending, model.retroRecords);
  const root = createElement('div', 'feedback-sections');
  for (const section of model.sections) {
    const body =
      section.id === 'questionnaires'
        ? buildQuestionnairesContent(model, entries)
        : buildRetrosContent(model, retroEntries);
    root.append(buildFeedbackSection(section, body, model.actions));
  }
  container.replaceChildren(root);
}
