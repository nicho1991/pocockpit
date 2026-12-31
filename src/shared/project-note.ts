export const PROJECT_NOTE_SAVE_DEBOUNCE_MS = 350;
export const PROJECT_NOTE_STATUS_EMPTY = 'No note yet';
export const PROJECT_NOTE_STATUS_SAVING = 'Saving…';
export const PROJECT_NOTE_STATUS_SAVED = 'Saved';

export function projectNoteAriaLabel(projectName: string): string {
  return `Project Note for ${projectName}`;
}

export function projectNoteStatus(notes: string, pending: boolean): string {
  if (pending) {
    return PROJECT_NOTE_STATUS_SAVING;
  }
  return notes.trim().length > 0 ? PROJECT_NOTE_STATUS_SAVED : PROJECT_NOTE_STATUS_EMPTY;
}
