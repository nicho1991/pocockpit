import { UNGROUPED_PROJECT_NAME } from './project';
import type { ProjectSummary } from './project';

export interface DraftState {
  readonly workingDirectory: string | null;
  readonly targetProjectId: string | null;
  readonly prompt: string;
}

export const EMPTY_DRAFT: DraftState = {
  workingDirectory: null,
  targetProjectId: null,
  prompt: '',
};

export interface DraftProjectOption {
  readonly id: string | null;
  readonly name: string;
  readonly ungrouped: boolean;
  readonly selected: boolean;
}

export interface DraftProjection {
  readonly workingDirectory: string | null;
  readonly workingDirectoryLabel: string;
  readonly chosen: boolean;
  readonly prompt: string;
  readonly canSend: boolean;
  readonly confirmOnDiscard: boolean;
  readonly targetProjectId: string | null;
  readonly targetLabel: string;
  readonly projectOptions: readonly DraftProjectOption[];
}

export function normalizeWorkingDirectory(value: string): string {
  const collapsed = value.trim().replace(/\/+/gu, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed;
}

export function normalizeOptionalWorkingDirectory(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const normalized = normalizeWorkingDirectory(value);
  return normalized.length === 0 ? null : normalized;
}

function normalizeTargetProjectId(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const normalized = value.trim();
  return normalized.length === 0 ? null : normalized;
}

export function openDraft(current: DraftState | null): DraftState {
  return current ?? EMPTY_DRAFT;
}

export function defaultDraftWorkingDirectory(lastWorkingDirectory: string | null): string | null {
  return normalizeOptionalWorkingDirectory(lastWorkingDirectory);
}

export function defaultDraftTargetProjectId(
  selectedProjectId: string | null,
  projects: readonly ProjectSummary[],
): string | null {
  if (selectedProjectId === null) {
    return null;
  }
  return projects.some((project) => project.id === selectedProjectId && !project.archived)
    ? selectedProjectId
    : null;
}

export function setDraftWorkingDirectory(draft: DraftState, value: string | null): DraftState {
  return { ...draft, workingDirectory: normalizeOptionalWorkingDirectory(value) };
}

export function setDraftTargetProject(draft: DraftState, value: string | null): DraftState {
  return { ...draft, targetProjectId: normalizeTargetProjectId(value) };
}

export function setDraftPrompt(draft: DraftState, prompt: string): DraftState {
  return { ...draft, prompt };
}

export function canSendDraft(draft: DraftState): boolean {
  return (
    normalizeOptionalWorkingDirectory(draft.workingDirectory) !== null &&
    draft.prompt.trim().length > 0
  );
}

export function isDraftEmpty(draft: DraftState): boolean {
  return (
    normalizeOptionalWorkingDirectory(draft.workingDirectory) === null &&
    draft.prompt.trim().length === 0
  );
}

export function shouldConfirmDiscard(draft: DraftState): boolean {
  return !isDraftEmpty(draft);
}

export function draftForNewSession(
  current: DraftState | null,
  targetProjectId: string | null,
  lastWorkingDirectory: string | null,
  projects: readonly ProjectSummary[],
): DraftState {
  const target = defaultDraftTargetProjectId(targetProjectId, projects);
  const fallbackWorkingDirectory = defaultDraftWorkingDirectory(lastWorkingDirectory);
  if (current === null) {
    return setDraftWorkingDirectory(
      setDraftTargetProject(openDraft(null), target),
      fallbackWorkingDirectory,
    );
  }
  const retargeted = setDraftTargetProject(current, target);
  if (retargeted.workingDirectory === null && fallbackWorkingDirectory !== null) {
    return setDraftWorkingDirectory(retargeted, fallbackWorkingDirectory);
  }
  return retargeted;
}

export function projectDraft(
  draft: DraftState,
  projects: readonly ProjectSummary[],
): DraftProjection {
  const workingDirectory = normalizeOptionalWorkingDirectory(draft.workingDirectory);
  const requestedTarget = normalizeTargetProjectId(draft.targetProjectId);
  const targetProject =
    requestedTarget === null
      ? undefined
      : projects.find((project) => project.id === requestedTarget && !project.archived);
  const targetProjectId = targetProject?.id ?? null;
  const targetLabel = targetProject?.name ?? UNGROUPED_PROJECT_NAME;
  return {
    workingDirectory,
    workingDirectoryLabel: workingDirectory ?? 'No Working Directory',
    chosen: workingDirectory !== null,
    prompt: draft.prompt,
    canSend: canSendDraft(draft),
    confirmOnDiscard: shouldConfirmDiscard(draft),
    targetProjectId,
    targetLabel,
    projectOptions: [
      ...projects
        .filter((project) => !project.archived)
        .map((project) => ({
          id: project.id,
          name: project.name,
          ungrouped: false,
          selected: project.id === targetProjectId,
        })),
      {
        id: null,
        name: UNGROUPED_PROJECT_NAME,
        ungrouped: true,
        selected: targetProjectId === null,
      },
    ],
  };
}
