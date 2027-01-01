import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  FEEDBACK_COPY,
  INITIAL_FEEDBACK_SECTIONS_STATE,
  INITIAL_FEEDBACK_SELECTION_STATE,
  buildFeedbackSections,
  initialFeedbackSections,
  openFeedbackSection,
  resolveFeedbackSelection,
  selectFeedbackEntry,
  toggleFeedbackSection,
  updateFeedbackSections,
  updateFeedbackSelection,
} from '../src/renderer/feedback-model';
import { buildQuestionnaireEntries } from '../src/renderer/questionnaire-model';
import { buildRetroEntries } from '../src/renderer/retro-model';
import type { PendingQuestionnaire, QuestionnaireRecord } from '../src/shared/questionnaire';
import type { PendingRetro, RetroRecord } from '../src/shared/retro';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const questionsSource = readFileSync(path.join(root, 'src/renderer/questions.ts'), 'utf8');
const extensionSource = readFileSync(
  path.join(root, 'src/main/questionnaire-extension.ts'),
  'utf8',
);

const PENDING: PendingQuestionnaire = {
  id: 'q-pending',
  context: 'Agent note',
  createdAt: '2025-01-04T00:00:00.000Z',
  questions: [{ prompt: 'Which tab?' }, { prompt: 'Which copy?' }],
};

const ANSWERED: QuestionnaireRecord = {
  id: 'q-answered',
  status: 'Answered',
  questions: [
    { prompt: 'First prompt?', answer: 'First answer' },
    { prompt: 'Second prompt?', answer: 'Second answer' },
  ],
  createdAt: '2025-01-01T00:00:00.000Z',
  resolvedAt: '2025-01-02T00:00:00.000Z',
};

const PENDING_RETRO: PendingRetro = {
  id: 'r-pending',
  createdAt: '2025-01-04T00:00:00.000Z',
  items: [{ title: 'Tighten the seam', finding: 'Evidence.' }],
};

const DISMISSED_RETRO: RetroRecord = {
  id: 'r-dismissed',
  status: 'Dismissed',
  items: [{ title: 'Old item', finding: 'Old finding.' }],
  createdAt: '2025-01-01T00:00:00.000Z',
  resolvedAt: '2025-01-02T00:00:00.000Z',
};

describe('Feedback Tab copy', () => {
  it('keeps the settled Feedback, Questionnaires, Retros and empty-state copy', () => {
    expect(FEEDBACK_COPY.tabLabel).toBe('Feedback');
    expect(FEEDBACK_COPY.railLabel).toBe('Feedback');
    expect(FEEDBACK_COPY.questionnairesSection).toBe('Questionnaires');
    expect(FEEDBACK_COPY.retrosSection).toBe('Retros');
    expect(FEEDBACK_COPY.emptyDetail).toBe(
      'No Questionnaires or Retros yet — when the agent asks questions or runs a retro, they appear here.',
    );
    expect(FEEDBACK_COPY.emptyDetail).not.toContain('Questions');
  });
});

describe('Feedback Tab rename', () => {
  it('shows no visible Questions tab label, tooltip or waiting button', () => {
    expect(html).toContain('Feedback <span id="questionnaire-count"');
    expect(html).toContain('Open Feedback');
    expect(html).toContain('aria-label="Feedback"');
    expect(html).not.toMatch(/>\s*Questions\s*</u);
    expect(html).not.toContain('Open Questions');
    expect(html).not.toContain('Questions tab');
    expect(rendererSource).toContain('questions pending in the Feedback Tab.');
    expect(rendererSource).not.toContain('Questions tab');
    expect(questionsSource).not.toContain('Questions tab');
    expect(extensionSource).toContain('Feedback Tab');
    expect(extensionSource).not.toContain('Questions tab');
  });
});

describe('Feedback foldable sections', () => {
  it('opens the selected history section on load and nothing when there are no entries', () => {
    const historyInput = { questionnaireEntries: buildQuestionnaireEntries(null, [ANSWERED]) };
    const historyState = initialFeedbackSections(historyInput, {
      section: 'questionnaires',
      id: 'q-answered',
    });
    expect(buildFeedbackSections(historyInput, historyState)).toEqual([
      {
        id: 'questionnaires',
        label: 'Questionnaires',
        count: 1,
        pending: false,
        expanded: true,
      },
      { id: 'retros', label: 'Retros', count: 0, pending: false, expanded: false },
    ]);

    const retrosSelected = initialFeedbackSections(historyInput, {
      section: 'retros',
      id: 'r-dismissed',
    });
    expect(retrosSelected.expanded).toEqual(['retros']);

    const collapsed = toggleFeedbackSection(historyState, 'questionnaires');
    expect(updateFeedbackSections(historyInput, collapsed)).toEqual(collapsed);

    const emptyState = initialFeedbackSections({ questionnaireEntries: [] }, null);
    expect(emptyState.expanded).toEqual([]);
  });

  it('opens the pending section(s) on load before the selected entry section', () => {
    const input = { questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]) };
    const state = initialFeedbackSections(input, { section: 'questionnaires', id: 'q-pending' });
    const sections = buildFeedbackSections(input, state);

    expect(
      sections.map((section) => [section.id, section.count, section.pending, section.expanded]),
    ).toEqual([
      ['questionnaires', 2, true, true],
      ['retros', 0, false, false],
    ]);

    const bothPending = {
      questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]),
      retroCount: 2,
      pendingRetroId: 'r-pending',
    };
    expect(initialFeedbackSections(bothPending, null).expanded).toEqual([
      'questionnaires',
      'retros',
    ]);
  });

  it('auto-expands the pending Questionnaires section and leaves Retros collapsed with count 0', () => {
    const input = { questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]) };
    const state = updateFeedbackSections(input, INITIAL_FEEDBACK_SECTIONS_STATE);
    const sections = buildFeedbackSections(input, state);

    expect(
      sections.map((section) => [section.id, section.count, section.pending, section.expanded]),
    ).toEqual([
      ['questionnaires', 2, true, true],
      ['retros', 0, false, false],
    ]);
  });

  it('auto-expands a pending Retros section and keeps Questionnaires collapsed', () => {
    const input = {
      questionnaireEntries: buildQuestionnaireEntries(null, [ANSWERED]),
      retroCount: 1,
      pendingRetroId: 'r-pending',
    };
    const state = updateFeedbackSections(input, INITIAL_FEEDBACK_SECTIONS_STATE);
    const sections = buildFeedbackSections(input, state);

    expect(
      sections.map((section) => [section.id, section.count, section.pending, section.expanded]),
    ).toEqual([
      ['questionnaires', 1, false, false],
      ['retros', 1, true, true],
    ]);
  });

  it('auto-expands every section holding a newly pending item while preserving manual folds', () => {
    const bothPending = {
      questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]),
      retroCount: 2,
      pendingRetroId: 'r-pending',
    };
    const expandedBoth = updateFeedbackSections(bothPending, INITIAL_FEEDBACK_SECTIONS_STATE);
    expect(buildFeedbackSections(bothPending, expandedBoth).map((s) => s.expanded)).toEqual([
      true,
      true,
    ]);

    const retrosClosed = toggleFeedbackSection(expandedBoth, 'retros');
    expect(buildFeedbackSections(bothPending, retrosClosed).map((s) => s.expanded)).toEqual([
      true,
      false,
    ]);
    expect(updateFeedbackSections(bothPending, retrosClosed)).toEqual(retrosClosed);

    const reopened = openFeedbackSection(retrosClosed, 'retros');
    expect(buildFeedbackSections(bothPending, reopened).map((s) => s.expanded)).toEqual([
      true,
      true,
    ]);
    expect(openFeedbackSection(reopened, 'retros')).toBe(reopened);
  });

  it('toggles a section foldable and keeps manual folds while the pending item is unchanged', () => {
    const input = { questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]) };
    const expanded = updateFeedbackSections(input, INITIAL_FEEDBACK_SECTIONS_STATE);

    const withRetrosOpen = toggleFeedbackSection(expanded, 'retros');
    expect(buildFeedbackSections(input, withRetrosOpen).map((section) => section.expanded)).toEqual(
      [true, true],
    );
    expect(updateFeedbackSections(input, withRetrosOpen)).toEqual(withRetrosOpen);

    const withQuestionnairesClosed = toggleFeedbackSection(withRetrosOpen, 'questionnaires');
    expect(
      buildFeedbackSections(input, withQuestionnairesClosed).map((section) => section.expanded),
    ).toEqual([false, true]);
    expect(updateFeedbackSections(input, withQuestionnairesClosed)).toEqual(
      withQuestionnairesClosed,
    );
  });

  it('re-expands the pending section when a new pending item arrives', () => {
    const first = { questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]) };
    const collapsed = toggleFeedbackSection(
      updateFeedbackSections(first, INITIAL_FEEDBACK_SECTIONS_STATE),
      'questionnaires',
    );
    expect(buildFeedbackSections(first, collapsed)[0]?.expanded).toBe(false);

    const nextPending: PendingQuestionnaire = { ...PENDING, id: 'q-next' };
    const next = { questionnaireEntries: buildQuestionnaireEntries(nextPending, [ANSWERED]) };
    const state = updateFeedbackSections(next, collapsed);
    expect(buildFeedbackSections(next, state).map((section) => section.expanded)).toEqual([
      true,
      false,
    ]);
  });

  it('clears the pending marker once the pending item resolves', () => {
    const pendingInput = { questionnaireEntries: buildQuestionnaireEntries(PENDING, [ANSWERED]) };
    const pendingState = updateFeedbackSections(pendingInput, INITIAL_FEEDBACK_SECTIONS_STATE);
    expect(buildFeedbackSections(pendingInput, pendingState)[0]?.pending).toBe(true);

    const resolvedInput = { questionnaireEntries: buildQuestionnaireEntries(null, [ANSWERED]) };
    const resolvedState = updateFeedbackSections(resolvedInput, pendingState);
    expect(resolvedState.pendingIds.questionnaires).toBeNull();
    expect(buildFeedbackSections(resolvedInput, resolvedState)[0]?.pending).toBe(false);
  });
});

describe('Shared Feedback selection', () => {
  const lists = {
    questionnaires: (
      pending: PendingQuestionnaire | null,
      records: readonly QuestionnaireRecord[],
    ) => buildQuestionnaireEntries(pending, records),
    retros: (pending: PendingRetro | null, records: readonly RetroRecord[]) =>
      buildRetroEntries(pending, records),
  };

  it('defaults to a pending entry if any, else the first entry across both sections', () => {
    const entries = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: lists.retros(PENDING_RETRO, [DISMISSED_RETRO]),
    };
    expect(resolveFeedbackSelection(entries, null)).toEqual({
      section: 'questionnaires',
      id: 'q-pending',
    });

    const retroOnlyPending = {
      questionnaires: lists.questionnaires(null, [ANSWERED]),
      retros: lists.retros(PENDING_RETRO, [DISMISSED_RETRO]),
    };
    expect(resolveFeedbackSelection(retroOnlyPending, null)).toEqual({
      section: 'retros',
      id: 'r-pending',
    });

    const historyOnly = {
      questionnaires: lists.questionnaires(null, [ANSWERED]),
      retros: lists.retros(null, [DISMISSED_RETRO]),
    };
    expect(resolveFeedbackSelection(historyOnly, null)).toEqual({
      section: 'questionnaires',
      id: 'q-answered',
    });

    const retrosOnly = {
      questionnaires: lists.questionnaires(null, []),
      retros: lists.retros(null, [DISMISSED_RETRO]),
    };
    expect(resolveFeedbackSelection(retrosOnly, null)).toEqual({
      section: 'retros',
      id: 'r-dismissed',
    });

    expect(resolveFeedbackSelection({ questionnaires: [], retros: [] }, null)).toBeNull();
  });

  it('keeps a clicked entry selected across sections while the pending items are unchanged', () => {
    const entries = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: lists.retros(PENDING_RETRO, [DISMISSED_RETRO]),
    };
    const initial = updateFeedbackSelection(entries, INITIAL_FEEDBACK_SELECTION_STATE);
    expect(initial.selected).toEqual({ section: 'questionnaires', id: 'q-pending' });

    const clickedRetro = selectFeedbackEntry(initial, { section: 'retros', id: 'r-dismissed' });
    expect(updateFeedbackSelection(entries, clickedRetro).selected).toEqual({
      section: 'retros',
      id: 'r-dismissed',
    });
    expect(resolveFeedbackSelection(entries, clickedRetro.selected)).toEqual({
      section: 'retros',
      id: 'r-dismissed',
    });
  });

  it('selects a newly pending Questionnaire or Retro and falls back when a pending entry resolves', () => {
    const history = {
      questionnaires: lists.questionnaires(null, [ANSWERED]),
      retros: lists.retros(null, [DISMISSED_RETRO]),
    };
    const historySelection = updateFeedbackSelection(history, INITIAL_FEEDBACK_SELECTION_STATE);
    expect(historySelection.selected).toEqual({ section: 'questionnaires', id: 'q-answered' });

    const withPendingRetro = {
      questionnaires: history.questionnaires,
      retros: lists.retros(PENDING_RETRO, [DISMISSED_RETRO]),
    };
    const retroSelection = updateFeedbackSelection(withPendingRetro, historySelection);
    expect(retroSelection.selected).toEqual({ section: 'retros', id: 'r-pending' });

    const withPendingQuestionnaire = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: withPendingRetro.retros,
    };
    const questionnaireSelection = updateFeedbackSelection(
      withPendingQuestionnaire,
      retroSelection,
    );
    expect(questionnaireSelection.selected).toEqual({
      section: 'questionnaires',
      id: 'q-pending',
    });

    const resolved = updateFeedbackSelection(withPendingRetro, questionnaireSelection);
    expect(resolved.selected).toEqual({ section: 'retros', id: 'r-pending' });

    const questionnaireOnly = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: [],
    };
    const pendingQuestionnaireSelected = updateFeedbackSelection(
      questionnaireOnly,
      INITIAL_FEEDBACK_SELECTION_STATE,
    );
    expect(
      updateFeedbackSelection(
        { questionnaires: lists.questionnaires(null, [ANSWERED]), retros: [] },
        pendingQuestionnaireSelected,
      ).selected,
    ).toEqual({ section: 'questionnaires', id: 'q-answered' });
  });

  it('lets a second pending id replacing the first in the same section claim selection', () => {
    const first = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: [],
    };
    const firstSelection = updateFeedbackSelection(first, INITIAL_FEEDBACK_SELECTION_STATE);
    expect(firstSelection.selected).toEqual({ section: 'questionnaires', id: 'q-pending' });

    const replaced = {
      questionnaires: lists.questionnaires({ ...PENDING, id: 'q-next' }, [ANSWERED]),
      retros: [],
    };
    expect(updateFeedbackSelection(replaced, firstSelection).selected).toEqual({
      section: 'questionnaires',
      id: 'q-next',
    });
  });

  it('falls back to a pending entry when the selected id is unknown', () => {
    const entries = {
      questionnaires: lists.questionnaires(PENDING, [ANSWERED]),
      retros: lists.retros(PENDING_RETRO, [DISMISSED_RETRO]),
    };
    const unknownSelection = {
      ...INITIAL_FEEDBACK_SELECTION_STATE,
      selected: { section: 'questionnaires' as const, id: 'q-missing' },
    };
    expect(updateFeedbackSelection(entries, unknownSelection).selected).toEqual({
      section: 'questionnaires',
      id: 'q-pending',
    });
  });
});
