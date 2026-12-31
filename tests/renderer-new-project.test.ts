import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  NEW_PROJECT_BRANCH_HINT,
  NEW_PROJECT_BRANCH_LABEL,
  NEW_PROJECT_CANCEL_LABEL,
  NEW_PROJECT_CHOOSE_DIRECTORY_LABEL,
  NEW_PROJECT_CREATE_FAILED_ERROR,
  NEW_PROJECT_CREATE_LABEL,
  NEW_PROJECT_DIRECTORY_ERROR,
  NEW_PROJECT_DIRECTORY_LABEL,
  NEW_PROJECT_NAME_LABEL,
  NEW_PROJECT_NAME_PLACEHOLDER,
  NEW_PROJECT_NOTE_LABEL,
  NEW_PROJECT_NOTE_PLACEHOLDER,
  NEW_PROJECT_REROLL_LABEL,
  NEW_PROJECT_REPOS_EMPTY_HINT,
  NEW_PROJECT_SUBTITLE,
  NEW_PROJECT_TITLE,
  applyNewProjectCreateFailure,
  applyProjectDirectoryInspection,
  newProjectDraft,
  newProjectReposHint,
  setNewProjectBranch,
  setNewProjectName,
  setNewProjectNote,
  setNewProjectSaving,
  validateNewProjectSubmission,
} from '../src/renderer/new-project';
import type { NewProjectDraft } from '../src/renderer/new-project';
import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const newProjectDomSource = readFileSync(
  path.join(root, 'src/renderer/new-project-dom.ts'),
  'utf8',
);
const editedProjectsTestSource = readFileSync(
  path.join(root, 'tests/renderer-projects.test.ts'),
  'utf8',
);

describe('New Project exact copy', () => {
  it('matches the settled full-page copy', () => {
    expect(NEW_PROJECT_TITLE).toBe('New Project');
    expect(NEW_PROJECT_SUBTITLE).toBe('Create a Project from a local directory.');
    expect(NEW_PROJECT_CANCEL_LABEL).toBe('Cancel');
    expect(NEW_PROJECT_NAME_LABEL).toBe('Name');
    expect(NEW_PROJECT_NAME_PLACEHOLDER).toBe('e.g. Payout reconciliation');
    expect(NEW_PROJECT_DIRECTORY_LABEL).toBe('Directory');
    expect(NEW_PROJECT_CHOOSE_DIRECTORY_LABEL).toBe('Choose Directory…');
    expect(NEW_PROJECT_BRANCH_LABEL).toBe('Branch');
    expect(NEW_PROJECT_REROLL_LABEL).toBe('↻ Reroll');
    expect(NEW_PROJECT_BRANCH_HINT).toBe(
      'Same name in every repo this Project touches; created in each repo when work first starts.',
    );
    expect(NEW_PROJECT_NOTE_LABEL).toBe('Note (optional)');
    expect(NEW_PROJECT_NOTE_PLACEHOLDER).toBe('Anything to remember about this Project…');
    expect(NEW_PROJECT_CREATE_LABEL).toBe('Create Project');
    expect(NEW_PROJECT_DIRECTORY_ERROR).toBe('Choose an existing directory.');
  });

  it('formats the Repos found hint for repos, none and no directory yet', () => {
    expect(newProjectReposHint(null)).toBeNull();
    expect(newProjectReposHint([])).toBe(NEW_PROJECT_REPOS_EMPTY_HINT);
    expect(NEW_PROJECT_REPOS_EMPTY_HINT).toBe('Repos found: none');
    expect(newProjectReposHint(['stripe_tax'])).toBe('Repos found: stripe_tax');
    expect(newProjectReposHint(['stripe_tax', 'billing_api'])).toBe(
      'Repos found: stripe_tax, billing_api',
    );
  });

  it('renders the full page without a Back button or a PROJECT eyebrow', () => {
    expect(newProjectDomSource).toContain("createElement('h2', 'create-title', NEW_PROJECT_TITLE)");
    expect(newProjectDomSource).toContain("createElement('p', 'create-sub', NEW_PROJECT_SUBTITLE)");
    expect(newProjectDomSource).toContain(
      "createButton(NEW_PROJECT_CANCEL_LABEL, 'btn btn-secondary')",
    );
    expect(newProjectDomSource).toContain("createElement('input', 'input new-project-input')");
    expect(newProjectDomSource).toContain("createElement('span', 'path-field mono')");
    expect(newProjectDomSource).toContain(
      "createButton(NEW_PROJECT_CHOOSE_DIRECTORY_LABEL, 'btn btn-secondary')",
    );
    expect(newProjectDomSource).toContain("createElement('span', 'branch-pill mono')");
    expect(newProjectDomSource).toContain(
      "createButton(NEW_PROJECT_REROLL_LABEL, 'btn btn-secondary btn-small')",
    );
    expect(newProjectDomSource).toContain("createElement('textarea', 'input new-project-note')");
    expect(newProjectDomSource).toContain(
      "createButton(NEW_PROJECT_CREATE_LABEL, 'btn btn-primary')",
    );
    expect(newProjectDomSource).not.toContain('Back');
    expect(newProjectDomSource.toLowerCase()).not.toContain('eyebrow');
    expect(newProjectDomSource).not.toContain('project-note-foot');
  });
});

describe('New Project draft state', () => {
  it('starts empty with the generated Branch and clears errors while typing', () => {
    const start = newProjectDraft('feat/teal-kyoto-otter');
    expect(start.name).toBe('');
    expect(start.directory).toBeNull();
    expect(start.repos).toBeNull();
    expect(start.branch).toBe('feat/teal-kyoto-otter');
    expect(start.note).toBe('');
    expect(start.error).toBeNull();

    const invalid = validateNewProjectSubmission(start).draft;
    expect(invalid.nameError).toBe('Enter a Project name.');
    expect(validateNewProjectSubmission(start).request).toBeNull();
    expect(setNewProjectName(invalid, 'A').nameError).toBeNull();
  });

  it('updates directory, discovered repos and rerolled Branch', () => {
    const start = newProjectDraft('feat/teal-kyoto-otter');
    const inspected = applyProjectDirectoryInspection(start, {
      ok: true,
      directory: '/work/payout',
      repos: ['billing_api', 'stripe_tax'],
    });
    expect(inspected.directory).toBe('/work/payout');
    expect(inspected.repos).toEqual(['billing_api', 'stripe_tax']);
    expect(inspected.directoryError).toBeNull();
    expect(newProjectReposHint(inspected.repos)).toBe('Repos found: billing_api, stripe_tax');

    const failed = applyProjectDirectoryInspection(inspected, {
      ok: false,
      error: 'Choose an existing directory.',
    });
    expect(failed.directory).toBe('/work/payout');
    expect(failed.directoryError).toBe('Choose an existing directory.');

    expect(setNewProjectBranch(inspected, 'feat/amber-oslo-lynx').branch).toBe(
      'feat/amber-oslo-lynx',
    );
  });

  it('validates Name and Directory before submitting the bridge request', () => {
    const start = newProjectDraft('feat/teal-kyoto-otter');

    expect(validateNewProjectSubmission(start)).toMatchObject({
      request: null,
      draft: {
        nameError: 'Enter a Project name.',
        directoryError: 'Choose an existing directory.',
      },
    });

    const named = setNewProjectName(start, '  Payout   reconciliation ');
    expect(validateNewProjectSubmission(named)).toMatchObject({
      request: null,
      draft: { nameError: null, directoryError: 'Choose an existing directory.' },
    });

    const tooLong = setNewProjectName(start, 'a'.repeat(61));
    expect(validateNewProjectSubmission(tooLong).draft.nameError).toBe(
      'Project name must be 60 characters or fewer.',
    );

    const withDirectory = applyProjectDirectoryInspection(named, {
      ok: true,
      directory: '/work/payout',
      repos: [],
    });
    const withNote = setNewProjectNote(withDirectory, 'Remember the freeze.');
    expect(validateNewProjectSubmission(withNote)).toEqual({
      draft: { ...withNote, nameError: null, directoryError: null, error: null },
      request: {
        name: 'Payout reconciliation',
        directory: '/work/payout',
        branch: 'feat/teal-kyoto-otter',
        note: 'Remember the freeze.',
      },
    });
  });

  it('maps structured create failures to field errors and rerolls only for branch collisions', () => {
    const draft = setNewProjectNote(
      applyProjectDirectoryInspection(setNewProjectName(newProjectDraft('feat/a-b-c'), 'Acme'), {
        ok: true,
        directory: '/work/acme',
        repos: ['alpha'],
      }),
      'note',
    );
    const collision = applyNewProjectCreateFailure(draft, {
      reason: 'branch-collision',
      error: 'Branch feat/teal-kyoto-otter is already in use.',
    });
    expect(collision.rerollBranch).toBe(true);
    expect(collision.draft.error).toBe('Branch feat/teal-kyoto-otter is already in use.');
    expect(collision.draft.nameError).toBeNull();
    expect(collision.draft.directoryError).toBeNull();

    const nameFailure = applyNewProjectCreateFailure(draft, {
      reason: 'invalid-name',
      error: 'Enter a Project name.',
    });
    expect(nameFailure.rerollBranch).toBe(false);
    expect(nameFailure.draft.nameError).toBe('Enter a Project name.');

    const directoryFailure = applyNewProjectCreateFailure(draft, {
      reason: 'invalid-directory',
      error: 'Choose an existing directory.',
    });
    expect(directoryFailure.rerollBranch).toBe(false);
    expect(directoryFailure.draft.directoryError).toBe('Choose an existing directory.');

    expect(NEW_PROJECT_CREATE_FAILED_ERROR).toBe('Couldn’t create Project.');
  });

  it('clears saving and reports a generic error for unexpected create failures', () => {
    const saving = setNewProjectSaving(
      applyProjectDirectoryInspection(setNewProjectName(newProjectDraft('feat/a-b-c'), 'Acme'), {
        ok: true,
        directory: '/work/acme',
        repos: ['alpha'],
      }),
      true,
    );
    const generic = applyNewProjectCreateFailure(saving, {
      reason: 'failed',
      error: 'Malformed bridge response.',
    });
    expect(generic.rerollBranch).toBe(false);
    expect(generic.draft.error).toBe(NEW_PROJECT_CREATE_FAILED_ERROR);
    expect(generic.draft.nameError).toBeNull();
    expect(generic.draft.directoryError).toBeNull();
    expect(generic.draft.saving).toBe(false);

    for (const failure of [
      { reason: 'invalid-name' as const, error: 'Enter a Project name.' },
      { reason: 'invalid-directory' as const, error: NEW_PROJECT_DIRECTORY_ERROR },
      { reason: 'invalid-branch' as const, error: 'Choose a valid Project Branch.' },
      { reason: 'branch-collision' as const, error: 'Branch already in use.' },
      { reason: 'not-found' as const, error: 'Project not found.' },
    ]) {
      expect(applyNewProjectCreateFailure(saving, failure).draft.saving).toBe(false);
    }
  });
});

describe('New Project renderer wiring', () => {
  it('opens the full page from the rail + button with a suggested Branch', () => {
    expect(rendererSource).toContain('function openNewProjectPage(): Promise<void>');
    expect(rendererSource).toContain('window.pocockpit.suggestProjectBranch(directory)');
    expect(rendererSource).toContain('newProjectPage = createNewProjectDraft(branch)');
    const addClick = rendererSource.slice(
      rendererSource.indexOf("add.addEventListener('click', () => {"),
      rendererSource.indexOf('const settings = document.createElement'),
    );
    expect(addClick).toContain('void openNewProjectPage();');
    expect(addClick).not.toContain('createProjectFlow');
  });

  it('removes provisional inline creation and every other New Project entry point', () => {
    expect(rendererSource).not.toContain('createProjectFlow');
    expect(rendererSource).not.toContain('NEW_PROJECT_PROVISIONAL_NAME');
    expect(rendererSource).not.toContain('provisional');
    expect(rendererSource).not.toContain('New Project…');
    expect(rendererSource).not.toContain('+ New Project…');
    expect(rendererSource).not.toContain('includeNewProject');
    expect(editedProjectsTestSource).not.toContain('NEW_PROJECT_PROVISIONAL_NAME');
  });

  it('wires Choose Directory, Reroll, Create Project through the validated bridge', () => {
    expect(rendererSource).toContain('window.pocockpit.chooseProjectDirectory(');
    expect(rendererSource).toContain('window.pocockpit.suggestProjectBranch(');
    expect(rendererSource).toContain('window.pocockpit.createProjectWithDetails(');
    expect(rendererSource).toContain('applyNewProjectCreateFailure');
    expect(rendererSource).toContain('validateNewProjectSubmission');
    expect(rendererSource).toContain('window.pocockpit.selectProject(created.id)');
    expect(rendererSource).toContain("activeMainTab = 'project'");
  });

  it('maps bridge rejections to a generic failure without blaming the Name field', () => {
    const submit = functionBody(rendererSource, 'submitNewProject');
    expect(submit).toContain("reason: 'failed' as const");
    expect(submit).toContain('NEW_PROJECT_CREATE_FAILED_ERROR');
    expect(submit).not.toContain("reason: 'invalid-name'");
  });

  it('re-suggests the Project Branch against a newly chosen Directory', () => {
    const choose = functionBody(rendererSource, 'chooseNewProjectDirectory');
    expect(choose).toContain('applyProjectDirectoryInspection(newProjectPage, inspection)');
    expect(choose).toContain('suggestedNewProjectBranch(inspection.directory)');
    expect(choose).toContain('setNewProjectBranch(newProjectPage, branch)');
  });

  it('closes on Cancel and Escape and returns to the previous view', () => {
    expect(rendererSource).toContain('function closeNewProjectPage(): void');
    const escape = rendererSource.slice(
      rendererSource.indexOf("document.addEventListener(\n  'keydown',"),
      rendererSource.indexOf('emptyNewSessionButton.addEventListener'),
    );
    expect(escape).toContain('if (newProjectPage !== null) {');
    expect(escape).toContain('closeNewProjectPage();');
  });
});

describe('New Project page DOM builder', () => {
  it('builds labels, controls and hints through the state-driven model', () => {
    const draft: NewProjectDraft = {
      ...newProjectDraft('feat/teal-kyoto-otter'),
      name: 'Payout reconciliation',
      directory: '/work/payout',
      repos: ['billing_api'],
    };
    expect(newProjectReposHint(draft.repos)).toBe('Repos found: billing_api');
    expect(newProjectDomSource).toContain('export function renderNewProjectPane');
    expect(newProjectDomSource).toContain('model.actions.cancel');
    expect(newProjectDomSource).toContain('model.actions.chooseDirectory');
    expect(newProjectDomSource).toContain('model.actions.reroll');
    expect(newProjectDomSource).toContain('model.actions.create');
    expect(newProjectDomSource).toContain('model.actions.onNameInput');
    expect(newProjectDomSource).toContain('model.actions.onNoteInput');
  });
});
