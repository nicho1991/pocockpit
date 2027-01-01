import { fillDraftRecommendation, setDraftAnswer, setDraftRemarks } from '../shared/questionnaire';
import {
  RETRO_ADDITION_DESCRIPTION_MAX_LENGTH,
  RETRO_ADDITION_NOTE_MAX_LENGTH,
  RETRO_FIX_MAX_LENGTH,
  RETRO_REMARKS_MAX_LENGTH,
  addRetroDraftAddition,
  fillRetroDraftRecommendation,
  isRetroItemAccepted,
  removeRetroDraftAddition,
  retroAcceptedCount,
  retroDraftCounts,
  setRetroDraftAdditionDescription,
  setRetroDraftAdditionNote,
  setRetroDraftFix,
  setRetroDraftRemarks,
} from '../shared/retro';
import type {
  PendingRetro,
  RetroAddition,
  RetroDraft,
  RetroRecord,
  RetroStatus,
} from '../shared/retro';
import type {
  PendingQuestionnaire,
  QuestionnaireDraft,
  QuestionnaireRecord,
} from '../shared/questionnaire';
import { createButton, createElement } from './dom';
import { FEEDBACK_COPY } from './feedback-model';
import type {
  FeedbackSectionId,
  FeedbackSectionSummary,
  FeedbackSelectionRef,
} from './feedback-model';
import {
  QUESTIONNAIRE_COPY,
  buildQuestionnaireEntries,
  formatQuestionnaireTimestamp,
} from './questionnaire-model';
import type { QuestionnaireEntry } from './questionnaire-model';
import {
  RETRO_COPY,
  buildRetroEntries,
  canOpenFixingDraftSession,
  retroHandoffFileLine,
  retroStatusClass,
} from './retro-model';
import type { RetroEntry, RetroFollowUpLink } from './retro-model';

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
  readonly redoRetro: (pending: PendingRetro) => void;
  readonly submitRetro: (pending: PendingRetro) => void;
  readonly openFixingDraft: (record: RetroRecord) => void;
}

export interface QuestionnairePaneModel {
  readonly pending: PendingQuestionnaire | null;
  readonly records: readonly QuestionnaireRecord[];
  readonly sections: readonly FeedbackSectionSummary[];
  readonly selected: FeedbackSelectionRef | null;
  readonly retroPending: PendingRetro | null;
  readonly retroRecords: readonly RetroRecord[];
  readonly retroSubmitError: string | null;
  readonly actions: QuestionnairePaneActions;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function itemCountText(count: number): string {
  return `${String(count)} ${count === 1 ? 'item' : 'items'}`;
}

function buildStatusPill(status: string, className: string): HTMLElement {
  return createElement('span', `questionnaire-status ${className}`, status);
}

function buildPendingDotRow(): HTMLElement {
  const dot = createElement('span', 'pending-dot-row');
  dot.setAttribute('aria-hidden', 'true');
  return dot;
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
  if (entry.kind === 'pending') {
    top.append(buildPendingDotRow());
  }
  top.append(
    buildStatusPill(entry.status, entry.status.toLowerCase()),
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
  const detail = createElement('div', 'questionnaire-detail pending-questionnaire-detail');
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
    buildStatusPill(record.status, record.status.toLowerCase()),
    createElement('span', 'record-kind-label', QUESTIONNAIRE_COPY.recordKind),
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
  record.questions.forEach((question, index) => {
    const item = createElement('li', 'questionnaire-record-item');
    const prompt = createElement('p', 'questionnaire-record-prompt');
    prompt.append(createElement('span', 'record-item-num', `${pad2(index + 1)} `), question.prompt);
    item.append(prompt);
    const recommendation =
      question.recommendation !== undefined && question.recommendation.trim().length > 0
        ? `Recommendation: ${question.recommendation}`
        : QUESTIONNAIRE_COPY.noRecommendation;
    item.append(createElement('p', 'questionnaire-record-recommendation', recommendation));
    if (record.status === 'Answered') {
      const answer = typeof question.answer === 'string' ? question.answer.trim() : '';
      if (answer.length > 0) {
        const answerBox = createElement('div', 'questionnaire-record-answer accepted');
        answerBox.append(
          createElement('span', 'questionnaire-record-answer-label', 'Answer'),
          createElement('p', 'pre-wrap', question.answer),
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
      createElement('p', 'pre-wrap', record.remarks),
    );
    detail.append(remarks);
  }
  return detail;
}

function buildFeedbackEmptyState(): HTMLElement {
  return createElement('p', 'empty-detail', FEEDBACK_COPY.emptyDetail);
}

function buildRetroStatusPill(status: RetroStatus): HTMLElement {
  return buildStatusPill(status, retroStatusClass(status));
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

function syncRetroCardState(card: HTMLElement, badge: HTMLElement, value: string): void {
  const accepted = isRetroItemAccepted(value);
  syncRetroBadge(badge, value);
  card.classList.toggle('accepted', accepted);
  card.classList.toggle('skipped', !accepted);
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
  if (entry.kind === 'pending') {
    top.append(buildPendingDotRow());
  }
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

let retroAdditionSeq = 0;

function nextRetroAdditionId(): string {
  retroAdditionSeq += 1;
  return `add-${String(retroAdditionSeq)}`;
}

function buildRetroAdditionCard(
  addition: RetroAddition,
  pending: PendingRetro,
  actions: QuestionnairePaneActions,
  onChanged: () => void,
  onRemove: (id: string) => void,
): HTMLElement {
  const card = createElement('div', 'addition-card');
  card.dataset['additionId'] = addition.id;
  const head = createElement('div', 'addition-card-head');
  const remove = createButton(RETRO_COPY.additionRemove, 'btn btn-small addition-remove');
  remove.setAttribute(
    'aria-label',
    `Remove addition: ${addition.description.trim().length > 0 ? addition.description : 'untitled addition'}`,
  );
  remove.addEventListener('click', () => {
    onRemove(addition.id);
  });
  head.append(createElement('span', 'addition-tag', RETRO_COPY.additionTag), remove);

  const descriptionId = `add-desc-${addition.id}`;
  const descriptionLabel = createElement(
    'label',
    'field-label',
    RETRO_COPY.additionDescriptionLabel,
  );
  descriptionLabel.setAttribute('for', descriptionId);
  const descriptionInput = createElement('input', 'text-input');
  descriptionInput.type = 'text';
  descriptionInput.id = descriptionId;
  descriptionInput.dataset['additionField'] = 'description';
  descriptionInput.placeholder = RETRO_COPY.additionDescriptionPlaceholder;
  descriptionInput.maxLength = RETRO_ADDITION_DESCRIPTION_MAX_LENGTH;
  descriptionInput.value = addition.description;
  descriptionInput.addEventListener('input', () => {
    actions.storeRetroDraft(
      pending,
      setRetroDraftAdditionDescription(
        actions.retroDraftFor(pending),
        addition.id,
        descriptionInput.value,
      ),
    );
    onChanged();
  });

  const noteId = `add-note-${addition.id}`;
  const noteLabel = createElement('label', 'field-label', RETRO_COPY.additionNoteLabel);
  noteLabel.setAttribute('for', noteId);
  const noteInput = createElement('input', 'text-input');
  noteInput.type = 'text';
  noteInput.id = noteId;
  noteInput.dataset['additionField'] = 'note';
  noteInput.placeholder = RETRO_COPY.additionNotePlaceholder;
  noteInput.maxLength = RETRO_ADDITION_NOTE_MAX_LENGTH;
  noteInput.value = addition.note ?? '';
  noteInput.addEventListener('input', () => {
    actions.storeRetroDraft(
      pending,
      setRetroDraftAdditionNote(actions.retroDraftFor(pending), addition.id, noteInput.value),
    );
    onChanged();
  });

  card.append(head, descriptionLabel, descriptionInput, noteLabel, noteInput);
  return card;
}

function buildRetroAdditionsSection(
  pending: PendingRetro,
  actions: QuestionnairePaneActions,
  onChanged: () => void,
): HTMLElement {
  const section = createElement('section', 'additions-section');
  section.setAttribute('aria-label', RETRO_COPY.additionsHeading);
  const head = createElement('div', 'additions-head');
  const headText = createElement('div', 'additions-head-text');
  headText.append(
    createElement('h3', 'additions-title', RETRO_COPY.additionsHeading),
    createElement('p', 'additions-sub', RETRO_COPY.additionsHint),
  );
  const add = createButton(RETRO_COPY.addItem, 'btn btn-small add-item-btn');
  head.append(headText, add);
  const empty = createElement('p', 'additions-empty', RETRO_COPY.additionsEmpty);
  const list = createElement('div', 'additions-list');

  const renderAdditions = (): void => {
    const additions = actions.retroDraftFor(pending).additions;
    list.replaceChildren();
    empty.hidden = additions.length > 0;
    list.hidden = additions.length === 0;
    for (const addition of additions) {
      list.append(
        buildRetroAdditionCard(addition, pending, actions, onChanged, (id) => {
          actions.storeRetroDraft(
            pending,
            removeRetroDraftAddition(actions.retroDraftFor(pending), id),
          );
          renderAdditions();
          onChanged();
        }),
      );
    }
  };

  add.addEventListener('click', () => {
    const id = nextRetroAdditionId();
    actions.storeRetroDraft(pending, addRetroDraftAddition(actions.retroDraftFor(pending), id));
    renderAdditions();
    onChanged();
    list.querySelector<HTMLInputElement>(`[data-addition-id="${id}"] input`)?.focus();
  });

  renderAdditions();
  section.append(head, empty, list);
  return section;
}

function buildPendingRetroDetail(
  pending: PendingRetro,
  draft: RetroDraft,
  actions: QuestionnairePaneActions,
  submitError: string | null,
): HTMLElement {
  const detail = createElement('div', 'questionnaire-detail pending-retro-detail');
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

  const hint = createElement('span', 'submit-hint');
  hint.dataset['role'] = 'submit-hint';
  const submit = createButton(
    RETRO_COPY.submit,
    'btn btn-primary questionnaire-submit retro-submit',
  );
  submit.dataset['role'] = 'submit-btn';
  submit.disabled = true;
  const syncFooter = (): void => {
    const counts = retroDraftCounts(pending, actions.retroDraftFor(pending));
    hint.textContent = counts.blockedReason ?? counts.counterHint;
    submit.disabled = !counts.canSubmit;
    submit.dataset['submitGating'] = counts.canSubmit ? 'handoff' : 'blocked';
  };

  pending.items.forEach((item, index) => {
    const value = draft.fixes[index] ?? '';
    const accepted = isRetroItemAccepted(value);
    const card = createElement(
      'section',
      `questionnaire-question retro-item-card${accepted ? ' accepted' : ' skipped'}`,
    );
    card.dataset['role'] = 'item-card';
    card.dataset['itemIndex'] = String(index);
    const top = createElement('div', 'retro-item-top');
    const badge = createElement(
      'span',
      `item-state ${accepted ? 'accepted' : 'skipped'}`,
      retroBadgeText(value),
    );
    badge.dataset['role'] = 'item-badge';
    badge.dataset['itemIndex'] = String(index);
    top.append(createElement('p', 'questionnaire-question-number', pad2(index + 1)), badge);
    card.append(
      top,
      createElement('p', 'questionnaire-prompt', item.title),
      createElement('p', 'retro-finding', item.finding),
    );
    const fixId = `retro-fix-${pending.id}-${String(index)}`;
    const fixLabel = createElement('label', 'field-label', RETRO_COPY.fixLabel);
    fixLabel.setAttribute('for', fixId);
    const fixInput = createElement('textarea', 'questionnaire-answer-input');
    fixInput.id = fixId;
    fixInput.rows = 2;
    fixInput.placeholder = RETRO_COPY.fixPlaceholder;
    fixInput.maxLength = RETRO_FIX_MAX_LENGTH;
    fixInput.value = value;
    fixInput.dataset['answerIndex'] = String(index);
    fixInput.setAttribute(
      'aria-label',
      `${RETRO_COPY.fixAriaPrefix}${String(index + 1)}: ${item.title}`,
    );
    fixInput.addEventListener('input', () => {
      actions.storeRetroDraft(
        pending,
        setRetroDraftFix(actions.retroDraftFor(pending), index, fixInput.value),
      );
      syncRetroCardState(card, badge, fixInput.value);
      syncFooter();
    });
    if (item.recommendation !== undefined && item.recommendation.trim().length > 0) {
      const recommendationCard = createElement(
        'div',
        'questionnaire-recommendation retro-recommendation',
      );
      const main = createElement('div', 'questionnaire-recommendation-main');
      main.append(
        createElement('span', 'questionnaire-recommendation-label', RETRO_COPY.recommendationLabel),
        createElement('p', 'questionnaire-recommendation-text', item.recommendation),
      );
      const use = createButton(
        RETRO_COPY.useRecommendation,
        'btn btn-small questionnaire-use-recommendation',
      );
      use.addEventListener('click', () => {
        const next = fillRetroDraftRecommendation(actions.retroDraftFor(pending), pending, index);
        actions.storeRetroDraft(pending, next);
        const nextValue = next.fixes[index] ?? '';
        fixInput.value = nextValue;
        syncRetroCardState(card, badge, nextValue);
        syncFooter();
        fixInput.focus();
        fixInput.setSelectionRange(nextValue.length, nextValue.length);
      });
      recommendationCard.append(main, use);
      card.append(recommendationCard);
    } else {
      card.append(createElement('p', 'no-reco-note', RETRO_COPY.noRecommendation));
    }
    card.append(fixLabel, fixInput);
    detail.append(card);
  });

  detail.append(buildRetroAdditionsSection(pending, actions, syncFooter));

  const remarks = createElement('div', 'questionnaire-remarks retro-remarks');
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
  remarksInput.maxLength = RETRO_REMARKS_MAX_LENGTH;
  remarksInput.value = draft.remarks;
  remarksInput.addEventListener('input', () => {
    actions.storeRetroDraft(
      pending,
      setRetroDraftRemarks(actions.retroDraftFor(pending), remarksInput.value),
    );
  });
  remarks.append(remarksLabel, remarksInput);
  detail.append(remarks);

  const error = createElement('p', 'retro-submit-error');
  error.hidden = submitError === null;
  error.textContent = submitError ?? '';
  detail.append(error);

  const footer = createElement('footer', 'questionnaire-detail-footer retro-footer');
  const dismiss = createButton(RETRO_COPY.dismiss, 'btn questionnaire-dismiss retro-dismiss');
  dismiss.addEventListener('click', () => {
    actions.dismissRetro(pending);
  });
  const redo = createButton(RETRO_COPY.redo, 'btn btn-redo retro-redo');
  redo.addEventListener('click', () => {
    actions.redoRetro(pending);
  });
  submit.addEventListener('click', () => {
    const counts = retroDraftCounts(pending, actions.retroDraftFor(pending));
    if (!counts.canSubmit) {
      return;
    }
    actions.submitRetro(pending);
  });
  footer.append(hint, dismiss, redo, submit);
  detail.append(footer);
  syncFooter();
  return detail;
}

function buildRetroFollowUpLink(
  followUp: RetroFollowUpLink,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const row = createElement('div', 'followup-link-row');
  const open = createButton(`${RETRO_COPY.followUpPrefix}${followUp.label}`, 'btn btn-small');
  open.addEventListener('click', () => {
    actions.selectRetro(followUp.id);
  });
  row.append(open);
  return row;
}

function buildRetroRecordAddition(addition: RetroAddition): HTMLElement {
  const entry = createElement('div', 'record-addition');
  entry.dataset['additionId'] = addition.id;
  entry.append(
    createElement('span', 'addition-tag', RETRO_COPY.additionTag),
    createElement(
      'p',
      'record-addition-desc',
      addition.description.trim().length > 0 ? addition.description : '(untitled addition)',
    ),
  );
  if (addition.note !== undefined && addition.note.trim().length > 0) {
    entry.append(createElement('p', 'record-addition-note', `Note: ${addition.note.trim()}`));
  }
  return entry;
}

function buildRetroHandoffPanel(
  record: RetroRecord,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const panel = createElement('section', 'handoff-panel');
  panel.setAttribute('aria-label', RETRO_COPY.retroHandoffTitle);
  const head = createElement('div', 'handoff-head');
  const headText = createElement('div', 'handoff-head-text');
  const accepted = retroAcceptedCount(record);
  const skipped = record.items.length - accepted;
  const file = createElement('p', 'handoff-file');
  file.append(createElement('code', '', retroHandoffFileLine(record.handoffPath ?? '')));
  headText.append(
    createElement('h3', 'handoff-title', RETRO_COPY.retroHandoffTitle),
    createElement(
      'p',
      'handoff-meta',
      `${String(accepted)} accepted · ${String(skipped)} skipped excluded`,
    ),
    file,
  );
  const openDraft = createButton(
    RETRO_COPY.openFixingDraftSession,
    'btn btn-primary btn-small open-draft-btn',
  );
  openDraft.disabled = !canOpenFixingDraftSession(record);
  openDraft.dataset['handoffAction'] = canOpenFixingDraftSession(record)
    ? 'open-fixing-draft'
    : 'unavailable';
  openDraft.addEventListener('click', () => {
    actions.openFixingDraft(record);
  });
  head.append(headText, openDraft);

  const details = createElement('details', 'handoff-details');
  details.append(
    createElement('summary', '', RETRO_COPY.showHandoffFile),
    createElement('pre', 'handoff-prompt', record.handoffDocument ?? ''),
  );
  panel.append(head, details);
  return panel;
}

function buildRetroReadOnlyFlag(record: RetroRecord): string {
  const count = itemCountText(record.items.length);
  if (record.status === 'Submitted') {
    const accepted = retroAcceptedCount(record);
    const skipped = record.items.length - accepted;
    const skippedPart = skipped > 0 ? ` · ${String(skipped)} skipped excluded` : '';
    return `${RETRO_COPY.readOnlyPrefix}${count} · ${String(accepted)} accepted${skippedPart}`;
  }
  if (record.status === 'Redone') {
    return `${RETRO_COPY.readOnlyPrefix}${count}${RETRO_COPY.redoneSuffix}`;
  }
  return `${RETRO_COPY.readOnlyPrefix}${count}${RETRO_COPY.noHandoffSuffix}`;
}

function buildRetroRemarks(record: RetroRecord, includeEmpty: boolean): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  if (record.remarks !== undefined && record.remarks.trim().length > 0) {
    const remarks = createElement('div', 'questionnaire-record-remarks');
    remarks.append(
      createElement('span', 'questionnaire-record-remarks-label', RETRO_COPY.remarksLabel),
      createElement('p', 'pre-wrap', record.remarks.trim()),
    );
    nodes.push(remarks);
  } else if (includeEmpty) {
    nodes.push(createElement('p', 'record-empty-remarks', RETRO_COPY.emptyRemarks));
  }
  return nodes;
}

function buildRetroRecordDetail(
  record: RetroRecord,
  followUp: RetroFollowUpLink | undefined,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const detail = createElement(
    'div',
    `questionnaire-detail retro-record retro-status-${record.status.toLowerCase()}`,
  );
  const listedItems =
    record.status === 'Submitted'
      ? record.items.filter((item) => isRetroItemAccepted(item.acceptedFix))
      : record.items;
  const head = createElement('header', 'questionnaire-detail-head retro-record-head');
  const title = createElement('div', 'questionnaire-detail-title');
  title.append(
    buildRetroStatusPill(record.status),
    createElement('span', 'record-kind-label', RETRO_COPY.recordKind),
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
  head.append(createElement('p', 'questionnaire-readonly-flag', buildRetroReadOnlyFlag(record)));
  if (record.status === 'Submitted') {
    head.append(
      createElement('p', 'questionnaire-record-note submitted', RETRO_COPY.submittedNote),
    );
  }
  if (record.status === 'Stale') {
    head.append(createElement('p', 'questionnaire-record-note stale', RETRO_COPY.staleNote));
  }
  if (record.status === 'Dismissed') {
    head.append(
      createElement('p', 'questionnaire-record-note dismissed', RETRO_COPY.dismissedNote),
    );
  }
  if (record.status === 'Redone') {
    head.append(createElement('p', 'questionnaire-record-note redone', RETRO_COPY.redoneNote));
  }
  detail.append(head);

  const block = createElement('div', 'record-block');
  if (record.status === 'Submitted') {
    block.append(createElement('span', 'record-section-label', RETRO_COPY.acceptedSectionLabel));
    const list = createElement('ol', 'questionnaire-record-list');
    listedItems.forEach((item, index) => {
      const entry = createElement('li', 'questionnaire-record-item');
      const prompt = createElement('p', 'questionnaire-record-prompt');
      prompt.append(createElement('span', 'record-item-num', `${pad2(index + 1)} `), item.title);
      entry.append(
        prompt,
        createElement(
          'p',
          'questionnaire-record-finding',
          `${RETRO_COPY.findingPrefix}${item.finding}`,
        ),
      );
      if (item.acceptedFix !== undefined && item.acceptedFix.trim().length > 0) {
        const fix = createElement('div', 'questionnaire-record-answer accepted');
        fix.append(
          createElement('span', 'questionnaire-record-answer-label', RETRO_COPY.finalFixLabel),
          createElement('p', 'pre-wrap', item.acceptedFix),
        );
        entry.append(fix);
      }
      list.append(entry);
    });
    block.append(list);
    const skipped = record.items.length - listedItems.length;
    if (skipped > 0) {
      block.append(
        createElement(
          'p',
          'skipped-excluded-note',
          `${String(skipped)} skipped Retro ${skipped === 1 ? 'Item' : 'Items'}${RETRO_COPY.skippedExcludedSuffix}`,
        ),
      );
    }
    block.append(...buildRetroRemarks(record, true));
  } else if (record.status === 'Redone') {
    block.append(createElement('span', 'record-section-label', RETRO_COPY.redoneSectionLabel));
    const list = createElement('ol', 'questionnaire-record-list');
    listedItems.forEach((item, index) => {
      const entry = createElement('li', 'questionnaire-record-item');
      const prompt = createElement('p', 'questionnaire-record-prompt');
      prompt.append(createElement('span', 'record-item-num', `${pad2(index + 1)} `), item.title);
      entry.append(
        prompt,
        createElement(
          'p',
          'questionnaire-record-finding',
          `${RETRO_COPY.findingPrefix}${item.finding}`,
        ),
      );
      if (item.acceptedFix !== undefined && item.acceptedFix.trim().length > 0) {
        const fix = createElement('div', 'questionnaire-record-answer accepted');
        fix.append(
          createElement('span', 'questionnaire-record-answer-label', RETRO_COPY.redoneFixLabel),
          createElement('p', 'pre-wrap', item.acceptedFix),
        );
        entry.append(fix);
      } else {
        entry.append(
          createElement('div', 'questionnaire-record-answer blank', RETRO_COPY.redoneSkipped),
        );
      }
      list.append(entry);
    });
    block.append(list);
    const additions = record.additions ?? [];
    if (additions.length > 0) {
      const section = createElement('div', 'record-additions');
      section.append(createElement('span', 'record-section-label', RETRO_COPY.additionsHeading));
      for (const addition of additions) {
        section.append(buildRetroRecordAddition(addition));
      }
      block.append(section);
    }
    block.append(...buildRetroRemarks(record, false));
  } else {
    block.append(
      createElement(
        'span',
        'record-section-label',
        record.status === 'Stale' ? RETRO_COPY.staleSectionLabel : RETRO_COPY.dismissedSectionLabel,
      ),
    );
    const list = createElement('ol', 'questionnaire-record-list');
    listedItems.forEach((item, index) => {
      const entry = createElement('li', 'questionnaire-record-item');
      const prompt = createElement('p', 'questionnaire-record-prompt');
      prompt.append(createElement('span', 'record-item-num', `${pad2(index + 1)} `), item.title);
      entry.append(
        prompt,
        createElement(
          'p',
          'questionnaire-record-finding',
          `${RETRO_COPY.findingPrefix}${item.finding}`,
        ),
      );
      list.append(entry);
    });
    block.append(list);
  }
  detail.append(block);

  if (record.status === 'Redone' && followUp !== undefined) {
    detail.append(buildRetroFollowUpLink(followUp, actions));
  }
  if (record.status === 'Submitted' && record.handoffPath !== undefined) {
    detail.append(buildRetroHandoffPanel(record, actions));
  }
  return detail;
}

function buildFoldSection(
  section: FeedbackSectionSummary,
  entries: readonly (QuestionnaireEntry | RetroEntry)[],
  selected: FeedbackSelectionRef | null,
  actions: QuestionnairePaneActions,
): HTMLElement {
  const wrapper = createElement(
    'section',
    `fold-section fold-${section.id}${section.expanded ? ' is-open' : ''}`,
  );
  wrapper.dataset['feedbackSection'] = section.id;
  const head = createElement('button', 'fold-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(section.expanded));
  const chevron = createElement('span', 'fold-chevron', section.expanded ? '▾' : '▸');
  chevron.setAttribute('aria-hidden', 'true');
  head.append(chevron, createElement('span', 'fold-title', section.label));
  const pendingCount = entries.filter((entry) => entry.kind === 'pending').length;
  if (pendingCount > 0) {
    const pendingDot = createElement('span', 'fold-pending-dot');
    pendingDot.title = `${String(pendingCount)} pending`;
    pendingDot.setAttribute('aria-label', `${String(pendingCount)} pending`);
    head.append(pendingDot);
  }
  head.append(createElement('span', 'fold-count', String(entries.length)));
  head.addEventListener('click', () => {
    actions.toggleSection(section.id);
  });
  wrapper.append(head);
  if (!section.expanded) {
    return wrapper;
  }
  const list = createElement('div', 'fold-list');
  list.setAttribute('role', 'list');
  for (const entry of entries) {
    const isSelected = selected?.section === section.id && selected.id === entry.id;
    if (section.id === 'questionnaires') {
      list.append(buildEntryRow(entry as QuestionnaireEntry, isSelected, actions.select));
    } else {
      list.append(buildRetroEntryRow(entry as RetroEntry, isSelected, actions.selectRetro));
    }
  }
  wrapper.append(list);
  return wrapper;
}

function buildFeedbackRail(
  model: QuestionnairePaneModel,
  entries: readonly QuestionnaireEntry[],
  retroEntries: readonly RetroEntry[],
): HTMLElement {
  const rail = createElement('aside', 'questions-rail');
  rail.setAttribute('aria-label', FEEDBACK_COPY.railLabel);
  const head = createElement('div', 'questions-rail-head');
  head.append(
    createElement('span', 'questions-rail-label', FEEDBACK_COPY.railLabel),
    createElement('span', 'questions-rail-count', String(entries.length + retroEntries.length)),
  );
  const scroll = createElement('div', 'questions-rail-scroll');
  for (const section of model.sections) {
    scroll.append(
      buildFoldSection(
        section,
        section.id === 'questionnaires' ? entries : retroEntries,
        model.selected,
        model.actions,
      ),
    );
  }
  rail.append(head, scroll);
  return rail;
}

function buildDetailContent(
  model: QuestionnairePaneModel,
  entries: readonly QuestionnaireEntry[],
  retroEntries: readonly RetroEntry[],
): HTMLElement {
  const column = createElement('div', 'questions-detail-column');
  const selected = model.selected;
  if (selected === null) {
    column.append(buildFeedbackEmptyState());
    return column;
  }
  if (selected.section === 'questionnaires') {
    const entry = entries.find((candidate) => candidate.id === selected.id);
    if (entry === undefined) {
      column.append(buildFeedbackEmptyState());
      return column;
    }
    if (entry.kind === 'pending' && entry.pending !== undefined) {
      column.append(
        buildPendingDetail(entry.pending, model.actions.draftFor(entry.pending), model.actions),
      );
    } else if (entry.record !== undefined) {
      column.append(buildRecordDetail(entry.record));
    }
    return column;
  }
  const entry = retroEntries.find((candidate) => candidate.id === selected.id);
  if (entry === undefined) {
    column.append(buildFeedbackEmptyState());
    return column;
  }
  if (entry.kind === 'pending' && entry.pending !== undefined) {
    column.append(
      buildPendingRetroDetail(
        entry.pending,
        model.actions.retroDraftFor(entry.pending),
        model.actions,
        model.retroSubmitError,
      ),
    );
  } else if (entry.record !== undefined) {
    column.append(buildRetroRecordDetail(entry.record, entry.followUp, model.actions));
  }
  return column;
}

export function renderQuestionsPane(container: HTMLElement, model: QuestionnairePaneModel): void {
  container.hidden = false;
  const entries = buildQuestionnaireEntries(model.pending, model.records);
  const retroEntries = buildRetroEntries(model.retroPending, model.retroRecords);
  const root = createElement('div', 'questions-pane variant-a');
  const rail = buildFeedbackRail(model, entries, retroEntries);
  const detail = createElement('div', 'questions-detail');
  detail.append(buildDetailContent(model, entries, retroEntries));
  root.append(rail, detail);
  container.replaceChildren(root);
}
