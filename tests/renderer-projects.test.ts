import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  countProjectSessions,
  projectDestinationName,
  restoredProjectSelection,
} from '../src/renderer/project-actions';
import {
  NEW_PROJECT_PROVISIONAL_NAME,
  PROJECT_NAME_EMPTY_ERROR,
  PROJECT_NAME_TOO_LONG_ERROR,
  PROJECT_RENAME_FAILED_ERROR,
  projectNameCounterLabel,
  projectNameCounterOver,
  resolveProjectRenameSubmission,
  validateProjectNameDraft,
} from '../src/renderer/project-editor';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const contextMenuSource = readFileSync(path.join(root, 'src/renderer/context-menu.ts'), 'utf8');
const projectActionsSource = readFileSync(
  path.join(root, 'src/renderer/project-actions.ts'),
  'utf8',
);
const projectEditorSource = readFileSync(path.join(root, 'src/renderer/project-editor.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const htmlSource = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');

describe('Project inline editor validation', () => {
  it('uses the provisional New Project name and prototype error copy', () => {
    expect(NEW_PROJECT_PROVISIONAL_NAME).toBe('New Project');
    expect(PROJECT_NAME_EMPTY_ERROR).toBe('Enter a Project name.');
    expect(PROJECT_NAME_TOO_LONG_ERROR).toBe('Project name must be 60 characters or fewer.');
    expect(PROJECT_RENAME_FAILED_ERROR).toBe('Couldn’t rename Project.');
  });

  it('delegates Project name checks and length limits to the shared Project module', () => {
    expect(projectEditorSource).toContain('checkProjectName(draft)');
    expect(projectEditorSource).toContain('projectNameLength(draft)');
    expect(projectEditorSource).toContain('PROJECT_NAME_MAX_LENGTH');
    expect(projectEditorSource).not.toContain('collapseWhitespace');
    expect(projectEditorSource).not.toContain('Project name must be 60');
  });

  it('trims, collapses whitespace and accepts 1-60 characters including duplicates and Ungrouped', () => {
    expect(validateProjectNameDraft('  Acme\t  Corp  ')).toEqual({
      normalized: 'Acme Corp',
      canSave: true,
      error: null,
    });
    expect(validateProjectNameDraft('Ungrouped')).toEqual({
      normalized: 'Ungrouped',
      canSave: true,
      error: null,
    });
    expect(validateProjectNameDraft('a'.repeat(60)).canSave).toBe(true);
  });

  it('rejects empty and over-limit names with prototype copy', () => {
    expect(validateProjectNameDraft('  \t ')).toEqual({
      normalized: null,
      canSave: false,
      error: 'Enter a Project name.',
    });
    expect(validateProjectNameDraft('a'.repeat(61))).toEqual({
      normalized: null,
      canSave: false,
      error: 'Project name must be 60 characters or fewer.',
    });
  });

  it('renders the prototype n/60 counter with an over-limit state', () => {
    expect(projectNameCounterLabel('  Acme  ')).toBe('4/60');
    expect(projectNameCounterOver('a'.repeat(60))).toBe(false);
    expect(projectNameCounterOver('a'.repeat(61))).toBe(true);
  });

  it('resolves invalid, unchanged and renamed submissions', () => {
    expect(resolveProjectRenameSubmission('', 'Old')).toEqual({ kind: 'invalid' });
    expect(resolveProjectRenameSubmission('  Old  ', 'Old')).toEqual({ kind: 'unchanged' });
    expect(resolveProjectRenameSubmission('  New\tName ', 'Old')).toEqual({
      kind: 'submit',
      name: 'New Name',
    });
    expect(resolveProjectRenameSubmission('a'.repeat(61), 'Old')).toEqual({ kind: 'invalid' });
  });
});

describe('Projects Variant B actions helpers', () => {
  it('counts active and archived discovered Sessions assigned to a Project', () => {
    const sessions = [
      { id: 'a', projectId: 'p_one', archived: false },
      { id: 'b', projectId: 'p_one', archived: true },
      { id: 'c', projectId: null, archived: false },
      { id: 'd', projectId: 'p_two', archived: false },
    ];
    expect(
      countProjectSessions(
        sessions.map((session) => ({
          id: session.id,
          path: `/s/${session.id}.jsonl`,
          workingDirectory: '/work',
          projectId: session.projectId,
          title: session.id,
          modifiedAt: '2025-01-01T00:00:00.000Z',
          archived: session.archived,
        })),
        'p_one',
      ),
    ).toBe(2);
  });

  it('restores the remembered previous selection only while that Project still exists', () => {
    const remaining = [{ id: 'p_one' }, { id: 'p_two' }];
    expect(restoredProjectSelection('p_one', remaining)).toBe('p_one');
    expect(restoredProjectSelection('p_gone', remaining)).toBeNull();
    expect(restoredProjectSelection(null, remaining)).toBeNull();
  });

  it('uses the shared Ungrouped constant in renderer action helpers and menus', () => {
    expect(projectActionsSource).toContain('UNGROUPED_PROJECT_NAME');
    expect(projectActionsSource).not.toContain("'Ungrouped'");
    expect(contextMenuSource).toContain('UNGROUPED_PROJECT_NAME');
    expect(contextMenuSource).not.toContain("'Ungrouped'");
    expect(rendererSource).not.toContain("dataset['groupId']");
  });

  it('names the Project or Ungrouped destination, including unknown ids', () => {
    const projects = [
      { id: 'p_one', name: 'One' },
      { id: 'p_two', name: 'Two' },
    ];
    expect(projectDestinationName(projects, 'p_two')).toBe('Two');
    expect(projectDestinationName(projects, null)).toBe('Ungrouped');
    expect(projectDestinationName(projects, 'p_missing')).toBe('Ungrouped');
  });
});

describe('Projects Variant B shell source', () => {
  it('keeps the 56px rail and builds Projects plus pinned Ungrouped and bottom New Project/Settings', () => {
    expect(styleSource).toMatch(/--rail-width:\s*56px/u);
    expect(styleSource).toMatch(/--session-list-width:\s*240px/u);
    expect(rendererSource).toContain("projectList.className = 'rail-projects';");
    expect(rendererSource).toContain("ungroupedRow.className = 'rail-ungrouped-row';");
    expect(rendererSource).toContain("bottom.className = 'rail-bottom';");
    expect(rendererSource).toContain("divider.className = 'rail-divider';");
    expect(rendererSource).toContain("button.textContent = '∅';");
    expect(rendererSource).toContain("add.title = '+ New Project';");
    expect(rendererSource).toContain("add.setAttribute('aria-label', '+ New Project');");
    expect(rendererSource).not.toContain('rail-toggle');
    expect(styleSource).not.toContain('.rail-toggle');
  });

  it('selects a rail Project without focusing or replacing the main pane', () => {
    const select = rendererSource.slice(
      rendererSource.indexOf('function selectRailGroup'),
      rendererSource.indexOf('function selectedGroupProjectId'),
    );
    expect(select).toContain('window.pocockpit.selectProject(projectId);');
    expect(select).not.toContain('focusSession');
    expect(select).not.toContain('openNewSessionDraft');
  });

  it('renders Project context menu Rename/Delete and the header Project actions kebab', () => {
    expect(rendererSource).toContain("button.addEventListener('contextmenu'");
    expect(rendererSource).toContain("buildMenuButton('Rename'");
    expect(rendererSource).toContain("buildMenuButton('Delete Project'");
    expect(rendererSource).toContain("kebab.dataset['action'] = 'toggle-project-menu';");
    expect(rendererSource).toContain("kebab.setAttribute('aria-label', 'Project actions');");
    expect(rendererSource).toContain('includeNewProject: true');
    expect(rendererSource).not.toContain('eyebrow');
  });

  it('shows the selected group header, optional Working Directories count and full-width New Session', () => {
    expect(rendererSource).toContain(
      "const title = createElement('h2', 'list-title', project.name);",
    );
    expect(rendererSource).toContain('if (model.workingDirectoriesLabel !== null)');
    expect(rendererSource).toContain(
      "createElement('div', 'list-summary', model.workingDirectoriesLabel)",
    );
    expect(rendererSource).toContain("newSession.setAttribute('aria-label', '+ New Session');");
    expect(rendererSource).toContain("document.createTextNode(' New Session')");
    expect(rendererSource).toContain("createButton('New Session', 'btn btn-small')");
    expect(rendererSource).toContain("'No Sessions yet'");
    expect(rendererSource).not.toContain('project-path');
    expect(rendererSource).not.toContain('No projects yet');
  });

  it('renders focused Session header with Project pill, title and Working Directory', () => {
    expect(rendererSource).toContain('function renderSessionHeader(): void');
    expect(rendererSource).toContain('sessionHeader.hidden = true;');
    expect(rendererSource).toContain(
      "createElement('span', `project-pill${isProject ? '' : ' is-ungrouped'}`)",
    );
    expect(rendererSource).toContain("createElement('h1', 'session-title', session.title)");
    expect(rendererSource).toContain("createElement('span', 'workdir-inline')");
    expect(rendererSource).toContain('code.textContent = session.workingDirectory;');
    expect(htmlSource).toContain('id="session-header"');
  });

  it('renders Session rows with working directory, status dot, actions button and per-group archives', () => {
    expect(rendererSource).toContain(
      "const path = createElement('span', 'row-path', row.workingDirectory);",
    );
    expect(rendererSource).toContain("menuButton.className = 'row-menu-btn';");
    expect(rendererSource).toContain("menuButton.textContent = '…';");
    expect(rendererSource).toContain('container.append(menuButton);');
    expect(rendererSource).toContain("section.className = 'archived-section';");
    expect(rendererSource).toContain('`Archived (${String(archived.count)})`');
    expect(rendererSource).not.toContain('sidebar-foot');
  });
});

describe('Projects Variant B exact copy and actions', () => {
  it('uses exact Delete confirmation copy with the catalog count', () => {
    expect(rendererSource).toContain(
      '`Delete Project ${project.name}? ${String(count)} Sessions will become Ungrouped.`',
    );
    expect(rendererSource).toContain('`Delete Project ${project.name}?`');
    expect(rendererSource).toContain("createButton('Cancel', 'btn')");
    expect(rendererSource).toContain("createButton('Delete Project', 'btn btn-danger')");
    expect(rendererSource).toContain('countProjectSessions(catalog.sessions, project.id)');
  });

  it('uses exact Move toast copy and moves without changing focus or selection', () => {
    expect(rendererSource).toContain(
      '`Moved to ${destination} — Working Directory and transcript unchanged.`',
    );
    const move = rendererSource.slice(
      rendererSource.indexOf('async function moveSessionToProject'),
      rendererSource.indexOf('function renderSessionHeader'),
    );
    expect(move).toContain('window.pocockpit.moveSession(sessionId, projectId)');
    expect(move).not.toContain('focusSession');
    expect(move).not.toContain('selectedProjectId');
  });

  it('builds Move to Project submenu with Projects in order plus Ungrouped, current disabled', () => {
    expect(contextMenuSource).toContain("moveLabel.textContent = 'Move to Project…';");
    expect(contextMenuSource).toContain("submenu.setAttribute('aria-label', 'Move to Project');");
    expect(contextMenuSource).toContain("'Current Project'");
    expect(contextMenuSource).toContain("'Current group'");
    expect(contextMenuSource).toContain('option.disabled = true;');
    expect(contextMenuSource).toContain('options.move(session.id, null);');
    expect(contextMenuSource).toContain("createItem('Open Sandboxes'");
    expect(contextMenuSource).toContain("createItem('Start Sandbox'");
    expect(contextMenuSource).toContain("session.archived ? 'Unarchive' : 'Archive'");
    expect(rendererSource).toContain('flatMap(');
  });

  it('creates a provisional New Project through the bridge and supports cancel discard', () => {
    expect(rendererSource).toContain(
      'window.pocockpit.createProject(NEW_PROJECT_PROVISIONAL_NAME)',
    );
    expect(rendererSource).toContain('window.pocockpit.selectProject(created.id);');
    expect(rendererSource).toContain("focusAfterRender('#project-editor-input', true);");
    expect(rendererSource).toContain('if (editor.provisional) {');
    expect(rendererSource).toContain('window.pocockpit.deleteProject(editor.projectId)');
    expect(rendererSource).toContain('window.pocockpit.renameProject(project.id, submission.name)');
    expect(rendererSource).toContain("'project-editor-title',");
    expect(rendererSource).toContain("editor.provisional ? 'New Project' : 'Rename Project'");
    expect(rendererSource).toContain("createElement('span', 'editor-counter')");
    expect(rendererSource).toContain(
      "counter.classList.toggle('over', projectNameCounterOver(editor.value));",
    );
  });

  it('remembers the previous selection before create and restores it when a provisional Project is cancelled', () => {
    const createFlow = rendererSource.slice(
      rendererSource.indexOf('async function createProjectFlow'),
      rendererSource.indexOf('function updateProjectEditorDom'),
    );
    expect(createFlow).toContain('const previousSelectedProjectId = view.selectedProjectId;');
    expect(createFlow).toContain('previousSelectedProjectId,');
    expect(createFlow).toContain('window.pocockpit.selectProject(created.id);');

    const cancel = rendererSource.slice(
      rendererSource.indexOf('function cancelProjectEditor'),
      rendererSource.indexOf('async function moveSessionToProject'),
    );
    expect(cancel).toContain('restoredProjectSelection(');
    expect(cancel).toContain('editor.previousSelectedProjectId');
    expect(cancel).toContain('const deletion = window.pocockpit.deleteProject(editor.projectId);');
    expect(cancel).toContain('window.pocockpit.selectProject(restoredSelection);');
    expect(cancel).toContain('setDraftTargetProject(draft, null)');
    expect(cancel).not.toContain('selectedProjectId: null');
  });

  it('targets the newly created inline Draft Project and retargets an existing Draft from New Session actions', () => {
    const createFlow = rendererSource.slice(
      rendererSource.indexOf('async function createProjectFlow'),
      rendererSource.indexOf('function updateProjectEditorDom'),
    );
    expect(createFlow).toContain("if (origin === 'draft' && draftUi.draft !== null)");
    expect(createFlow).toContain('setDraftTargetProject(draftUi.draft, created.id)');

    const openDraft = rendererSource.slice(
      rendererSource.indexOf('function openNewSessionDraft'),
      rendererSource.indexOf('function focusDraftPrompt'),
    );
    expect(openDraft).toContain('draftForNewSession(');
    expect(openDraft).toContain('previousDraft');
    expect(openDraft).not.toContain('if (draftUi.draft === null) {\n    const requestedTarget');
  });

  it('focuses Cancel in the delete modal, traps Tab, cancels on Escape and restores focus', () => {
    expect(rendererSource).toContain('focusAfterRender(\'[data-action="cancel-delete"]\');');
    expect(rendererSource).toContain('function cycleDeleteModalFocus(backward: boolean): void');
    expect(rendererSource).toContain("event.key === 'Escape'");
    expect(rendererSource).toContain('cycleDeleteModalFocus(event.shiftKey);');
    expect(rendererSource).toContain("dialog.setAttribute('role', 'alertdialog');");
    expect(rendererSource).toContain("dialog.setAttribute('aria-modal', 'true');");
    expect(rendererSource).toContain(
      "dialog.setAttribute('aria-labelledby', 'delete-dialog-title');",
    );
  });

  it('updates the Draft composer copy, picker options and independent Working Directory chooser', () => {
    expect(rendererSource).toContain("createElement('h2', 'draft-title', 'Draft Session')");
    expect(rendererSource).toContain("'Describe what pi should do…'");
    expect(rendererSource).toContain("'Choose a Working Directory and write a prompt to send.'");
    expect(rendererSource).toContain(
      "buildMenuButton('+ New Project…', 'menu-item menu-item-accent'",
    );
    expect(rendererSource).toContain("createElement('span', 'field-label', 'Project')");
    expect(rendererSource).toContain("createElement('span', 'field-label', 'Working Directory')");
    expect(rendererSource).toContain("chip.title = 'Choose a Working Directory';");
    expect(rendererSource).toContain('window.pocockpit.chooseWorkingDirectory(');
    expect(rendererSource).toContain('setDraftTargetProject(draftUi.draft, option.id)');
    expect(rendererSource).toContain('setDraftWorkingDirectory(draftUi.draft, path)');
    expect(rendererSource).toContain('targetProjectId: latest.targetProjectId');
    expect(rendererSource).toContain("workingDirectory: latest.workingDirectory ?? ''");
    expect(rendererSource).toContain('prepareDraft(');
    expect(rendererSource).toContain('canSendDraft(');
    expect(rendererSource).not.toContain('chooseProject');
    expect(rendererSource).not.toContain('Project directory');
    expect(rendererSource).not.toContain('Existing projects');
    expect(rendererSource).not.toContain('Quick pick');
  });

  it('clears Draft targets pointing at a deleted Project on catalog updates and delete confirmation', () => {
    expect(rendererSource).toContain('!snapshot.projects.some(');
    expect(rendererSource).toContain(
      'project.id === draftUi.draft?.targetProjectId && !project.archived',
    );
    expect(rendererSource).toContain('setDraftTargetProject(draft, null)');
    expect(rendererSource).toContain('setDraftTargetProject(draftUi.draft, null)');
    expect(rendererSource).toContain('projectEditor?.projectId === projectId');
  });

  it('keeps Working Directory wording in index.html and removes Project directory copy', () => {
    expect(htmlSource).toContain('Choose a Working Directory');
    expect(htmlSource).toContain('New Session');
    expect(htmlSource).not.toContain('Project directory');
    expect(htmlSource).not.toContain('Choose a Project directory');
    expect(htmlSource).toContain('id="overlay-root"');
    expect(htmlSource).toContain('id="toast-root"');
  });

  it('styles Variant B rail, list, menus, modal, toast and inline editor', () => {
    for (const selector of [
      '.rail-projects',
      '.rail-ungrouped-row',
      '.rail-bottom',
      '.rail-divider',
      '.list-head',
      '.list-title',
      '.list-summary',
      '.icon-btn',
      '.list-new-session',
      '.row-menu-btn',
      '.row-path',
      '.archived-section',
      '.project-editor-head',
      '.editor-counter.over',
      '.session-header',
      '.project-pill',
      '.workdir-inline',
      '.menu-sub-wrap',
      '.submenu',
      '.picker-btn',
      '.picker-clear',
      '.draft-fields',
      '.draft-inner',
      '.modal',
      '.modal-actions',
      '.toast',
    ]) {
      expect(styleSource).toContain(selector);
    }
  });
});

describe('Project archiving UI source', () => {
  it('renders the always-visible icon-only Archived Projects rail button', () => {
    expect(rendererSource).toContain("archivedButton.id = 'rail-archived-projects';");
    expect(rendererSource).toContain(
      "archivedButton.className = `rail-btn rail-archived-btn${archiveView !== null ? ' active' : ''}`;",
    );
    expect(rendererSource).toContain("archivedButton.title = 'Archived Projects';");
    expect(rendererSource).toContain(
      "archivedButton.setAttribute('aria-label', 'Archived Projects');",
    );
    expect(rendererSource).toContain('bottom.append(archivedButton, divider, foot);');
    expect(rendererSource).not.toContain('archivedButton.textContent');
  });

  it('renders the Archived Projects overview populated and empty states with exact copy', () => {
    expect(rendererSource).toContain("createElement('h1', 'ap-title', 'Archived Projects')");
    expect(rendererSource).toContain("'Read-only · Sessions stay on disk'");
    expect(rendererSource).toContain("'There are none yet.'");
    expect(rendererSource).toContain(
      "'Projects you archive will appear here, read-only, with their Sessions kept on disk.'",
    );
    expect(rendererSource).toContain('row.title = `Open archived project ${entry.name}`;');
  });

  it('renders the read-only Archived Project Page without session actions or transcript opening', () => {
    const page = rendererSource.slice(
      rendererSource.indexOf('function renderArchivedProjectPage'),
      rendererSource.indexOf('function renderArchivePane'),
    );
    expect(page).toContain("'← Archived Projects'");
    expect(page).toContain("createButton('Unarchive Project', 'btn btn-primary')");
    expect(page).toContain("createElement('span', 'pill-earlier', 'Archived earlier')");
    expect(page).toContain('archivePill()');
    expect(page).not.toContain('contextMenu.open');
    expect(page).not.toContain('openNewSessionDraft');
    expect(page).not.toContain("'×'");
    expect(page).not.toContain('renameEditor');
    expect(page).not.toContain('focusSession');
  });

  it('keeps the fixed tab bar visible above archive pages with no active tab', () => {
    expect(rendererSource).toContain('const archiveOpen = archiveView !== null;');
    expect(rendererSource).toContain('draftOpen: !archiveOpen && draftUi.draft !== null,');
    expect(rendererSource).toContain("terminalTab.setAttribute('aria-selected', 'false');");
    expect(rendererSource).toContain("artifactsTab.setAttribute('aria-selected', 'false');");
    expect(rendererSource).toContain("sandboxesTab.setAttribute('aria-selected', 'false');");
    expect(rendererSource).toContain('renderArchivePane();');
  });

  it('offers Archive Project on active menus and only Unarchive/Delete on archived menus', () => {
    expect(rendererSource).toContain("buildMenuButton('Archive Project', 'menu-item'");
    expect(rendererSource).toContain("buildMenuButton('Unarchive Project', 'menu-item'");
    expect(rendererSource).toContain('if (project.archived) {');
    expect(rendererSource).toContain('archiveProjectFlow(project.id)');
    expect(rendererSource).toContain('unarchiveProjectFlow(project.id)');
    const activeMenu = rendererSource.indexOf("buildMenuButton('Rename', 'menu-item'");
    const archiveItem = rendererSource.indexOf("buildMenuButton('Archive Project', 'menu-item'");
    const deleteItem = rendererSource.indexOf(
      "buildMenuButton('Delete Project', 'menu-item danger-item'",
      archiveItem,
    );
    expect(activeMenu).toBeGreaterThan(-1);
    expect(archiveItem).toBeGreaterThan(activeMenu);
    expect(deleteItem).toBeGreaterThan(archiveItem);
  });

  it('closes the archive overview or page when a Project is unarchived', () => {
    const flow = rendererSource.slice(
      rendererSource.indexOf('async function unarchiveProjectFlow'),
      rendererSource.indexOf('function archiveBoxIcon'),
    );
    expect(flow).toContain('archiveView = null;');
    expect(flow).not.toContain('archiveView?.kind');
  });

  it('wires archive and unarchive Project IPC calls and Draft retargeting', () => {
    expect(rendererSource).toContain('window.pocockpit.archiveProject(projectId)');
    expect(rendererSource).toContain('window.pocockpit.unarchiveProject(projectId)');
    expect(rendererSource).toContain(
      'project.id === draftUi.draft?.targetProjectId && !project.archived',
    );
    expect(rendererSource).toContain('archivedExpandedByGroup.delete(groupKeyFor(projectId));');
  });

  it('defines archive page and icon rail styles and the archive pane container', () => {
    for (const selector of [
      '.rail-archived-btn',
      '.rail-archived-btn.active',
      '.archive-pane',
      '.archive-page',
      '.archive-page-header',
      '.archive-count-badge',
      '.archive-back',
      '.pill-archived',
      '.pill-earlier',
      '.archive-empty',
      '.archive-project-row',
      '.archive-row',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(htmlSource).toContain('id="archive-pane"');
  });
});
