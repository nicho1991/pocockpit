import type { QuestionnaireEntry } from './questionnaire-model';

export const FEEDBACK_COPY = {
  tabLabel: 'Feedback',
  questionnairesSection: 'Questionnaires',
  retrosSection: 'Retros',
  retrosEmptyTitle: 'No Retros yet.',
  retrosEmptyBody:
    'When the agent raises a Retro for this Session, it will show up here — pending first, resolved ones listed under it.',
} as const;

export type FeedbackSectionId = 'questionnaires' | 'retros';

export interface FeedbackSectionSummary {
  readonly id: FeedbackSectionId;
  readonly label: string;
  readonly count: number;
  readonly pending: boolean;
  readonly expanded: boolean;
}

interface FeedbackPendingSection {
  readonly id: FeedbackSectionId;
  readonly itemId: string;
}

export interface FeedbackSectionsState {
  readonly expanded: readonly FeedbackSectionId[];
  readonly pendingSection: FeedbackPendingSection | null;
}

export const INITIAL_FEEDBACK_SECTIONS_STATE: FeedbackSectionsState = {
  expanded: [],
  pendingSection: null,
};

interface FeedbackSectionInput {
  readonly questionnaireEntries: readonly QuestionnaireEntry[];
  readonly retroCount?: number;
  readonly pendingRetroId?: string | null;
}

function pendingSectionOf(input: FeedbackSectionInput): FeedbackPendingSection | null {
  const pendingQuestionnaire = input.questionnaireEntries.find((entry) => entry.kind === 'pending');
  if (pendingQuestionnaire !== undefined) {
    return { id: 'questionnaires', itemId: pendingQuestionnaire.id };
  }
  const pendingRetroId = input.pendingRetroId ?? null;
  if (pendingRetroId !== null) {
    return { id: 'retros', itemId: pendingRetroId };
  }
  return null;
}

export function updateFeedbackSections(
  input: FeedbackSectionInput,
  previous: FeedbackSectionsState,
): FeedbackSectionsState {
  const pendingSection = pendingSectionOf(input);
  if (pendingSection === null) {
    return { expanded: previous.expanded, pendingSection: null };
  }
  const unchanged =
    previous.pendingSection?.id === pendingSection.id &&
    previous.pendingSection.itemId === pendingSection.itemId;
  if (unchanged) {
    return { expanded: previous.expanded, pendingSection };
  }
  return { expanded: [pendingSection.id], pendingSection };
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

export function buildFeedbackSections(
  input: FeedbackSectionInput,
  state: FeedbackSectionsState,
): FeedbackSectionSummary[] {
  const pendingSection = pendingSectionOf(input);
  return [
    {
      id: 'questionnaires',
      label: FEEDBACK_COPY.questionnairesSection,
      count: input.questionnaireEntries.length,
      pending: pendingSection?.id === 'questionnaires',
      expanded: state.expanded.includes('questionnaires'),
    },
    {
      id: 'retros',
      label: FEEDBACK_COPY.retrosSection,
      count: input.retroCount ?? 0,
      pending: pendingSection?.id === 'retros',
      expanded: state.expanded.includes('retros'),
    },
  ];
}
