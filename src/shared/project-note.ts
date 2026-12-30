export const PROJECT_NOTE_TAB_LABEL = 'Notes';
export const PROJECT_NOTE_HEADING = 'Notes';
export const PROJECT_NOTE_FOOTER = 'Project Note · visible on this Project only';
export const PROJECT_NOTE_SAVE_DEBOUNCE_MS = 350;
export const PROJECT_NOTE_STATUS_EMPTY = 'No note yet';
export const PROJECT_NOTE_STATUS_SAVING = 'Saving…';
export const PROJECT_NOTE_STATUS_SAVED = 'Saved';

export function projectNoteSubtitle(projectName: string): string {
  return `Free-form notes for ${projectName}. Saved automatically; not tied to any Session. The retro skill can look at these notes.`;
}

export function projectNotePlaceholder(projectName: string): string {
  return `Write a note for ${projectName}…`;
}

export function projectNoteAriaLabel(projectName: string): string {
  return `Project Note for ${projectName}`;
}

export function projectNoteStatus(notes: string, pending: boolean): string {
  if (pending) {
    return PROJECT_NOTE_STATUS_SAVING;
  }
  return notes.trim().length > 0 ? PROJECT_NOTE_STATUS_SAVED : PROJECT_NOTE_STATUS_EMPTY;
}
