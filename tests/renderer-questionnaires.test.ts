import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import { draftSubmission } from '../src/shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireDraft,
  QuestionnaireRecord,
} from '../src/shared/questionnaire';
import {
  QUESTIONNAIRE_COPY,
  buildQuestionnaireEntries,
  resolveQuestionnaireSelection,
  updateQuestionnaireSelection,
} from '../src/renderer/questionnaire-model';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const questionsSource = readFileSync(path.join(root, 'src/renderer/questions.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');
const sidebarSource = readFileSync(path.join(root, 'src/shared/sidebar.ts'), 'utf8');

const PENDING: PendingQuestionnaire = {
  id: 'q-pending',
  context: 'Agent note',
  createdAt: '2025-01-04T00:00:00.000Z',
  questions: [
    { prompt: 'Which tab?', recommendation: 'Questions after Artifacts' },
    { prompt: 'Which copy?' },
  ],
};

const ANSWERED: QuestionnaireRecord = {
  id: 'q-answered',
  status: 'Answered',
  context: 'Answered context',
  questions: [
    { prompt: 'First prompt?', recommendation: 'First rec', answer: 'First answer' },
    { prompt: 'Second prompt?', answer: '   ' },
  ],
  remarks: 'Some remarks',
  createdAt: '2025-01-01T00:00:00.000Z',
  resolvedAt: '2025-01-02T00:00:00.000Z',
};

const STALE: QuestionnaireRecord = {
  id: 'q-stale',
  status: 'Stale',
  questions: [{ prompt: 'Stale one?', recommendation: 'Old rec' }, { prompt: 'Stale two?' }],
  createdAt: '2025-01-02T00:00:00.000Z',
  resolvedAt: '2025-01-03T00:00:00.000Z',
};

const PENDING_RECORD: QuestionnaireRecord = {
  id: 'q-pending',
  status: 'Pending',
  context: 'Agent note',
  questions: [
    { prompt: 'Which tab?', recommendation: 'Questions after Artifacts' },
    { prompt: 'Which copy?' },
  ],
  createdAt: '2025-01-04T00:00:00.000Z',
};

describe('Questionnaire copy', () => {
  it('keeps the settled empty state, form, record notes and indicators verbatim', () => {
    expect(QUESTIONNAIRE_COPY.emptyTitle).toBe('No Questionnaires yet.');
    expect(QUESTIONNAIRE_COPY.emptyBody).toBe(
      "When the agent asks several questions at once, they'll show up here — pending first, answered ones listed under it.",
    );
    expect(QUESTIONNAIRE_COPY.pendingHeader).toBe('Pending Questionnaire');
    expect(QUESTIONNAIRE_COPY.railTitle).toBe('Questionnaires');
    expect(QUESTIONNAIRE_COPY.answerPlaceholder).toBe('Leave blank to skip this question…');
    expect(QUESTIONNAIRE_COPY.remarksLabel).toBe('Remarks');
    expect(QUESTIONNAIRE_COPY.remarksPlaceholder).toBe(
      'Anything else about this Questionnaire (optional)…',
    );
    expect(QUESTIONNAIRE_COPY.recommendationLabel).toBe('Recommendation');
    expect(QUESTIONNAIRE_COPY.useRecommendation).toBe('Use recommendation');
    expect(QUESTIONNAIRE_COPY.submit).toBe('Submit');
    expect(QUESTIONNAIRE_COPY.dismiss).toBe('Dismiss');
    expect(QUESTIONNAIRE_COPY.readOnlyPrefix).toBe('Read-only record · ');
    expect(QUESTIONNAIRE_COPY.skippedAnswer).toBe('Left blank — question skipped.');
    expect(QUESTIONNAIRE_COPY.noRecommendation).toBe('No recommendation given.');
    expect(QUESTIONNAIRE_COPY.staleNote).toBe(
      'Superseded — the Session ended while this Questionnaire was pending.',
    );
    expect(QUESTIONNAIRE_COPY.dismissedNote).toBe('Dismissed — you skipped it without answering.');
  });
});

describe('Questionnaire entry helpers', () => {
  it('builds pending first then history newest first, hiding Pending snapshot records', () => {
    const entries = buildQuestionnaireEntries(PENDING, [ANSWERED, STALE, PENDING_RECORD]);

    expect(entries.map((entry) => [entry.id, entry.kind, entry.status])).toEqual([
      ['q-pending', 'pending', 'Pending'],
      ['q-stale', 'history', 'Stale'],
      ['q-answered', 'history', 'Answered'],
    ]);
    expect(entries[0]?.questionCount).toBe(2);
    expect(entries[0]?.meta).toBe('2 questions · awaiting your answer');
    expect(entries[0]?.snippet).toBe('Which tab?');
    expect(entries[1]?.meta).toBe('2 questions · superseded while pending');
    expect(entries[2]?.meta).toBe('2 questions · 1 of 2 answered');
    expect(entries.every((entry) => entry.timestamp.length > 0)).toBe(true);
  });

  it('defaults selection to pending when present and to newest history otherwise', () => {
    const entries = buildQuestionnaireEntries(PENDING, [ANSWERED, STALE]);
    const history = buildQuestionnaireEntries(null, [ANSWERED, STALE]);

    expect(resolveQuestionnaireSelection(entries, null)).toBe('q-pending');
    expect(resolveQuestionnaireSelection(entries, 'q-stale')).toBe('q-stale');
    expect(resolveQuestionnaireSelection(entries, 'missing')).toBe('q-pending');
    expect(resolveQuestionnaireSelection(history, null)).toBe('q-stale');
    expect(resolveQuestionnaireSelection([], null)).toBeNull();
  });

  it('selects a newly pending Questionnaire even after a history record was selected', () => {
    const history = buildQuestionnaireEntries(null, [ANSWERED, STALE]);
    const withPending = buildQuestionnaireEntries(PENDING, [ANSWERED, STALE]);
    const historySelection = updateQuestionnaireSelection(history, {
      selectedId: 'q-answered',
      pendingId: null,
    });
    expect(historySelection).toEqual({ selectedId: 'q-answered', pendingId: null });

    expect(updateQuestionnaireSelection(withPending, historySelection)).toEqual({
      selectedId: 'q-pending',
      pendingId: 'q-pending',
    });

    const nextPending: PendingQuestionnaire = { ...PENDING, id: 'q-next' };
    expect(
      updateQuestionnaireSelection(buildQuestionnaireEntries(nextPending, [ANSWERED, STALE]), {
        selectedId: 'q-pending',
        pendingId: 'q-pending',
      }),
    ).toEqual({ selectedId: 'q-next', pendingId: 'q-next' });
  });

  it('keeps a clicked history record selected while the pending id is unchanged', () => {
    const withPending = buildQuestionnaireEntries(PENDING, [ANSWERED, STALE]);
    expect(
      updateQuestionnaireSelection(withPending, {
        selectedId: 'q-answered',
        pendingId: 'q-pending',
      }),
    ).toEqual({ selectedId: 'q-answered', pendingId: 'q-pending' });
  });

  it('falls back to the next pending or newest history when the pending Questionnaire resolves', () => {
    const history = buildQuestionnaireEntries(null, [ANSWERED, STALE]);
    expect(
      updateQuestionnaireSelection(history, {
        selectedId: 'q-pending',
        pendingId: 'q-pending',
      }),
    ).toEqual({ selectedId: 'q-stale', pendingId: null });

    const nextPending: PendingQuestionnaire = { ...PENDING, id: 'q-next' };
    expect(
      updateQuestionnaireSelection(buildQuestionnaireEntries(nextPending, [ANSWERED, STALE]), {
        selectedId: 'q-pending',
        pendingId: 'q-pending',
      }),
    ).toEqual({ selectedId: 'q-next', pendingId: 'q-next' });
  });
});

describe('Feedback tab shell', () => {
  it('places the Feedback tab and pane between Terminal and Artifacts', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual([
      'tab-project',
      'tab-terminal',
      'tab-questions',
      'tab-artifacts',
      'tab-sandboxes',
    ]);
    expect(html).toMatch(
      /<button\s+id="tab-questions"[\s\S]*?role="tab"[\s\S]*?aria-controls="questions-pane"[\s\S]*?>\s*Feedback\s+<span\s+id="questionnaire-count"\s+class="tab-count">0<\/span>/u,
    );
    expect(html).toMatch(
      /<section\s+id="questions-pane"\s+class="questions-pane"\s+role="tabpanel"\s+aria-label="Feedback"\s+hidden\s*>/u,
    );
    const questionsPane = html.indexOf('id="questions-pane"');
    const artifactsPane = html.indexOf('id="artifacts-pane"');
    const sandboxesPane = html.indexOf('id="sandboxes-pane"');
    expect(questionsPane).toBeLessThan(artifactsPane);
    expect(artifactsPane).toBeLessThan(sandboxesPane);
  });

  it('wires a Feedback tab click, count pill, disabled state and active attributes', () => {
    expect(rendererSource).toMatch(/let activeMainTab: MainTab = 'terminal';/u);
    expect(rendererSource).toMatch(
      /questionsTab\.addEventListener\('click', \(\) => \{\s*switchMainTab\('questions'\);\s*render\(\);\s*\}\);/u,
    );
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain(
      'resolveMainTab(\n    activeMainTab,\n    visibility.artifactsEnabled,\n    visibility.questionsEnabled,\n    visibility.projectEnabled,\n  )',
    );
    expect(sync).toContain('questionsTab.disabled = !visibility.questionsEnabled;');
    expect(sync).toContain('questionnaireCount.textContent = String(totalQuestionnaires);');
    expect(sync).toMatch(/questionnaireCount\.classList\.toggle\('pending',\s*\w+\)/u);
    expect(sync).toContain("questionsTab.classList.toggle('active', activeTab === 'questions')");
    expect(sync).toContain(
      "questionsTab.setAttribute('aria-selected', String(activeTab === 'questions'))",
    );
    expect(sync).toContain('hideQuestionsPane();');
    expect(sync).toContain('renderQuestionsPaneForFocused(');
    const questionsBranch = sync.slice(sync.indexOf("if (activeTab === 'questions') {"));
    expect(questionsBranch).toContain('hideArtifactsPane();');
    expect(questionsBranch).not.toContain('renderProjectOverview');
    expect(functionBody(rendererSource, 'hideQuestionsPane')).toContain(
      'questionsPane.hidden = true;',
    );
  });

  it('hides and disables the Feedback tab and pane while Archived Projects is open', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    const archiveBranch = sync.slice(sync.indexOf('if (archiveOpen) {'));
    expect(archiveBranch).toContain('hideQuestionsPane();');
    expect(archiveBranch).toContain('hideTerminalWaiting();');
    expect(archiveBranch).toContain('questionsTab.disabled = true;');
    expect(archiveBranch).toContain("questionsTab.classList.remove('active');");
    expect(archiveBranch).toContain("questionsTab.setAttribute('aria-selected', 'false');");
  });

  it('renders foldable Questionnaires and Retros sections with counts and empty states', () => {
    const renderPane = functionBody(questionsSource, 'renderQuestionsPane');
    expect(renderPane).toContain('feedback-sections');
    expect(renderPane).toContain('buildFeedbackSection(');
    expect(renderPane).toContain('buildQuestionnairesContent(');
    expect(renderPane).toContain('buildRetrosEmptyState(');
    const section = functionBody(questionsSource, 'buildFeedbackSection');
    expect(section).toContain('feedback-section-head');
    expect(section).toContain('aria-expanded');
    expect(section).toContain('feedback-section-title');
    expect(section).toContain('feedback-section-count');
    expect(section).toContain('actions.toggleSection(section.id)');
    expect(section).toContain('body.hidden = !section.expanded');
    const emptyQuestions = functionBody(questionsSource, 'buildQuestionsEmptyState');
    expect(emptyQuestions).toContain('QUESTIONNAIRE_COPY.emptyTitle');
    expect(emptyQuestions).toContain('QUESTIONNAIRE_COPY.emptyBody');
    const emptyRetros = functionBody(questionsSource, 'buildRetrosEmptyState');
    expect(emptyRetros).toContain('FEEDBACK_COPY.retrosEmptyTitle');
    expect(emptyRetros).toContain('FEEDBACK_COPY.retrosEmptyBody');
    const questionnaires = functionBody(questionsSource, 'buildQuestionnairesContent');
    expect(questionnaires).toContain('buildQuestionsEmptyState()');
    expect(questionnaires).toContain('QUESTIONNAIRE_COPY.railTitle');
    expect(questionnaires).toContain('buildEntryRow(');
    expect(questionnaires).toContain('buildPendingDetail(');
    expect(questionnaires).toContain('buildRecordDetail(');
    const row = functionBody(questionsSource, 'buildEntryRow');
    expect(functionBody(questionsSource, 'buildStatusPill')).toContain('questionnaire-status');
    expect(row).toContain('questionnaire-row-snippet');
    expect(row).toContain('questionnaire-row-meta');
    expect(row).toContain('entry.timestamp');
  });

  it('renders the pending form with header, recommendations, textareas, remarks and footer', () => {
    const detail = functionBody(questionsSource, 'buildPendingDetail');
    expect(detail).toContain('QUESTIONNAIRE_COPY.pendingHeader');
    expect(detail).toContain('questionnaire-context-note');
    expect(detail).toContain('QUESTIONNAIRE_COPY.answerPlaceholder');
    expect(detail).toContain('QUESTIONNAIRE_COPY.remarksLabel');
    expect(detail).toContain('QUESTIONNAIRE_COPY.remarksPlaceholder');
    expect(detail).toContain('QUESTIONNAIRE_COPY.recommendationLabel');
    expect(detail).toContain('QUESTIONNAIRE_COPY.useRecommendation');
    expect(detail).toContain('QUESTIONNAIRE_COPY.submit');
    expect(detail).toContain('QUESTIONNAIRE_COPY.dismiss');
    expect(detail).toContain('setDraftAnswer(');
    expect(detail).toContain('setDraftRemarks(');
    expect(detail).toContain('fillDraftRecommendation(');
    expect(detail).toContain('actions.submit(pending)');
    expect(detail).toContain('actions.dismiss(pending)');
    expect(detail).not.toContain('disabled');
    expect(detail).toContain('fillDraftRecommendation(actions.draftFor(pending), pending, index)');
  });

  it('renders read-only records without editable inputs and includes record notes', () => {
    const detail = functionBody(questionsSource, 'buildRecordDetail');
    expect(detail).not.toContain("'textarea'");
    expect(detail).not.toContain("'input'");
    expect(detail).toContain('QUESTIONNAIRE_COPY.readOnlyPrefix');
    expect(detail).toContain('QUESTIONNAIRE_COPY.skippedAnswer');
    expect(detail).toContain('QUESTIONNAIRE_COPY.noRecommendation');
    expect(detail).toContain('QUESTIONNAIRE_COPY.staleNote');
    expect(detail).toContain('QUESTIONNAIRE_COPY.dismissedNote');
    expect(detail).toContain('Recommendation: ');
    expect(detail).toContain("record.status === 'Answered'");
    expect(detail).toContain("record.status === 'Stale'");
    expect(detail).toContain("record.status === 'Dismissed'");
    expect(detail).toContain('questionnaire-context-note');
    expect(detail).toContain('record.remarks');
  });
});

describe('Questionnaire state, drafts and snapshot wiring', () => {
  it('tracks per-Session snapshots, requests them once and subscribes to changes', () => {
    expect(rendererSource).toContain(
      'const sessionQuestionnaires = new Map<string, readonly QuestionnaireRecord[]>();',
    );
    expect(rendererSource).toContain(
      'window.pocockpit.onQuestionnaireChanged(applyQuestionnaireSnapshot);',
    );
    const ensure = functionBody(rendererSource, 'ensureQuestionnaireSnapshot');
    expect(ensure).toContain('questionnaireSnapshotRequested.has(sessionId)');
    expect(ensure).toContain('questionnaireSnapshotRequested.add(sessionId)');
    expect(ensure).toContain('window.pocockpit.getQuestionnaireSnapshot(sessionId)');
    const applySnapshot = functionBody(rendererSource, 'applyQuestionnaireSnapshot');
    expect(applySnapshot).toContain(
      'sessionQuestionnaires.set(snapshot.sessionId, snapshot.records)',
    );
    expect(applySnapshot).toContain("record.status !== 'Pending'");
    expect(applySnapshot).toContain('questionnaireDrafts.delete(record.id)');
    expect(applySnapshot).toContain('render(false)');
    expect(applySnapshot).not.toContain('render(true)');
    expect(applySnapshot).not.toContain('activeMainTab');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('ensureQuestionnaireSnapshot(snapshot.focusedSessionId)');
    expect(applyCatalog).toContain('render(focusChanged)');
    expect(applyCatalog).not.toContain("activeMainTab = 'questions'");
    expect(applyCatalog).not.toContain('pendingQuestionnaire');
  });

  it('retries a failed snapshot request instead of caching the rejection forever', () => {
    const ensure = functionBody(rendererSource, 'ensureQuestionnaireSnapshot');
    const catchIndex = ensure.indexOf('.catch(');
    expect(catchIndex).toBeGreaterThan(-1);
    const retryIndex = ensure.indexOf('questionnaireSnapshotRequested.delete(sessionId)');
    expect(retryIndex).toBeGreaterThan(catchIndex);
    expect(ensure.indexOf('questionnaireSnapshotRequested.add(sessionId)')).toBeLessThan(
      catchIndex,
    );
  });

  it('keeps typed drafts in memory keyed by pending Questionnaire id and clears resolved ones', () => {
    expect(rendererSource).toContain(
      'const questionnaireDrafts = new Map<string, QuestionnaireDraft>();',
    );
    const draftFor = functionBody(rendererSource, 'questionnaireDraftFor');
    expect(draftFor).toContain('questionnaireDrafts.get(pending.id)');
    expect(draftFor).toContain('createQuestionnaireDraft(pending)');
    expect(draftFor).toContain('questionnaireDrafts.set(pending.id, draft)');
    const combined = `${rendererSource}\n${questionsSource}`;
    for (const helper of [
      'createQuestionnaireDraft',
      'setDraftAnswer',
      'setDraftRemarks',
      'fillDraftRecommendation',
      'draftSubmission',
    ]) {
      expect(combined).toContain(helper);
    }
    expect(rendererSource).not.toContain('localStorage');
    expect(rendererSource).not.toContain('sessionStorage');
    const submit = functionBody(rendererSource, 'submitPendingQuestionnaire');
    expect(submit).toContain('questionnaireDrafts.delete(pending.id)');
    const dismiss = functionBody(rendererSource, 'dismissPendingQuestionnaire');
    expect(dismiss).toContain('questionnaireDrafts.delete(pending.id)');
  });

  it('derives questions count from history plus pending and keeps selection without stealing focus', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('buildQuestionnaireEntries(');
    expect(sync).toContain('pendingQuestionnaire');
    expect(sync).toContain('questionnaireEntries.length');
    const renderPane = functionBody(rendererSource, 'renderQuestionsPaneForFocused');
    expect(renderPane).toContain('buildQuestionnaireEntries(');
    expect(renderPane).toContain('updateQuestionnaireSelection(');
    expect(renderPane).toContain('selectedQuestionnairePendingId');
    expect(renderPane).toContain('render(false)');
    expect(renderPane).toContain('questionnaireDrafts.set(entry.id, draft)');
    expect(renderPane).toContain('renderQuestionsPane(questionsPane');
    expect(renderPane).toContain('updateFeedbackSections(');
    expect(renderPane).toContain('buildFeedbackSections(');
    expect(renderPane).toContain('toggleFeedbackSection(');
    expect(renderPane).toContain('feedbackSectionsSessionId');
    expect(renderPane).toContain('sections,');
  });

  it('submits and dismisses only after an accepted boolean, then returns to Terminal', () => {
    const submit = functionBody(rendererSource, 'submitPendingQuestionnaire');
    expect(submit).toContain('draftSubmission(draft)');
    expect(submit).toContain('window.pocockpit.submitQuestionnaire(');
    expect(submit).toContain('submission.answers');
    expect(submit).toContain('submission.remarks');
    expect(submit).toContain('if (!accepted)');
    expect(submit).toContain("showToast('Questionnaire submitted')");
    expect(submit).toContain("activeMainTab = 'terminal'");
    expect(submit).toContain('render(true)');
    const submitReject = submit.indexOf('if (!accepted)');
    expect(submitReject).toBeGreaterThan(-1);
    expect(submit.indexOf('questionnaireDrafts.delete(pending.id)')).toBeGreaterThan(submitReject);
    expect(submit.indexOf("showToast('Questionnaire submitted')")).toBeGreaterThan(submitReject);
    expect(submit.indexOf('render(true)')).toBeGreaterThan(submitReject);

    const dismiss = functionBody(rendererSource, 'dismissPendingQuestionnaire');
    expect(dismiss).toContain('window.pocockpit.dismissQuestionnaire(sessionId, pending.id)');
    expect(dismiss).toContain('if (!accepted)');
    expect(dismiss).toContain('questionnaireDrafts.delete(pending.id)');
    expect(dismiss).toContain("showToast('Questionnaire dismissed')");
    expect(dismiss).toContain("activeMainTab = 'terminal'");
    expect(dismiss).toContain('render(true)');
    const dismissReject = dismiss.indexOf('if (!accepted)');
    expect(dismissReject).toBeGreaterThan(-1);
    expect(dismiss.indexOf('render(true)')).toBeGreaterThan(dismissReject);
  });

  it('allows submitting blank answers and remarks after trimming', () => {
    const draft: QuestionnaireDraft = { answers: ['   ', ''], remarks: '  ' };
    expect(draftSubmission(draft)).toEqual({ answers: ['', ''], remarks: '' });
    expect(preloadSource).toContain('parseQuestionnaireSubmitRequest');
    expect(requestBodyOfSubmit()).toContain('submission.answers');
  });

  function requestBodyOfSubmit(): string {
    return functionBody(rendererSource, 'submitPendingQuestionnaire');
  }
});

describe('Terminal waiting notice and blocked input', () => {
  it('ships the exact waiting copy, Open Feedback button and paused input in the HTML', () => {
    expect(html).toContain('id="terminal-waiting"');
    expect(html).toContain('id="terminal-waiting-text"');
    expect(html).toContain('id="open-questions"');
    expect(html).toContain('Open Feedback');
    expect(html).toContain(
      'placeholder="Terminal input paused while the Questionnaire is pending"',
    );
    expect(html).toContain('aria-label="Terminal input paused while the Questionnaire is pending"');
    expect(html).toContain('Submit or dismiss the Questionnaire to resume terminal input.');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('readonly');
  });

  it('shows the waiting notice only on the Terminal tab and opens Feedback from it', () => {
    const syncWaiting = functionBody(rendererSource, 'syncTerminalWaiting');
    expect(syncWaiting).toContain('terminalWaiting.hidden = false');
    expect(syncWaiting).toContain('Waiting for your answers — ');
    expect(syncWaiting).toContain('questions pending in the Feedback Tab.');
    expect(syncWaiting).toContain('pending.questions.length');
    const hideWaiting = functionBody(rendererSource, 'hideTerminalWaiting');
    expect(hideWaiting).toContain('terminalWaiting.hidden = true');
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('syncTerminalWaiting(');
    expect(sync).toContain('hideTerminalWaiting();');
    const selectPending = functionBody(
      rendererSource,
      'selectPendingQuestionnaireForFocusedSession',
    );
    expect(selectPending).toContain('pendingQuestionnaire');
    expect(selectPending).toContain('selectedQuestionnaireId = pending.id');
    expect(selectPending).toContain('selectedQuestionnairePendingId = pending.id');
    expect(rendererSource).toMatch(
      /openQuestionsButton\.addEventListener\('click', \(\) => \{\s*selectPendingQuestionnaireForFocusedSession\(\);\s*switchMainTab\('questions'\);\s*render\(\);\s*\}\);/u,
    );
    for (const source of [rendererSource, questionsSource, html]) {
      expect(source).not.toContain('No pending Questionnaire — the terminal is ready for input.');
    }
  });

  it('blocks terminal.onData, context-menu paste, Ctrl+Shift+V and Shift+Enter while pending', () => {
    const terminalView = functionBody(rendererSource, 'createTerminalView');
    const onData =
      /terminal\.onData\(\(data\) => \{([\s\S]*?)\n {2}\}\)/u.exec(terminalView)?.[1] ?? '';
    expect(onData).toContain('sessionHasPendingQuestionnaire(sessionId)');
    expect(onData.indexOf('sessionHasPendingQuestionnaire(sessionId)')).toBeLessThan(
      onData.indexOf('sendTerminalInput(sessionId, data)'),
    );

    const contextMenu =
      /container\.addEventListener\('contextmenu', \(event\) => \{([\s\S]*?)\n {2}\}\)/u.exec(
        terminalView,
      )?.[1] ?? '';
    expect(contextMenu).toContain('event.preventDefault();');
    expect(contextMenu).toContain('sessionHasPendingQuestionnaire(sessionId)');
    expect(contextMenu.indexOf('sessionHasPendingQuestionnaire(sessionId)')).toBeLessThan(
      contextMenu.indexOf('pasteClipboard('),
    );

    const paste = functionBody(rendererSource, 'pasteClipboard');
    expect(paste).toContain('sessionHasPendingQuestionnaire(sessionId)');
    expect(rendererSource).toContain(
      'else if (!sessionHasPendingQuestionnaire(terminalView.sessionId)) {',
    );
    expect(rendererSource).toContain('copySelection(terminalView.terminal);');

    const shiftStart = rendererSource.indexOf('const shiftEnter =');
    const shiftEnd = rendererSource.indexOf(
      'window.pocockpit.sendTerminalInput(sessionId, SHIFT_ENTER_SEQUENCE);',
    );
    expect(shiftStart).toBeGreaterThanOrEqual(0);
    expect(shiftEnd).toBeGreaterThan(shiftStart);
    const shiftBlock = rendererSource.slice(shiftStart, shiftEnd);
    expect(shiftBlock).toContain('event.preventDefault();');
    expect(shiftBlock).toContain('sessionHasPendingQuestionnaire(sessionId)');
  });

  it('scopes blocking to the pending Session so other Sessions stay usable', () => {
    const helper = functionBody(rendererSource, 'sessionHasPendingQuestionnaire');
    expect(helper).toContain('catalog.sessions.find');
    expect(helper).toContain('entry.id === sessionId');
    expect(helper).toContain('pendingQuestionnaire !== undefined');
  });
});

describe('Sidebar waiting indicator and styles', () => {
  it('marks a pending Questionnaire with the single amber waiting dot instead of a trailing marker', () => {
    expect(sidebarSource).toContain('session.pendingQuestionnaire !== undefined');
    expect(sidebarSource).toContain("return 'waiting';");
    expect(sidebarSource).toContain("return 'Waiting for your answer';");
    const rowStart = rendererSource.indexOf('function renderSessionRow(');
    const row = rendererSource.slice(
      rowStart,
      rendererSource.indexOf('function renderArchivedSection('),
    );
    expect(row).toContain('sessionAttentionDotClass(attention)');
    expect(row).toContain('main.append(glyph, body)');
    expect(row).not.toContain('row-pending-questionnaire');
    expect(row).not.toContain('Pending Questionnaire');

    expect(styleSource).not.toContain('.row-pending-questionnaire');
    expect(styleSource).not.toContain('.rail-pending-questionnaire');
    const rowBlock = /\.waiting-dot\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(rowBlock).toMatch(/width:\s*7px/u);
    expect(rowBlock).toMatch(/height:\s*7px/u);
    expect(rowBlock).toMatch(/border-radius:\s*50%/u);
    expect(rowBlock).toMatch(/background:\s*var\(--amber\)/u);
    expect(rowBlock).not.toContain('animation');
    const railBlock = /\.rail-waiting\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(railBlock).toMatch(/background:\s*var\(--amber\)/u);
    expect(railBlock).not.toContain('animation');
  });

  it('styles the Feedback split pane, rows, status pills, form, waiting bar and pending count', () => {
    for (const selector of [
      '.questions-pane',
      '.feedback-sections',
      '.feedback-section',
      '.feedback-section-head',
      '.feedback-section-title',
      '.feedback-section-count',
      '.feedback-section-body',
      '.questions-split',
      '.questions-rail',
      '.questionnaire-row',
      '.questionnaire-status',
      '.questionnaire-status.pending',
      '.questionnaire-status.answered',
      '.questionnaire-status.stale',
      '.questionnaire-status.dismissed',
      '.questionnaire-detail-footer',
      '.questionnaire-recommendation',
      '.questionnaire-answer-input',
      '.questions-empty',
      '.terminal-waiting',
      '.term-wait',
      '.term-paused',
      '.term-hint',
      '.tab-count.pending',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const pendingCount = /\.tab-count\.pending\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(pendingCount).toContain('border-color: var(--accent)');
    expect(pendingCount).toContain('color: var(--accent)');
    expect(pendingCount).toContain('background:');
  });
});
