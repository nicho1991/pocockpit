import type {
  CreateProjectDetailsRequest,
  CreateProjectFailureReason,
  ProjectDirectoryInspection,
} from '../shared/bridge';
import { PROJECT_CREATE_FAILED_ERROR, PROJECT_DIRECTORY_INVALID_ERROR } from '../shared/project';
import { validateProjectNameDraft } from './project-editor';

export const NEW_PROJECT_TITLE = 'New Project';
export const NEW_PROJECT_SUBTITLE = 'Create a Project from a local directory.';
export const NEW_PROJECT_CANCEL_LABEL = 'Cancel';
export const NEW_PROJECT_NAME_LABEL = 'Name';
export const NEW_PROJECT_NAME_PLACEHOLDER = 'e.g. Payout reconciliation';
export const NEW_PROJECT_DIRECTORY_LABEL = 'Directory';
export const NEW_PROJECT_CHOOSE_DIRECTORY_LABEL = 'Choose Directory…';
export const NEW_PROJECT_DIRECTORY_PLACEHOLDER = 'No directory chosen yet';
export const NEW_PROJECT_REPOS_EMPTY_HINT = 'Repos found: none';
export const NEW_PROJECT_BRANCH_LABEL = 'Branch';
export const NEW_PROJECT_REROLL_LABEL = '↻ Reroll';
export const NEW_PROJECT_BRANCH_HINT =
  'Same name in every repo this Project touches; created in each repo when work first starts.';
export const NEW_PROJECT_NOTE_LABEL = 'Note (optional)';
export const NEW_PROJECT_NOTE_PLACEHOLDER = 'Anything to remember about this Project…';
export const NEW_PROJECT_CREATE_LABEL = 'Create Project';
export const NEW_PROJECT_DIRECTORY_ERROR = PROJECT_DIRECTORY_INVALID_ERROR;
export const NEW_PROJECT_CREATE_FAILED_ERROR = PROJECT_CREATE_FAILED_ERROR;

export interface NewProjectDraft {
  readonly name: string;
  readonly directory: string | null;
  readonly repos: readonly string[] | null;
  readonly branch: string;
  readonly note: string;
  readonly nameError: string | null;
  readonly directoryError: string | null;
  readonly error: string | null;
  readonly saving: boolean;
}

export function newProjectDraft(branch: string): NewProjectDraft {
  return {
    name: '',
    directory: null,
    repos: null,
    branch,
    note: '',
    nameError: null,
    directoryError: null,
    error: null,
    saving: false,
  };
}

export function newProjectReposHint(repos: readonly string[] | null): string | null {
  if (repos === null) {
    return null;
  }
  return repos.length === 0 ? NEW_PROJECT_REPOS_EMPTY_HINT : `Repos found: ${repos.join(', ')}`;
}

export function setNewProjectName(draft: NewProjectDraft, value: string): NewProjectDraft {
  return { ...draft, name: value, nameError: null, error: null };
}

export function setNewProjectNote(draft: NewProjectDraft, value: string): NewProjectDraft {
  return { ...draft, note: value };
}

export function setNewProjectBranch(draft: NewProjectDraft, branch: string): NewProjectDraft {
  return { ...draft, branch, error: null };
}

export function setNewProjectSaving(draft: NewProjectDraft, saving: boolean): NewProjectDraft {
  return { ...draft, saving };
}

export function applyProjectDirectoryInspection(
  draft: NewProjectDraft,
  inspection: ProjectDirectoryInspection,
): NewProjectDraft {
  if (!inspection.ok) {
    return { ...draft, directoryError: inspection.error, error: null };
  }
  return {
    ...draft,
    directory: inspection.directory,
    repos: inspection.repos,
    directoryError: null,
    error: null,
  };
}

export interface NewProjectValidation {
  readonly draft: NewProjectDraft;
  readonly request: CreateProjectDetailsRequest | null;
}

export function validateNewProjectSubmission(draft: NewProjectDraft): NewProjectValidation {
  const nameValidation = validateProjectNameDraft(draft.name);
  const directory = draft.directory;
  const directoryError = directory === null ? NEW_PROJECT_DIRECTORY_ERROR : null;
  const nameError = nameValidation.error;
  if (nameError !== null || directory === null || nameValidation.normalized === null) {
    return {
      draft: { ...draft, nameError, directoryError },
      request: null,
    };
  }
  return {
    draft: { ...draft, nameError: null, directoryError: null, error: null },
    request: {
      name: nameValidation.normalized,
      directory,
      branch: draft.branch,
      note: draft.note,
    },
  };
}

export interface NewProjectFailureOutcome {
  readonly draft: NewProjectDraft;
  readonly rerollBranch: boolean;
}

export function applyNewProjectCreateFailure(
  draft: NewProjectDraft,
  failure: { readonly reason: CreateProjectFailureReason; readonly error: string },
): NewProjectFailureOutcome {
  const failed: NewProjectDraft = { ...draft, saving: false };
  switch (failure.reason) {
    case 'invalid-name':
      return { draft: { ...failed, nameError: failure.error, error: null }, rerollBranch: false };
    case 'invalid-directory':
      return {
        draft: { ...failed, directoryError: failure.error, error: null },
        rerollBranch: false,
      };
    case 'invalid-branch':
    case 'branch-collision':
      return { draft: { ...failed, error: failure.error }, rerollBranch: true };
    case 'not-found':
      return { draft: { ...failed, error: failure.error }, rerollBranch: false };
    case 'failed':
      return { draft: { ...failed, error: NEW_PROJECT_CREATE_FAILED_ERROR }, rerollBranch: false };
  }
}
