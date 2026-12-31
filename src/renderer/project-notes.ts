import {
  PROJECT_NOTE_SAVE_DEBOUNCE_MS,
  PROJECT_NOTE_STATUS_SAVING,
  projectNoteStatus,
} from '../shared/project-note';

export interface ProjectNoteAutosaveOptions {
  readonly save: (projectId: string, notes: string) => Promise<boolean>;
}

export interface ProjectNoteBinding {
  readonly projectId: string;
  readonly notes: string;
  readonly placeholder: string;
  readonly ariaLabel: string;
  readonly editor: HTMLTextAreaElement;
  readonly status: HTMLElement;
}

export interface ProjectNoteAutosave {
  sync(binding: ProjectNoteBinding): void;
  flushPending(): Promise<void>;
  forgetProject(projectId: string): void;
  detach(): void;
}

interface PendingNote {
  readonly projectId: string;
  readonly notes: string;
}

interface NoteElements {
  readonly editor: HTMLTextAreaElement;
  readonly status: HTMLElement;
}

export function createProjectNoteAutosave(
  options: ProjectNoteAutosaveOptions,
): ProjectNoteAutosave {
  let renderedProjectId: string | null = null;
  let currentProjectId: string | null = null;
  let currentNotes = '';
  let elements: NoteElements | null = null;
  let wiredEditor: HTMLTextAreaElement | null = null;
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

  function statusText(projectId: string, notes: string): string {
    if (pendingFor(projectId) !== null || (savingProjects.get(projectId) ?? 0) > 0) {
      return PROJECT_NOTE_STATUS_SAVING;
    }
    const value = renderedProjectId === projectId ? (elements?.editor.value ?? notes) : notes;
    return projectNoteStatus(value, false);
  }

  function updateStatusDom(): void {
    if (elements === null || currentProjectId === null) {
      return;
    }
    elements.status.textContent = statusText(currentProjectId, currentNotes);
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

  function wireEditor(editor: HTMLTextAreaElement): void {
    if (wiredEditor === editor) {
      return;
    }
    wiredEditor = editor;
    editor.addEventListener('input', () => {
      const projectId = renderedProjectId;
      if (projectId === null) {
        return;
      }
      pending = { projectId, notes: editor.value };
      if (elements !== null) {
        elements.status.textContent = PROJECT_NOTE_STATUS_SAVING;
      }
      scheduleSave();
    });
    editor.addEventListener('blur', () => {
      const projectId = renderedProjectId;
      if (projectId !== null && pendingFor(projectId) !== null) {
        void flush();
      }
    });
  }

  return {
    sync(binding: ProjectNoteBinding): void {
      if (renderedProjectId !== binding.projectId) {
        if (pending !== null && pending.projectId !== binding.projectId) {
          void flush();
          clearTimer();
        }
        renderedProjectId = binding.projectId;
      }
      currentProjectId = binding.projectId;
      currentNotes = binding.notes;
      elements = { editor: binding.editor, status: binding.status };
      const freshEditor = wiredEditor !== binding.editor;
      wireEditor(binding.editor);
      if (elements.editor.placeholder !== binding.placeholder) {
        elements.editor.placeholder = binding.placeholder;
      }
      if (elements.editor.getAttribute('aria-label') !== binding.ariaLabel) {
        elements.editor.setAttribute('aria-label', binding.ariaLabel);
      }
      const focused = document.activeElement === elements.editor;
      const localPending = pendingFor(binding.projectId) !== null;
      if (freshEditor) {
        elements.editor.value = localPending && pending !== null ? pending.notes : binding.notes;
      } else if (!focused && !localPending && elements.editor.value !== binding.notes) {
        elements.editor.value = binding.notes;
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
        renderedProjectId = null;
        currentProjectId = null;
        elements = null;
      }
    },
    detach(): void {
      elements = null;
      currentProjectId = null;
      renderedProjectId = null;
    },
  };
}
