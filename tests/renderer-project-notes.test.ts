import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  PROJECT_OVERVIEW_NOTE_HEADING,
  PROJECT_OVERVIEW_NOTE_META,
  PROJECT_OVERVIEW_NOTE_PLACEHOLDER,
} from '../src/shared/project-overview';
import {
  PROJECT_NOTE_SAVE_DEBOUNCE_MS,
  PROJECT_NOTE_STATUS_EMPTY,
  PROJECT_NOTE_STATUS_SAVED,
  PROJECT_NOTE_STATUS_SAVING,
  projectNoteAriaLabel,
  projectNoteStatus,
} from '../src/shared/project-note';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const notesSource = readFileSync(path.join(root, 'src/renderer/project-notes.ts'), 'utf8');
const noteSharedSource = readFileSync(path.join(root, 'src/shared/project-note.ts'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');
const sessionBridgeSource = readFileSync(path.join(root, 'src/main/session-bridge.ts'), 'utf8');

describe('Project Note exact copy and states', () => {
  it('uses the settled Overview heading, Editable meta and placeholder', () => {
    expect(PROJECT_OVERVIEW_NOTE_HEADING).toBe('Project Note');
    expect(PROJECT_OVERVIEW_NOTE_META).toBe('Editable');
    expect(PROJECT_OVERVIEW_NOTE_PLACEHOLDER).toBe('Add a note for this Project…');
    expect(projectNoteAriaLabel('Acme')).toBe('Project Note for Acme');
    expect(PROJECT_NOTE_SAVE_DEBOUNCE_MS).toBe(350);
  });

  it('retires the Notes tab copy and keeps only the shared note statuses', () => {
    expect(noteSharedSource).not.toContain('PROJECT_NOTE_TAB_LABEL');
    expect(noteSharedSource).not.toContain('PROJECT_NOTE_HEADING');
    expect(noteSharedSource).not.toContain('PROJECT_NOTE_FOOTER');
    expect(noteSharedSource).not.toContain('projectNoteSubtitle');
    expect(noteSharedSource).not.toContain('projectNotePlaceholder');
    expect(noteSharedSource).not.toContain("'Notes'");
    expect(rendererSource).not.toContain('replaces the old Notes tab');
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
});

describe('Notes tab retirement', () => {
  it('removes the Notes tab button and pane from the main shell', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual([
      'tab-project',
      'tab-conversation',
      'tab-questions',
      'tab-artifacts',
      'tab-sandboxes',
      'tab-terminal',
    ]);
    expect(html).not.toContain('id="tab-notes"');
    expect(html).not.toContain('id="notes-pane"');
    expect(html).not.toContain('Notes');
    expect(rendererSource).not.toContain('tab-notes');
    expect(rendererSource).not.toContain('notes-pane');
    expect(rendererSource).not.toContain('PROJECT_NOTE_TAB_LABEL');
    expect(rendererSource).not.toContain('hideNotesPane');
    expect(rendererSource).not.toContain('renderNotesPane');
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
    expect(rendererSource).toContain('void projectOverviewPane.flushPending();');
    const select = rendererSource.slice(
      rendererSource.indexOf('function selectRailGroup'),
      rendererSource.indexOf('function selectedGroupProjectId'),
    );
    expect(select).toContain('void projectOverviewPane.flushPending();');
    expect(rendererSource).toContain("window.addEventListener('beforeunload', () => {");
    expect(rendererSource).toContain('void projectOverviewPane.flushPending();');
    expect(rendererSource).toContain('projectOverviewPane.forgetProject(projectId);');
  });

  it('does not rebuild the editor or clobber the focused textarea while typing', () => {
    expect(notesSource).toContain('if (renderedProjectId !== binding.projectId) {');
    expect(notesSource).toContain('const focused = document.activeElement === elements.editor;');
    expect(notesSource).toContain('const localPending = pendingFor(binding.projectId) !== null;');
    expect(notesSource).toContain(
      'if (!focused && !localPending && elements.editor.value !== binding.notes) {',
    );
    expect(notesSource).not.toContain('pane.replaceChildren');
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

  it('keeps the Overview note placeholder and aria label in sync without touching the value on rename', () => {
    expect(notesSource).toContain('elements.editor.placeholder = binding.placeholder;');
    expect(notesSource).toContain("elements.editor.setAttribute('aria-label', binding.ariaLabel);");
    expect(notesSource).toContain('elements.status.textContent = PROJECT_NOTE_STATUS_SAVING;');
  });
});
