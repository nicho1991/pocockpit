import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import {
  DRAFT_WORKING_DIRECTORY_LOCKED_LABEL,
  projectDraft,
  setDraftTargetProject,
} from '../src/shared/draft';
import { EMPTY_DRAFT } from '../src/shared/draft';
import { moveToProjectCompatibility } from '../src/shared/project';
import { projectOverviewView } from '../src/shared/project-overview';
import type { ProjectRecord } from '../src/shared/project';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const overviewSource = readFileSync(path.join(root, 'src/renderer/project-overview.ts'), 'utf8');
const tldrSharedSource = readFileSync(path.join(root, 'src/shared/project-tldr.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const htmlSource = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');

const PROJECT_DIRECTORY = '/home/nicholas/workspace/payout-reconciliation';
const PROJECT_BRANCH = 'feat/teal-kyoto-otter';

const project: ProjectRecord = {
  id: 'p_payout',
  name: 'Payout reconciliation',
  notes: 'Remember the freeze.',
  archived: false,
  directory: PROJECT_DIRECTORY,
  branch: PROJECT_BRANCH,
  initialRepoPaths: ['stripe_tax'],
};

describe('Project Overview view model consumption', () => {
  it('renders the Project tab and Overview pane from the shared view model', () => {
    expect(rendererSource).toContain(
      'projectOverviewView(project, projectRepos.get(project.id) ?? null)',
    );
    expect(rendererSource).toContain('createProjectOverviewPane(projectPane,');
    expect(rendererSource).toContain("const projectTab = getButton('tab-project');");
    expect(rendererSource).toContain("const projectPane = getElement('project-pane');");
    expect(rendererSource).toContain('projectTab.addEventListener(');
    expect(rendererSource).toContain(
      'function renderProjectOverview(project: ProjectRecord): void',
    );
    expect(rendererSource).toContain("if (activeTab === 'project') {");
    expect(rendererSource).toContain('renderProjectOverview(focusedProject);');
  });

  it('shows the Overview in the main pane when a Project is rail-selected with no focused Session', () => {
    expect(rendererSource).toContain('mainPaneMode({');
    expect(rendererSource).toContain("if (paneMode === 'project-overview') {");
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync.indexOf("if (paneMode === 'new-project') {")).toBeLessThan(
      sync.indexOf("if (paneMode === 'project-overview') {"),
    );
    const overviewBranch = sync.slice(
      sync.indexOf("if (paneMode === 'project-overview') {"),
      sync.indexOf('if (archiveOpen) {'),
    );
    expect(overviewBranch).toContain('mainTabs.hidden = true;');
    expect(overviewBranch).toContain('renderProjectOverview(selectedProject);');
    expect(overviewBranch).toContain('hideFocusedContentPanes();');
    expect(functionBody(rendererSource, 'hideFocusedContentPanes')).toContain(
      'sessionHeader.hidden = true;',
    );
  });

  it('defaults to the Project tab only on the first Catalog for a Project Session', () => {
    expect(rendererSource).toContain(
      'function initialMainTabForFocused(snapshot: CatalogSnapshot): MainTab',
    );
    const initial = functionBody(rendererSource, 'initialMainTabForFocused');
    expect(initial).toContain("return 'project';");
    expect(initial).toContain("return 'terminal';");
    expect(rendererSource).toContain('let catalogLoaded = false;');
    expect(rendererSource).toContain('activeMainTab = mainTabForFocusChange({');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('firstCatalog: !catalogLoaded,');
    expect(applyCatalog).toContain('initialTab: initialMainTabForFocused(snapshot),');
    expect(applyCatalog).toContain('catalogLoaded = true;');
  });

  it('selects Terminal when focusing another Session in the same Project', () => {
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).not.toContain('activeMainTab = pendingMainTab ??');
  });

  it('preserves the active Project tab while Draft, New Project and rail Overview hide the tab bar', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    const newProjectBranch = sync.slice(
      sync.indexOf("if (paneMode === 'new-project') {"),
      sync.indexOf("if (paneMode === 'draft') {"),
    );
    const draftBranch = sync.slice(
      sync.indexOf("if (paneMode === 'draft') {"),
      sync.indexOf("if (paneMode === 'project-overview') {"),
    );
    const overviewBranch = sync.slice(
      sync.indexOf("if (paneMode === 'project-overview') {"),
      sync.indexOf('if (archiveOpen) {'),
    );
    for (const branch of [newProjectBranch, draftBranch, overviewBranch]) {
      expect(branch).not.toContain('activeMainTab =');
    }
  });

  it('shows the Project tab only for a Project Session and hides it for Ungrouped Sessions', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('projectTab.hidden = !visibility.projectEnabled;');
    expect(sync).toContain('projectTab.disabled = !visibility.projectEnabled;');
    expect(sync).toContain("projectTab.classList.toggle('active', activeTab === 'project');");
    expect(sync).toContain(
      "projectTab.setAttribute('aria-selected', String(activeTab === 'project'));",
    );
    expect(sync).toContain('focusedSessionInProject: focusedProjectForVisibility !== undefined,');
    expect(sync).toContain(
      'resolveMainTab(\n    activeMainTab,\n    visibility.artifactsEnabled,\n    visibility.questionsEnabled,\n    visibility.projectEnabled,\n  )',
    );
    const archiveBranch = sync.slice(sync.indexOf('if (archiveOpen) {'));
    expect(archiveBranch).toContain('projectTab.hidden = true;');
    expect(archiveBranch).toContain('projectTab.disabled = true;');
  });

  it('keeps a rail-selected Project Overview through a Draft so Cancel returns to it', () => {
    const openDraft = functionBody(rendererSource, 'openNewSessionDraft');
    expect(openDraft).not.toContain('overviewProjectOverride = null');
    const currentPane = functionBody(rendererSource, 'currentPaneMode');
    expect(currentPane).toContain('effectiveFocusedSessionId(');
    const projection = functionBody(rendererSource, 'computeProjection');
    expect(projection).toContain('effectiveFocusedSessionId(');
  });

  it('keeps the Project Overview to identity, Project TLDR, Project Note and Repositories only', () => {
    expect(overviewSource).toContain("createElement('div', 'overview-doc')");
    expect(overviewSource).toContain("createElement('section', 'doc-section tldr-section')");
    expect(overviewSource).toContain("createElement('header', 'doc-top')");
    expect(overviewSource).toContain("createElement('h1', 'doc-title', project.name)");
    expect(overviewSource).toContain("createElement('div', 'branch-line')");
    expect(overviewSource).toContain("createElement('span', 'branch-pill mono')");
    expect(overviewSource).toContain("createButton('', 'copy-btn')");
    expect(overviewSource).toContain("createElement('span', 'badge badge-conflict')");
    expect(overviewSource).toContain("createElement('div', 'dir-line')");
    expect(overviewSource).toContain("createElement('span', 'dir-label')");
    expect(overviewSource).toContain("createElement('span', 'dir-path mono')");
    expect(overviewSource).toContain("createElement('section', 'doc-section note-section')");
    expect(overviewSource).toContain("createElement('h2', 'sec-title')");
    expect(overviewSource).toContain("createElement('span', 'sec-meta')");
    expect(overviewSource).toContain("createElement('textarea', 'note-area')");
    expect(overviewSource).toContain("createElement('section', 'doc-section repos-section')");
    expect(overviewSource).toContain("createElement('div', 'pr-stack')");
    expect(overviewSource).toContain("'pr-card is-conflict'");
    expect(overviewSource).toContain("'pr-card is-empty'");
    expect(overviewSource).toContain("'repos-unavailable'");
    expect(overviewSource).toContain("'repos-empty'");
    expect(overviewSource).toContain("'conflict-title'");
    expect(overviewSource).toContain("'conflict-body'");
    expect(overviewSource).toContain("'pr-nopr'");
    expect(overviewSource).not.toContain('Sessions');
    expect(overviewSource).not.toContain('New Project');
    expect(overviewSource.toLowerCase()).not.toContain('PROJECT eyebrow');
    expect(overviewSource).not.toContain('eyebrow');
    expect(overviewSource).not.toContain('replaces the old Notes tab');
  });

  it('renders repository cards, badges, branch lines and external Pull Request links', () => {
    expect(overviewSource).toContain('`badge badge-${card.status}`');
    expect(overviewSource).toContain("createElement('span', 'repo-name', card.repoName)");
    expect(overviewSource).toContain("createElement('span', 'pr-title', card.title)");
    expect(overviewSource).toContain("createElement('span', 'pr-num', card.numberLabel)");
    expect(overviewSource).toContain("createElement('div', 'pr-branches')");
    expect(overviewSource).toContain("createElement('div', 'pr-foot')");
    expect(overviewSource).toContain("createButton(card.linkLabel, 'pr-link')");
    expect(overviewSource).toContain('openLink(card.url)');
    expect(rendererSource).toContain('window.pocockpit.openProjectLink(url)');
    expect(rendererSource).toContain('window.pocockpit.writeClipboardText(branch)');
    expect(rendererSource).toContain('copiedBranchProjectId = projectId;');
    expect(rendererSource).toContain('PROJECT_OVERVIEW_COPY_FLASH_MS');
  });

  it('refreshes repositories on Overview visibility and Project catalog changes', () => {
    const ensure = functionBody(rendererSource, 'ensureProjectRepos');
    expect(ensure).toContain('window.pocockpit');
    expect(ensure).toContain('.getProjectRepos(project.id)');
    expect(ensure).toContain('projectReposRequested.has(project.id)');
    const overview = functionBody(rendererSource, 'renderProjectOverview');
    expect(overview).toContain('projectReposRequested.delete(project.id);');
    expect(overview).toContain('overviewVisibleProjectId = project.id;');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('projectOverviewCatalogSignature(snapshot.projects)');
    expect(applyCatalog).toContain('projectReposRequested.clear();');
  });

  it('supports the legacy Set Project Directory flow through the bridge', () => {
    const legacy = functionBody(rendererSource, 'setLegacyProjectDirectory');
    expect(legacy).toContain('window.pocockpit.chooseProjectDirectory(null)');
    expect(legacy).toContain(
      'window.pocockpit.setProjectDirectory(projectId, inspection.directory)',
    );
    expect(legacy).toContain('projectReposRequested.delete(projectId);');
    expect(legacy).toContain('render(false);');
    const view = projectOverviewView({ ...project, directory: null, branch: null });
    expect(view.legacy).toBe(true);
    expect(view.identity.setDirectoryAction).toBe('Set Project Directory…');
    expect(overviewSource).toContain('identity.setDirectoryAction');
    expect(overviewSource).toContain('currentModel?.actions.setDirectory()');
  });

  it('keeps the note autosave wired into the Overview note editor', () => {
    expect(overviewSource).toContain('createProjectNoteAutosave(options)');
    expect(overviewSource).toContain('autosave.sync({');
    expect(overviewSource).toContain('projectId: model.project.id,');
    expect(overviewSource).toContain('placeholder: model.view.note.placeholder,');
    expect(overviewSource).toContain('ariaLabel: model.view.note.ariaLabel,');
    expect(overviewSource).toContain('editor: elements.noteEditor,');
    expect(overviewSource).toContain('status: elements.noteStatus,');
  });
});

describe('Project Overview Project TLDR section', () => {
  it('renders the TLDR section between the identity header and Project Note', () => {
    const headerIndex = overviewSource.indexOf("const header = createElement('header', 'doc-top')");
    const tldrIndex = overviewSource.indexOf('const tldrSection = buildTldrSection();');
    const noteIndex = overviewSource.indexOf(
      "const noteSection = createElement('section', 'doc-section note-section')",
    );
    expect(headerIndex).toBeGreaterThanOrEqual(0);
    expect(tldrIndex).toBeGreaterThan(headerIndex);
    expect(noteIndex).toBeGreaterThan(tldrIndex);
    expect(overviewSource).toContain(
      'root.append(header, tldrSection.section, noteSection, reposSection);',
    );
    expect(overviewSource).toContain('syncTldr(elements, model.view.tldr);');
  });

  it('keeps the TL;DR heading outside the quiet band using the standard section head', () => {
    const buildTldr = functionBody(overviewSource, 'buildTldrSection');
    expect(buildTldr).toContain("createElement('section', 'doc-section tldr-section')");
    expect(buildTldr).toContain("createElement('div', 'sec-head')");
    expect(buildTldr).toContain("createElement('h2', 'sec-title')");
    expect(buildTldr).toContain('head.append(heading);');
    expect(buildTldr).toContain('section.append(head, content);');
    expect(buildTldr).not.toContain('tldr-band');
    expect(buildTldr).not.toContain('tldr-placeholder');
  });

  it('puts the paragraph and status note inside the band and handles firstUpdate without a band', () => {
    const sync = functionBody(overviewSource, 'syncTldr');
    expect(sync).toContain('if (tldr.showBand) {');
    expect(sync).toContain("createElement('div', 'tldr-band')");
    expect(sync).toContain("createElement('p', 'tldr-body', tldr.paragraph)");
    expect(sync).toContain("createElement('p', 'tldr-placeholder', tldr.placeholder)");
    expect(sync).toContain("createElement('div', 'tldr-band-foot')");
    const bandBranch = sync.slice(
      sync.indexOf('if (tldr.showBand) {'),
      sync.indexOf('} else if (tldr.status !== null'),
    );
    expect(bandBranch).toContain('tldr-band');
    expect(bandBranch).toContain('tldr-band-foot');
    const noBandBranch = sync.slice(sync.indexOf('} else if (tldr.status !== null'));
    expect(noBandBranch).not.toContain('tldr-band');
    expect(noBandBranch).not.toContain('tldr-placeholder');
    expect(noBandBranch).not.toContain('tldr-body');
    expect(noBandBranch).toContain('buildTldrStatusNote(tldr.status, tldr.statusLabel)');
  });

  it('uses the shared TLDR view copy and never adds interactive, timestamp, badge, modal or toast controls', () => {
    for (const field of [
      'model.view.tldr',
      'tldr.heading',
      'tldr.paragraph',
      'tldr.placeholder',
      'tldr.statusLabel',
    ]) {
      expect(overviewSource).toContain(field);
    }
    expect(tldrSharedSource).toContain("'TL;DR'");
    expect(tldrSharedSource).toContain("'Updating TLDR…'");
    expect(tldrSharedSource).toContain('"Couldn\'t update TLDR"');
    expect(tldrSharedSource).toContain("'No TL;DR yet.'");
    expect(tldrSharedSource).not.toContain('Couldn’t update TLDR');
    expect(overviewSource).not.toContain('Couldn’t update TLDR');
    for (const body of [
      functionBody(overviewSource, 'buildTldrSection'),
      functionBody(overviewSource, 'buildTldrStatusNote'),
      functionBody(overviewSource, 'syncTldr'),
    ]) {
      for (const forbidden of [
        'createButton',
        'addEventListener',
        'click',
        'button',
        'input',
        'timestamp',
        'badge',
        'modal',
        'toast',
        'refresh',
        'Date',
      ]) {
        expect(body.toLowerCase()).not.toContain(forbidden.toLowerCase());
      }
    }
  });

  it('exposes updating and failure notes as polite live status text with a hidden dot', () => {
    const status = functionBody(overviewSource, 'buildTldrStatusNote');
    expect(status).toContain("createElement('span', `tldr-note tldr-note-${status}`)");
    expect(status).toContain("note.setAttribute('role', 'status');");
    expect(status).toContain("note.setAttribute('aria-live', 'polite');");
    expect(status).toContain("createElement('span', 'tldr-dot')");
    expect(status).toContain("dot.setAttribute('aria-hidden', 'true');");
    expect(status).toContain('document.createTextNode(label)');
  });

  it('styles the quiet inset band with the normal surface, 1px solid border, radius, padding and no coloured accent', () => {
    for (const selector of [
      '.tldr-band',
      '.tldr-body',
      '.tldr-placeholder',
      '.tldr-band-foot',
      '.tldr-note',
      '.tldr-dot',
      '.tldr-note-updating .tldr-dot',
      '.tldr-note-failed .tldr-dot',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const bandStart = styleSource.indexOf('.tldr-band {');
    const bandRule = styleSource.slice(bandStart, styleSource.indexOf('}', bandStart));
    expect(bandRule).toContain('padding: 12px 14px;');
    expect(bandRule).toContain('border: 1px solid var(--border);');
    expect(bandRule).toContain('border-radius: 8px;');
    expect(bandRule).toContain('background: var(--surface);');
    expect(bandRule).not.toContain('border-left');
    expect(bandRule).not.toContain('accent');
    expect(styleSource).not.toMatch(/\.tldr-band[^}]*border-left/su);
  });
});

describe('Main pane shells', () => {
  it('declares the Project tab first and the Overview and New Project panes in index.html', () => {
    const ids = [...htmlSource.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids[0]).toBe('tab-project');
    expect(ids).not.toContain('tab-notes');
    expect(htmlSource).toContain('id="project-pane"');
    expect(htmlSource).toContain('id="new-project-pane"');
    expect(htmlSource).not.toContain('id="notes-pane"');
  });
});

describe('Draft Working Directory lock UI', () => {
  it('renders a non-clickable locked chip for a Project target with no Change or Browse affordance', () => {
    const render = functionBody(rendererSource, 'renderDraftPane');
    expect(render).toContain('if (draftProjection.locked) {');
    expect(render).toContain("createElement('div', 'dir-chip dir-chip-locked')");
    expect(render).toContain("lockedChip.id = 'working-dir-chip';");
    expect(render).toContain("lockedChip.setAttribute('aria-disabled', 'true');");
    expect(render).toContain('draftProjection.lockTitle');
    expect(render).toContain(
      "createElement('span', 'dir-locked', draftProjection.lockedLabel ?? 'Locked')",
    );
    expect(render).toContain('lockedChip.append(');
    const lockedBranch = render.slice(
      render.indexOf('if (draftProjection.locked) {'),
      render.indexOf('} else {', render.indexOf('if (draftProjection.locked) {')),
    );
    expect(lockedBranch).not.toContain('dir-change');
    expect(lockedBranch).not.toContain('aria-haspopup');
    expect(lockedBranch).not.toContain("addEventListener('click'");
  });

  it('keeps the Ungrouped chooser and blocks the chooser while locked', () => {
    const render = functionBody(rendererSource, 'renderDraftPane');
    expect(render).toContain("draftProjection.chosen ? 'Change…' : 'Browse…'");
    const chooser = functionBody(rendererSource, 'renderDirChooser');
    expect(chooser).toContain(
      'if (!dirChooserOpen || draftUi.draft === null || draftIsLocked()) {',
    );
    expect(functionBody(rendererSource, 'chooseDraftWorkingDirectory')).toContain(
      'draftIsLocked()',
    );
    expect(functionBody(rendererSource, 'browseForDraftWorkingDirectory')).toContain(
      'draftIsLocked()',
    );
  });

  it('sends and prepares the effective Project Directory for a locked Draft', () => {
    expect(rendererSource).toContain('function currentDraftWorkingDirectory(): string | null');
    expect(functionBody(rendererSource, 'currentDraftWorkingDirectory')).toContain(
      'projectDraft(draft, catalog.projects).effectiveWorkingDirectory',
    );
    const send = functionBody(rendererSource, 'sendDraftFromUi');
    expect(send).toContain('projectDraft(latest, catalog.projects)');
    expect(send).toContain('latestProjection.effectiveWorkingDirectory');
    expect(send).toContain('workingDirectory: effectiveWorkingDirectory,');
    expect(send).toContain('canSendDraft(latest, catalog.projects)');
    expect(functionBody(rendererSource, 'updateDraftSendState')).toContain(
      'canSendDraft(draftUi.draft, catalog.projects)',
    );
    const retarget = functionBody(rendererSource, 'setDraftTarget');
    expect(retarget).toContain('currentDraftWorkingDirectory()');
    expect(retarget).toContain('syncDraftCommandsOnDirectoryChange(previousDirectory);');
  });

  it('lists only compatible Projects in Move to Project and excludes legacy and archived targets', () => {
    expect(rendererSource).toContain('moveToProjectCompatibility(catalog.projects, session)');
    const compatibility = moveToProjectCompatibility(
      [
        {
          id: 'p_payout',
          name: 'Payout',
          archived: false,
          directory: PROJECT_DIRECTORY,
          branch: PROJECT_BRANCH,
        },
        { id: 'p_legacy', name: 'Legacy', archived: false, directory: null, branch: null },
        {
          id: 'p_archived',
          name: 'Archived',
          archived: true,
          directory: PROJECT_DIRECTORY,
          branch: PROJECT_BRANCH,
        },
        {
          id: 'p_other',
          name: 'Other',
          archived: false,
          directory: '/work/other',
          branch: 'feat/amber-lisbon-otter',
        },
      ],
      { workingDirectory: PROJECT_DIRECTORY, projectId: null },
    );
    expect(compatibility.projects.map((entry) => [entry.id, entry.allowed])).toEqual([
      ['p_payout', true],
    ]);
    expect(compatibility.ungroupedAllowed).toBe(true);
  });

  it('projects the Draft lock state from the shared Draft module', () => {
    const projects = [
      {
        id: 'p_payout',
        name: 'Payout',
        archived: false,
        directory: PROJECT_DIRECTORY,
        branch: PROJECT_BRANCH,
      },
      { id: 'p_legacy', name: 'Legacy', archived: false, directory: null, branch: null },
    ];
    const locked = projectDraft(setDraftTargetProject(EMPTY_DRAFT, 'p_payout'), projects);
    expect(locked.locked).toBe(true);
    expect(locked.lockedLabel).toBe(DRAFT_WORKING_DIRECTORY_LOCKED_LABEL);
    expect(locked.effectiveWorkingDirectory).toBe(PROJECT_DIRECTORY);
    expect(locked.projectOptions.map((option) => option.id)).toEqual(['p_payout', null]);
  });
});

describe('Project Overview and New Project styles', () => {
  it('defines the document column, card, badge and New Project styles with theme tokens', () => {
    for (const selector of [
      '.project-pane',
      '.overview-doc',
      '.doc-top',
      '.doc-title',
      '.doc-top-actions',
      '.branch-line',
      '.branch-pill',
      '.copy-btn',
      '.dir-line',
      '.dir-label',
      '.doc-section',
      '.sec-head',
      '.sec-title',
      '.sec-meta',
      '.note-area',
      '.pr-stack',
      '.pr-card',
      '.pr-card.is-merged',
      '.pr-card.is-conflict',
      '.pr-card.is-empty',
      '.pr-top',
      '.repo-name',
      '.badge',
      '.badge-draft',
      '.badge-ready',
      '.badge-merged',
      '.badge-conflict',
      '.pr-title-row',
      '.pr-title',
      '.pr-num',
      '.pr-branches',
      '.pr-arrow',
      '.pr-foot',
      '.pr-updated',
      '.pr-link',
      '.pr-nopr',
      '.conflict-title',
      '.conflict-body',
      '.repos-empty',
      '.repos-unavailable',
      '.new-project-pane',
      '.new-project-page',
      '.create-top',
      '.create-title',
      '.create-sub',
      '.create-content',
      '.create-form',
      '.new-project-field',
      '.new-project-label',
      '.new-project-input',
      '.new-project-note',
      '.field-hint',
      '.field-error',
      '.path-row',
      '.path-field',
      '.branch-row',
      '.create-foot',
      '.create-error',
      '.dir-chip-locked',
      '.dir-locked',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(styleSource).not.toContain('.notes-pane');
    expect(styleSource).not.toContain('.project-note-page');
  });

  it('keeps the Overview document column and New Project layout matching the prototype geometry', () => {
    const docRule = styleSource.slice(styleSource.indexOf('.overview-doc {'));
    expect(docRule).toContain('max-width: 760px;');
    expect(docRule).toContain('margin: 0 auto;');
    const editorRule = styleSource.slice(styleSource.indexOf('.note-area {'));
    expect(editorRule).toContain('resize: vertical;');
    const lockedRule = styleSource.slice(styleSource.indexOf('.dir-chip-locked {'));
    expect(lockedRule).toContain('cursor: default;');
  });
});
