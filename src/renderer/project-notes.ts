import {
  PROJECT_NOTE_FOOTER,
  PROJECT_NOTE_HEADING,
  PROJECT_NOTE_SAVE_DEBOUNCE_MS,
  PROJECT_NOTE_STATUS_SAVING,
  projectNoteAriaLabel,
  projectNotePlaceholder,
  projectNoteStatus,
  projectNoteSubtitle,
} from '../shared/project-note';
import type { ProjectRecord } from '../shared/project';

export interface ProjectNotesModel {
  readonly project: ProjectRecord | null;
}

export interface ProjectNotesPaneOptions {
  readonly save: (projectId: string, notes: string) => Promise<boolean>;
}

export interface ProjectNotesPane {
  render(model: ProjectNotesModel): void;
  flushPending(): Promise<void>;
  forgetProject(projectId: string): void;
  clear(): void;
}

interface PendingNote {
  readonly projectId: string;
  readonly notes: string;
}

interface NoteElements {
  readonly pillLabel: HTMLElement;
  readonly subtitle: HTMLElement;
  readonly status: HTMLElement;
  readonly editor: HTMLTextAreaElement;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className.length > 0) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

export function createProjectNotesPane(
  pane: HTMLElement,
  options: ProjectNotesPaneOptions,
): ProjectNotesPane {
  let renderedProjectId: string | null = null;
  let currentProject: ProjectRecord | null = null;
  let elements: NoteElements | null = null;
  let pending: PendingNote | null = null;
  let timer: number | null = null;
  const savingProjects = new Map<string, number>();

  function clearTimer(): void {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  function pendingFor(projectId: string): PendingNote | null {
    return pending?.projectId === projectId ? pending : null;
  }

  function statusText(project: ProjectRecord): string {
    const currentPending = pendingFor(project.id);
    if (currentPending !== null || (savingProjects.get(project.id) ?? 0) > 0) {
      return PROJECT_NOTE_STATUS_SAVING;
    }
    const notes = elements?.editor.value ?? project.notes;
    return projectNoteStatus(notes, false);
  }

  function updateStatusDom(): void {
    if (elements === null || currentProject === null) {
      return;
    }
    elements.status.textContent = statusText(currentProject);
  }

  async function flush(): Promise<void> {
    clearTimer();
    const target = pending;
    if (target === null) {
      return;
    }
    pending = null;
    savingProjects.set(target.projectId, (savingProjects.get(target.projectId) ?? 0) + 1);
    updateStatusDom();
    let ok = false;
    try {
      ok = await options.save(target.projectId, target.notes);
    } catch {
      ok = false;
    }
    const remaining = (savingProjects.get(target.projectId) ?? 1) - 1;
    if (remaining <= 0) {
      savingProjects.delete(target.projectId);
    } else {
      savingProjects.set(target.projectId, remaining);
    }
    if (!ok && pendingFor(target.projectId) === null && renderedProjectId === target.projectId) {
      pending = target;
    }
    updateStatusDom();
  }

  function scheduleSave(): void {
    clearTimer();
    timer = window.setTimeout(() => {
      timer = null;
      if (pending === null) {
        return;
      }
      void flush();
    }, PROJECT_NOTE_SAVE_DEBOUNCE_MS);
  }

  function buildElements(project: ProjectRecord): NoteElements {
    const page = el('div', 'project-note-page');
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-label', PROJECT_NOTE_HEADING);
    const inner = el('div', 'project-note-inner');
    const head = el('header', 'project-note-head');
    const headText = el('div', 'project-note-head-text');
    const titleRow = el('div', 'project-note-title-row');
    const title = el('h2', 'project-note-title', PROJECT_NOTE_HEADING);
    const pill = el('span', 'project-pill');
    pill.title = 'Project';
    const pillDot = el('span', 'pill-dot');
    pillDot.setAttribute('aria-hidden', 'true');
    const pillLabel = el('span', 'pill-label', project.name);
    pill.append(pillDot, pillLabel);
    titleRow.append(title, pill);
    const subtitle = el('p', 'project-note-sub', projectNoteSubtitle(project.name));
    headText.append(titleRow, subtitle);
    const status = el('span', 'project-note-status');
    status.dataset['projectNoteStatus'] = 'true';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    head.append(headText, status);
    const card = el('div', 'project-note-card');
    const editor = el('textarea', 'project-note-editor');
    editor.id = 'project-note-editor';
    editor.dataset['projectNoteEditor'] = 'true';
    editor.spellcheck = true;
    editor.value = pending?.projectId === project.id ? pending.notes : project.notes;
    const footer = el('p', 'project-note-foot', PROJECT_NOTE_FOOTER);
    card.append(editor);
    inner.append(head, card, footer);
    page.append(inner);
    pane.replaceChildren(page);
    return { pillLabel, subtitle, status, editor };
  }

  function wireEditor(editor: HTMLTextAreaElement, projectId: string): void {
    editor.addEventListener('input', () => {
      if (renderedProjectId === null || renderedProjectId !== projectId) {
        return;
      }
      pending = { projectId, notes: editor.value };
      if (elements !== null) {
        elements.status.textContent = PROJECT_NOTE_STATUS_SAVING;
      }
      scheduleSave();
    });
    editor.addEventListener('blur', () => {
      if (pendingFor(projectId) !== null) {
        void flush();
      }
    });
  }

  function syncCopy(project: ProjectRecord): void {
    if (elements === null) {
      return;
    }
    if (elements.pillLabel.textContent !== project.name) {
      elements.pillLabel.textContent = project.name;
    }
    const subtitle = projectNoteSubtitle(project.name);
    if (elements.subtitle.textContent !== subtitle) {
      elements.subtitle.textContent = subtitle;
    }
    const placeholder = projectNotePlaceholder(project.name);
    if (elements.editor.placeholder !== placeholder) {
      elements.editor.placeholder = placeholder;
    }
    const ariaLabel = projectNoteAriaLabel(project.name);
    if (elements.editor.getAttribute('aria-label') !== ariaLabel) {
      elements.editor.setAttribute('aria-label', ariaLabel);
    }
  }

  return {
    render(model: ProjectNotesModel): void {
      const project = model.project;
      currentProject = project;
      if (project === null) {
        pane.hidden = true;
        pane.replaceChildren();
        elements = null;
        renderedProjectId = null;
        return;
      }
      pane.hidden = false;
      if (renderedProjectId !== project.id) {
        if (pending !== null && pending.projectId !== project.id) {
          void flush();
        }
        clearTimer();
        elements = buildElements(project);
        wireEditor(elements.editor, project.id);
        renderedProjectId = project.id;
      }
      syncCopy(project);
      if (elements !== null) {
        const focused = document.activeElement === elements.editor;
        const localPending = pendingFor(project.id) !== null;
        if (!focused && !localPending && elements.editor.value !== project.notes) {
          elements.editor.value = project.notes;
        }
      }
      updateStatusDom();
    },
    flushPending(): Promise<void> {
      return flush();
    },
    forgetProject(projectId: string): void {
      if (pending?.projectId === projectId) {
        clearTimer();
        pending = null;
      }
      if (renderedProjectId === projectId) {
        clearTimer();
        pending = null;
        elements = null;
        renderedProjectId = null;
        pane.replaceChildren();
      }
    },
    clear(): void {
      pane.replaceChildren();
      elements = null;
      renderedProjectId = null;
    },
  };
}
