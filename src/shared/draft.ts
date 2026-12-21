export interface DraftState {
  readonly directory: string | null;
  readonly prompt: string;
}

export const EMPTY_DRAFT: DraftState = { directory: null, prompt: '' };

export interface DraftProjectChoice {
  readonly path: string;
  readonly name: string;
  readonly initial: string;
}

export interface DraftQuickPick {
  readonly path: string;
  readonly name: string;
  readonly initial: string;
  readonly selected: boolean;
}

export interface DraftProjection {
  readonly directory: string | null;
  readonly directoryLabel: string;
  readonly chosen: boolean;
  readonly prompt: string;
  readonly canSend: boolean;
  readonly confirmOnDiscard: boolean;
  readonly quickPicks: readonly DraftQuickPick[];
}

export function normalizeDraftDirectory(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const collapsed = value.trim().replace(/\/+/gu, '/');
  if (collapsed.length === 0) {
    return null;
  }
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed;
}

export function openDraft(current: DraftState | null): DraftState {
  return current ?? EMPTY_DRAFT;
}

export function setDraftDirectory(draft: DraftState, directory: string | null): DraftState {
  return { ...draft, directory: normalizeDraftDirectory(directory) };
}

export function setDraftPrompt(draft: DraftState, prompt: string): DraftState {
  return { ...draft, prompt };
}

export function canSendDraft(draft: DraftState): boolean {
  return normalizeDraftDirectory(draft.directory) !== null && draft.prompt.trim().length > 0;
}

export function isDraftEmpty(draft: DraftState): boolean {
  return normalizeDraftDirectory(draft.directory) === null && draft.prompt.trim().length === 0;
}

export function shouldConfirmDiscard(draft: DraftState): boolean {
  return !isDraftEmpty(draft);
}

export function projectDraft(
  draft: DraftState,
  projects: readonly DraftProjectChoice[],
): DraftProjection {
  const directory = normalizeDraftDirectory(draft.directory);
  return {
    directory,
    directoryLabel: directory ?? 'No folder selected',
    chosen: directory !== null,
    prompt: draft.prompt,
    canSend: canSendDraft(draft),
    confirmOnDiscard: shouldConfirmDiscard(draft),
    quickPicks: projects.map((project) => ({
      path: project.path,
      name: project.name,
      initial: project.initial,
      selected: project.path === directory,
    })),
  };
}
