import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  PROJECT_NOTE_FOOTER,
  PROJECT_NOTE_HEADING,
  PROJECT_NOTE_SAVE_DEBOUNCE_MS,
  PROJECT_NOTE_STATUS_EMPTY,
  PROJECT_NOTE_STATUS_SAVED,
  PROJECT_NOTE_STATUS_SAVING,
  PROJECT_NOTE_TAB_LABEL,
  projectNoteAriaLabel,
  projectNotePlaceholder,
  projectNoteStatus,
  projectNoteSubtitle,
} from '../src/shared/project-note';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const notesSource = readFileSync(path.join(root, 'src/renderer/project-notes.ts'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');
const sessionBridgeSource = readFileSync(path.join(root, 'src/main/session-bridge.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

describe('Project Note exact copy and states', () => {
  it('uses the exact tab, heading, subtitle, placeholder, statuses and footer copy', () => {
    expect(PROJECT_NOTE_TAB_LABEL).toBe('Notes');
    expect(PROJECT_NOTE_HEADING).toBe('Notes');
    expect(projectNoteSubtitle('Acme')).toBe(
      'Free-form notes for Acme. Saved automatically; not tied to any Session. The retro skill can look at these notes.',
    );
    expect(projectNotePlaceholder('Acme')).toBe('Write a note for Acme…');
    expect(projectNoteAriaLabel('Acme')).toBe('Project Note for Acme');
    expect(PROJECT_NOTE_FOOTER).toBe('Project Note · visible on this Project only');
    expect(PROJECT_NOTE_SAVE_DEBOUNCE_MS).toBe(350);
  });

  it('reports No note yet for empty or whitespace-only notes and Saved otherwise', () => {
    expect(projectNoteStatus('', false)).toBe('No note yet');
    expect(projectNoteStatus('   \n\t ', false)).toBe('No note yet');
    expect(projectNoteStatus('Some notes', false)).toBe('Saved');
    expect(projectNoteStatus('Some notes', true)).toBe('Saving…');
    expect(PROJECT_NOTE_STATUS_EMPTY).toBe('No note yet');
    expect(PROJECT_NOTE_STATUS_SAVING).toBe('Saving…');
    expect(PROJECT_NOTE_STATUS_SAVED).toBe('Saved');
  });

  it('renders the Notes page with the Project pill, subtitle, status, editor and footer', () => {
    expect(notesSource).toContain('projectNoteSubtitle(project.name)');
    expect(notesSource).toContain('projectNotePlaceholder(project.name)');
    expect(notesSource).toContain('projectNoteAriaLabel(project.name)');
    expect(notesSource).toContain('PROJECT_NOTE_HEADING');
    expect(notesSource).toContain('PROJECT_NOTE_FOOTER');
    expect(notesSource).toContain("el('span', 'project-pill')");
    expect(notesSource).toContain("el('span', 'pill-dot')");
    expect(notesSource).toContain("el('span', 'pill-label', project.name)");
    expect(notesSource).toContain("el('textarea', 'project-note-editor')");
    expect(notesSource).toContain("editor.dataset['projectNoteEditor'] = 'true'");
    expect(notesSource).toContain("status.dataset['projectNoteStatus'] = 'true'");
    expect(notesSource).toContain("el('p', 'project-note-foot', PROJECT_NOTE_FOOTER)");
  });
});

describe('Notes main tab shell and visibility', () => {
  it('declares the Notes tab after Sandboxes and the Notes pane hidden by default', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual([
      'tab-terminal',
      'tab-artifacts',
      'tab-questions',
      'tab-sandboxes',
      'tab-notes',
    ]);
    expect(html).toMatch(/id="tab-notes"[^>]*hidden/u);
    expect(html).toContain('id="notes-pane"');
    expect(html).toContain('class="notes-pane"');
    expect(html.indexOf('id="tab-sandboxes"')).toBeLessThan(html.indexOf('id="tab-notes"'));
  });

  it('shows Notes only for the selected Project and falls back to Terminal for Ungrouped', () => {
    expect(rendererSource).toContain('createProjectNotesPane(notesPane,');
    expect(rendererSource).toContain("const notesTab = getButton('tab-notes');");
    expect(rendererSource).toContain("const notesPane = getElement('notes-pane');");
    expect(rendererSource).toContain('projectSelected: selectedProject !== null');
    expect(rendererSource).toContain('notesTab.hidden = !visibility.notesEnabled;');
    expect(rendererSource).toContain(
      'resolveMainTab(\n    activeMainTab,\n    visibility.artifactsEnabled,\n    visibility.questionsEnabled,\n    visibility.notesEnabled,\n  )',
    );
    expect(rendererSource).toContain(
      'if (resolvedTab !== activeMainTab) {\n    activeMainTab = resolvedTab;\n  }',
    );
    expect(rendererSource).toContain("notesTab.classList.toggle('active', activeTab === 'notes');");
    expect(rendererSource).toContain(
      "notesTab.setAttribute('aria-selected', String(activeTab === 'notes'));",
    );
  });

  it('hides all main tabs during a Draft Session and returns to Terminal', () => {
    const sync = rendererSource.slice(
      rendererSource.indexOf('function syncMainPane'),
      rendererSource.indexOf('type ArtifactIconShape'),
    );
    expect(sync).toContain('if (!visibility.visible) {');
    expect(sync).toContain("activeMainTab = 'terminal';");
    expect(sync).toContain('hideNotesPane();');
  });

  it('renders the selected Project Note full page and hides it on other tabs', () => {
    expect(rendererSource).toContain(
      'catalog.projects.find((project) => project.id === catalog.selectedProjectId) ?? null',
    );
    const sync = rendererSource.slice(
      rendererSource.indexOf('function syncMainPane'),
      rendererSource.indexOf('type ArtifactIconShape'),
    );
    expect(sync).toContain("if (activeTab === 'notes') {");
    expect(sync).toContain('renderNotesPane(selectedProject);');
    expect(sync).toContain('hideNotesPane();');
    expect(rendererSource).toContain('function renderNotesPane(');
    expect(rendererSource).toContain('projectNotesPaneView.render({ project });');
    expect(rendererSource).toContain('projectNotesPaneView.clear();');
  });

  it('styles the full-page Notes shell reusing .project-pill and scrolling inside the editor', () => {
    for (const selector of [
      '.notes-pane',
      '.project-note-page',
      '.project-note-inner',
      '.project-note-head',
      '.project-note-title-row',
      '.project-note-title',
      '.project-note-sub',
      '.project-note-status',
      '.project-note-card',
      '.project-note-editor',
      '.project-note-foot',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const editorRule = styleSource.slice(styleSource.indexOf('.project-note-editor {'));
    expect(editorRule).toContain('overflow: auto;');
    expect(editorRule).toContain('resize: none;');
  });
});

describe('Project Note autosave and flush wiring', () => {
  it('debounces validated saves with the 350ms timer and flushes on textarea blur', () => {
    expect(notesSource).toContain('PROJECT_NOTE_SAVE_DEBOUNCE_MS');
    expect(notesSource).toContain('window.setTimeout(');
    expect(notesSource).toContain('options.save(target.projectId, target.notes)');
    expect(notesSource).toContain("editor.addEventListener('blur'");
    expect(notesSource).toContain('void flush();');
    expect(rendererSource).toContain(
      'save: (projectId, notes) => window.pocockpit.saveProjectNote(projectId, notes),',
    );
  });

  it('flushes pending edits on tab switch, Project switch and window unload', () => {
    expect(rendererSource).toContain('function switchMainTab(tab: MainTab): void {');
    expect(rendererSource).toContain(
      'void projectNotesPaneView.flushPending();\n  archiveView = null;\n  activeMainTab = tab;',
    );
    const select = rendererSource.slice(
      rendererSource.indexOf('function selectRailGroup'),
      rendererSource.indexOf('function selectedGroupProjectId'),
    );
    expect(select).toContain('void projectNotesPaneView.flushPending();');
    expect(rendererSource).toContain("window.addEventListener('beforeunload', () => {");
    expect(rendererSource).toContain('void projectNotesPaneView.flushPending();');
    expect(rendererSource).toContain('projectNotesPaneView.forgetProject(projectId);');
  });

  it('does not rebuild the editor or clobber the focused textarea while typing', () => {
    expect(notesSource).toContain('if (renderedProjectId !== project.id) {');
    expect(notesSource).toContain('const focused = document.activeElement === elements.editor;');
    expect(notesSource).toContain('const localPending = pendingFor(project.id) !== null;');
    expect(notesSource).toContain(
      'if (!focused && !localPending && elements.editor.value !== project.notes) {',
    );
    expect(notesSource).toContain('elements.status.textContent = PROJECT_NOTE_STATUS_SAVING;');
    const renderCase = notesSource.slice(
      notesSource.indexOf('render(model: ProjectNotesModel)'),
      notesSource.indexOf('flushPending(): Promise<void>'),
    );
    expect(renderCase).not.toContain('pane.replaceChildren');
  });

  it('validates Project Note saves in preload and guards the main IPC handler', () => {
    expect(preloadSource).toContain('parseSaveProjectNoteRequest({ projectId, notes })');
    expect(preloadSource).toContain(
      "throw new Error('Refused to send an invalid Project Note payload');",
    );
    expect(preloadSource.indexOf('parseSaveProjectNoteRequest')).toBeLessThan(
      preloadSource.indexOf('IPC_CHANNELS.catalogSaveProjectNote'),
    );
    expect(sessionBridgeSource).toContain('parseSaveProjectNoteRequest(payload)');
    expect(sessionBridgeSource).toContain(
      'manager.saveProjectNote(parsed.projectId, parsed.notes)',
    );
    const handler = sessionBridgeSource.slice(
      sessionBridgeSource.indexOf('ipc.handle(IPC_CHANNELS.catalogSaveProjectNote'),
      sessionBridgeSource.indexOf('ipc.handle(IPC_CHANNELS.catalogMoveSession'),
    );
    expect(handler).toContain('if (!isFromWindow(event.sender, getWindow())) {');
    expect(handler).toContain('return false;');
  });

  it('updates the header pill, subtitle and placeholder without touching the editor value on rename', () => {
    expect(notesSource).toContain('function syncCopy(project: ProjectRecord): void');
    expect(notesSource).toContain('elements.pillLabel.textContent = project.name;');
    expect(notesSource).toContain('elements.subtitle.textContent = subtitle;');
    expect(notesSource).toContain('elements.editor.placeholder = placeholder;');
    expect(notesSource).toContain("elements.editor.setAttribute('aria-label', ariaLabel);");
  });
});
