export const FEEDBACK_COPY = {
  tabLabel: 'Feedback',
  railLabel: 'Feedback',
  questionnairesSection: 'Questionnaires',
  retrosSection: 'Retros',
  emptyDetail:
    'No Questionnaires or Retros yet — when the agent asks questions or runs a retro, they appear here.',
} as const;

export type FeedbackSectionId = 'questionnaires' | 'retros';

export interface FeedbackSectionSummary {
  readonly id: FeedbackSectionId;
  readonly label: string;
  readonly count: number;
  readonly pending: boolean;
  readonly expanded: boolean;
}

export interface FeedbackPendingIds {
  readonly questionnaires: string | null;
  readonly retros: string | null;
}

interface FeedbackPendingSection {
  readonly id: FeedbackSectionId;
  readonly itemId: string;
}

export interface FeedbackSectionsState {
  readonly expanded: readonly FeedbackSectionId[];
  readonly pendingSection: FeedbackPendingSection | null;
  readonly pendingIds: FeedbackPendingIds;
}

export const INITIAL_FEEDBACK_SECTIONS_STATE: FeedbackSectionsState = {
  expanded: [],
  pendingSection: null,
  pendingIds: { questionnaires: null, retros: null },
};

export interface FeedbackEntry {
  readonly id: string;
  readonly kind: 'pending' | 'history';
}

export interface FeedbackEntries {
  readonly questionnaires: readonly FeedbackEntry[];
  readonly retros: readonly FeedbackEntry[];
}

export interface FeedbackSelectionRef {
  readonly section: FeedbackSectionId;
  readonly id: string;
}

export interface FeedbackSelectionState {
  readonly selected: FeedbackSelectionRef | null;
  readonly pendingIds: FeedbackPendingIds;
}

export const INITIAL_FEEDBACK_SELECTION_STATE: FeedbackSelectionState = {
  selected: null,
  pendingIds: { questionnaires: null, retros: null },
};

interface FeedbackSectionInput {
  readonly questionnaireEntries: readonly FeedbackEntry[];
  readonly retroCount?: number;
  readonly pendingRetroId?: string | null;
}

function pendingIdsOf(input: FeedbackSectionInput): FeedbackPendingIds {
  const pendingQuestionnaire = input.questionnaireEntries.find((entry) => entry.kind === 'pending');
  return {
    questionnaires: pendingQuestionnaire?.id ?? null,
    retros: input.pendingRetroId ?? null,
  };
}

function pendingSectionOf(input: FeedbackSectionInput): FeedbackPendingSection | null {
  const pendingIds = pendingIdsOf(input);
  if (pendingIds.questionnaires !== null) {
    return { id: 'questionnaires', itemId: pendingIds.questionnaires };
  }
  if (pendingIds.retros !== null) {
    return { id: 'retros', itemId: pendingIds.retros };
  }
  return null;
}

export function updateFeedbackSections(
  input: FeedbackSectionInput,
  previous: FeedbackSectionsState,
): FeedbackSectionsState {
  const pendingIds = pendingIdsOf(input);
  const pendingSection = pendingSectionOf(input);
  let expanded = previous.expanded;
  if (
    pendingIds.questionnaires !== null &&
    pendingIds.questionnaires !== previous.pendingIds.questionnaires &&
    !expanded.includes('questionnaires')
  ) {
    expanded = [...expanded, 'questionnaires'];
  }
  if (
    pendingIds.retros !== null &&
    pendingIds.retros !== previous.pendingIds.retros &&
    !expanded.includes('retros')
  ) {
    expanded = [...expanded, 'retros'];
  }
  return { expanded, pendingSection, pendingIds };
}

export function toggleFeedbackSection(
  state: FeedbackSectionsState,
  id: FeedbackSectionId,
): FeedbackSectionsState {
  const expanded = state.expanded.includes(id)
    ? state.expanded.filter((section) => section !== id)
    : [...state.expanded, id];
  return { ...state, expanded };
}

export function openFeedbackSection(
  state: FeedbackSectionsState,
  id: FeedbackSectionId,
): FeedbackSectionsState {
  if (state.expanded.includes(id)) {
    return state;
  }
  return { ...state, expanded: [...state.expanded, id] };
}

export function buildFeedbackSections(
  input: FeedbackSectionInput,
  state: FeedbackSectionsState,
): FeedbackSectionSummary[] {
  const pendingIds = pendingIdsOf(input);
  return [
    {
      id: 'questionnaires',
      label: FEEDBACK_COPY.questionnairesSection,
      count: input.questionnaireEntries.length,
      pending: pendingIds.questionnaires !== null,
      expanded: state.expanded.includes('questionnaires'),
    },
    {
      id: 'retros',
      label: FEEDBACK_COPY.retrosSection,
      count: input.retroCount ?? 0,
      pending: pendingIds.retros !== null,
      expanded: state.expanded.includes('retros'),
    },
  ];
}

function sectionEntries(
  entries: FeedbackEntries,
  section: FeedbackSectionId,
): readonly FeedbackEntry[] {
  return section === 'questionnaires' ? entries.questionnaires : entries.retros;
}

function containsSelection(entries: FeedbackEntries, selected: FeedbackSelectionRef): boolean {
  return sectionEntries(entries, selected.section).some((entry) => entry.id === selected.id);
}

export function resolveFeedbackSelection(
  entries: FeedbackEntries,
  selected: FeedbackSelectionRef | null,
): FeedbackSelectionRef | null {
  if (selected !== null && containsSelection(entries, selected)) {
    return selected;
  }
  const pendingQuestionnaire = entries.questionnaires.find((entry) => entry.kind === 'pending');
  if (pendingQuestionnaire !== undefined) {
    return { section: 'questionnaires', id: pendingQuestionnaire.id };
  }
  const pendingRetro = entries.retros.find((entry) => entry.kind === 'pending');
  if (pendingRetro !== undefined) {
    return { section: 'retros', id: pendingRetro.id };
  }
  const firstQuestionnaire = entries.questionnaires[0];
  if (firstQuestionnaire !== undefined) {
    return { section: 'questionnaires', id: firstQuestionnaire.id };
  }
  const firstRetro = entries.retros[0];
  if (firstRetro !== undefined) {
    return { section: 'retros', id: firstRetro.id };
  }
  return null;
}

function pendingSelectionFor(
  entries: FeedbackEntries,
  previous: FeedbackPendingIds,
): FeedbackSelectionRef | null {
  const pendingQuestionnaire = entries.questionnaires.find((entry) => entry.kind === 'pending');
  if (pendingQuestionnaire !== undefined && pendingQuestionnaire.id !== previous.questionnaires) {
    return { section: 'questionnaires', id: pendingQuestionnaire.id };
  }
  const pendingRetro = entries.retros.find((entry) => entry.kind === 'pending');
  if (pendingRetro !== undefined && pendingRetro.id !== previous.retros) {
    return { section: 'retros', id: pendingRetro.id };
  }
  return null;
}

export function updateFeedbackSelection(
  entries: FeedbackEntries,
  previous: FeedbackSelectionState,
): FeedbackSelectionState {
  const pendingIds: FeedbackPendingIds = {
    questionnaires: entries.questionnaires.find((entry) => entry.kind === 'pending')?.id ?? null,
    retros: entries.retros.find((entry) => entry.kind === 'pending')?.id ?? null,
  };
  const selected =
    pendingSelectionFor(entries, previous.pendingIds) ??
    resolveFeedbackSelection(entries, previous.selected);
  return { selected, pendingIds };
}

export function selectFeedbackEntry(
  state: FeedbackSelectionState,
  selected: FeedbackSelectionRef,
): FeedbackSelectionState {
  return { ...state, selected };
}
