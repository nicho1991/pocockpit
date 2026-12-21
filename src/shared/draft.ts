import { normalizeOptionalProjectPath, normalizeProjectPath } from './project';
import type { ProjectIdentity } from './project';

export interface DraftState {
  readonly directory: string | null;
  readonly prompt: string;
}

export const EMPTY_DRAFT: DraftState = { directory: null, prompt: '' };

export type DraftProjectChoice = ProjectIdentity;

export interface DraftQuickPick extends ProjectIdentity {
  readonly selected: boolean;
}

export interface DraftProjectOption extends ProjectIdentity {
  readonly selected?: boolean;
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
  return normalizeOptionalProjectPath(value);
}

export function openDraft(current: DraftState | null): DraftState {
  return current ?? EMPTY_DRAFT;
}

export function defaultDraftDirectory(
  selectedProject: string | null,
  projects: readonly DraftProjectOption[],
): string | null {
  if (selectedProject !== null) {
    const normalized = normalizeDraftDirectory(selectedProject);
    if (normalized === null) {
      return null;
    }
    return projects.some((project) => normalizeProjectPath(project.path) === normalized)
      ? normalized
      : null;
  }
  const sidebarSelection = projects.find((project) => project.selected === true);
  return sidebarSelection === undefined ? null : normalizeDraftDirectory(sidebarSelection.path);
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
    directoryLabel: directory ?? 'No Project selected',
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
