import { createButton, createElement } from './dom';
import {
  NEW_PROJECT_BRANCH_HINT,
  NEW_PROJECT_BRANCH_LABEL,
  NEW_PROJECT_CANCEL_LABEL,
  NEW_PROJECT_CHOOSE_DIRECTORY_LABEL,
  NEW_PROJECT_CREATE_LABEL,
  NEW_PROJECT_DIRECTORY_LABEL,
  NEW_PROJECT_DIRECTORY_PLACEHOLDER,
  NEW_PROJECT_NAME_LABEL,
  NEW_PROJECT_NAME_PLACEHOLDER,
  NEW_PROJECT_NOTE_LABEL,
  NEW_PROJECT_NOTE_PLACEHOLDER,
  NEW_PROJECT_REROLL_LABEL,
  NEW_PROJECT_SUBTITLE,
  NEW_PROJECT_TITLE,
  newProjectReposHint,
} from './new-project';
import type { NewProjectDraft } from './new-project';

export interface NewProjectPaneActions {
  readonly cancel: () => void;
  readonly chooseDirectory: () => void;
  readonly reroll: () => void;
  readonly create: () => void;
  readonly onNameInput: (value: string) => void;
  readonly onNoteInput: (value: string) => void;
}

export interface NewProjectPaneModel {
  readonly draft: NewProjectDraft;
  readonly actions: NewProjectPaneActions;
}

export interface NewProjectPaneRefs {
  readonly nameInput: HTMLInputElement;
  readonly nameError: HTMLElement;
  readonly directoryPath: HTMLElement;
  readonly directoryError: HTMLElement;
  readonly reposHint: HTMLElement;
  readonly branchPill: HTMLElement;
  readonly error: HTMLElement;
  readonly createButton: HTMLButtonElement;
  readonly chooseButton: HTMLButtonElement;
}

function field(labelText: string, control: HTMLElement, hint?: HTMLElement): HTMLElement {
  const wrapper = createElement('div', 'new-project-field');
  const label = createElement('span', 'new-project-label', labelText);
  wrapper.append(label, control);
  if (hint !== undefined) {
    wrapper.append(hint);
  }
  return wrapper;
}

export function renderNewProjectPane(
  container: HTMLElement,
  model: NewProjectPaneModel,
): NewProjectPaneRefs {
  const active = document.activeElement;
  const activeId = active instanceof HTMLElement && container.contains(active) ? active.id : null;

  const page = createElement('div', 'new-project-page');
  const header = createElement('div', 'create-top');
  const headText = createElement('div', 'create-head-text');
  headText.append(
    createElement('h2', 'create-title', NEW_PROJECT_TITLE),
    createElement('p', 'create-sub', NEW_PROJECT_SUBTITLE),
  );
  const cancel = createButton(NEW_PROJECT_CANCEL_LABEL, 'btn btn-secondary');
  cancel.id = 'new-project-cancel';
  cancel.addEventListener('click', model.actions.cancel);
  header.append(headText, cancel);

  const content = createElement('div', 'create-content');
  const form = createElement('div', 'create-form');

  const nameInput = createElement('input', 'input new-project-input');
  nameInput.type = 'text';
  nameInput.id = 'new-project-name';
  nameInput.placeholder = NEW_PROJECT_NAME_PLACEHOLDER;
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameInput.value = model.draft.name;
  const nameError = createElement('p', 'field-error');
  nameError.id = 'new-project-name-error';
  nameError.setAttribute('role', 'alert');
  nameError.textContent = model.draft.nameError ?? '';
  nameError.hidden = model.draft.nameError === null;
  nameInput.classList.toggle('invalid', model.draft.nameError !== null);
  nameInput.setAttribute('aria-invalid', String(model.draft.nameError !== null));
  nameInput.addEventListener('input', () => {
    nameInput.classList.remove('invalid');
    nameInput.setAttribute('aria-invalid', 'false');
    nameError.hidden = true;
    nameError.textContent = '';
    model.actions.onNameInput(nameInput.value);
  });

  const directoryPath = createElement('span', 'path-field mono');
  directoryPath.id = 'new-project-directory';
  directoryPath.textContent = model.draft.directory ?? NEW_PROJECT_DIRECTORY_PLACEHOLDER;
  directoryPath.title = model.draft.directory ?? '';
  if (model.draft.directory === null) {
    directoryPath.classList.add('is-placeholder');
  }
  const chooseButton = createButton(NEW_PROJECT_CHOOSE_DIRECTORY_LABEL, 'btn btn-secondary');
  chooseButton.id = 'new-project-choose-directory';
  chooseButton.addEventListener('click', model.actions.chooseDirectory);
  const pathRow = createElement('div', 'path-row');
  pathRow.append(directoryPath, chooseButton);
  const reposHint = createElement('p', 'field-hint');
  reposHint.id = 'new-project-repos';
  const hintText = newProjectReposHint(model.draft.repos);
  reposHint.textContent = hintText ?? '';
  reposHint.hidden = hintText === null;
  const directoryError = createElement('p', 'field-error');
  directoryError.id = 'new-project-directory-error';
  directoryError.setAttribute('role', 'alert');
  directoryError.textContent = model.draft.directoryError ?? '';
  directoryError.hidden = model.draft.directoryError === null;
  const directoryField = field(NEW_PROJECT_DIRECTORY_LABEL, pathRow, reposHint);
  directoryField.append(directoryError);

  const branchPill = createElement('span', 'branch-pill mono');
  branchPill.id = 'new-project-branch';
  branchPill.textContent = model.draft.branch;
  const reroll = createButton(NEW_PROJECT_REROLL_LABEL, 'btn btn-secondary btn-small');
  reroll.id = 'new-project-reroll';
  reroll.addEventListener('click', model.actions.reroll);
  const branchRow = createElement('div', 'branch-row');
  branchRow.append(branchPill, reroll);
  const branchHint = createElement('p', 'field-hint', NEW_PROJECT_BRANCH_HINT);

  const note = createElement('textarea', 'input new-project-note');
  note.id = 'new-project-note';
  note.rows = 3;
  note.placeholder = NEW_PROJECT_NOTE_PLACEHOLDER;
  note.value = model.draft.note;
  note.addEventListener('input', () => {
    model.actions.onNoteInput(note.value);
  });

  form.append(
    field(NEW_PROJECT_NAME_LABEL, nameInput),
    nameError,
    directoryField,
    field(NEW_PROJECT_BRANCH_LABEL, branchRow, branchHint),
    field(NEW_PROJECT_NOTE_LABEL, note),
  );

  const error = createElement('div', 'create-error');
  error.id = 'new-project-error';
  error.setAttribute('role', 'alert');
  error.textContent = model.draft.error ?? '';
  error.hidden = model.draft.error === null;
  form.append(error);

  const foot = createElement('div', 'create-foot');
  const create = createButton(NEW_PROJECT_CREATE_LABEL, 'btn btn-primary');
  create.id = 'new-project-create';
  create.disabled = model.draft.saving;
  create.addEventListener('click', model.actions.create);
  foot.append(create);
  form.append(foot);
  content.append(form);
  page.append(header, content);
  container.replaceChildren(page);

  if (activeId !== null) {
    const replacement = document.getElementById(activeId);
    if (replacement !== null && container.contains(replacement)) {
      replacement.focus({ preventScroll: true });
    }
  }

  return {
    nameInput,
    nameError,
    directoryPath,
    directoryError,
    reposHint,
    branchPill,
    error,
    createButton: create,
    chooseButton,
  };
}
