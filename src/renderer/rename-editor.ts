import { SESSION_TITLE_MAX_LENGTH } from '../shared/session';
import { projectName } from '../shared/sidebar';
import { findSessionRow, focusSessionRow, wrapIndex } from './dom';
import {
  RENAME_FAILED_ERROR,
  renameCounterLabel,
  renameDismissAllowed,
  resolveRenameSaveOutcome,
  resolveRenameSubmission,
  validateRenameDraft,
} from './rename';

export interface RenameEditorSession {
  readonly id: string;
  readonly title: string;
  readonly project: string;
}

export interface RenameEditorOptions {
  readonly sessionById: (sessionId: string) => RenameEditorSession | undefined;
  readonly renameSession: (sessionId: string, title: string) => Promise<boolean>;
  readonly onRowFocusRestored?: (sessionId: string) => void;
}

export interface RenameEditorController {
  open(sessionId: string): void;
  close(): void;
  render(): void;
  isOpen(): boolean;
}

interface RenameEditorState {
  readonly sessionId: string;
  draft: string;
  saving: boolean;
  failed: boolean;
}

interface RenameEditorElements {
  readonly popover: HTMLDivElement;
  readonly subtitle: HTMLSpanElement;
  readonly input: HTMLInputElement;
  readonly error: HTMLSpanElement;
  readonly counter: HTMLSpanElement;
  readonly cancel: HTMLButtonElement;
  readonly save: HTMLButtonElement;
}

const VIEWPORT_MARGIN = 8;
const POPOVER_OFFSET = 16;
const POINTER_INSET = 14;
const POPOVER_FALLBACK_WIDTH = 300;
const POPOVER_FALLBACK_HEIGHT = 150;
const FOCUSABLE_SELECTOR =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';

function isInsidePopover(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.rename-popover') !== null;
}

function isFocusKept(element: Element | null): boolean {
  return (
    element instanceof HTMLElement &&
    element !== document.body &&
    element.matches(FOCUSABLE_SELECTOR)
  );
}

export function createRenameEditor(options: RenameEditorOptions): RenameEditorController {
  let current: RenameEditorState | null = null;
  let elements: RenameEditorElements | null = null;

  function removeEditor(): void {
    elements?.popover.remove();
    elements = null;
    current = null;
  }

  function position(): void {
    const state = current;
    const els = elements;
    if (state === null || els === null) {
      return;
    }
    const row = findSessionRow(state.sessionId);
    if (row === null) {
      return;
    }
    const rowRect = row.getBoundingClientRect();
    const popRect = els.popover.getBoundingClientRect();
    const width = popRect.width > 0 ? popRect.width : POPOVER_FALLBACK_WIDTH;
    const height = popRect.height > 0 ? popRect.height : POPOVER_FALLBACK_HEIGHT;
    const anchorY = rowRect.top + rowRect.height / 2;
    let left = rowRect.right + POPOVER_OFFSET;
    if (left + width > window.innerWidth - VIEWPORT_MARGIN) {
      left = window.innerWidth - width - VIEWPORT_MARGIN;
    }
    left = Math.max(VIEWPORT_MARGIN, left);
    let top = anchorY - height / 2;
    top = Math.max(VIEWPORT_MARGIN, Math.min(top, window.innerHeight - height - VIEWPORT_MARGIN));
    const pointerY = Math.max(POINTER_INSET, Math.min(height - POINTER_INSET, anchorY - top));
    els.popover.style.left = `${String(left)}px`;
    els.popover.style.top = `${String(top)}px`;
    els.popover.style.setProperty('--pointer-y', `${String(pointerY)}px`);
  }

  function applyState(): void {
    const state = current;
    const els = elements;
    if (state === null || els === null) {
      return;
    }
    const validation = validateRenameDraft(state.draft);
    const error = validation.error ?? (state.failed ? RENAME_FAILED_ERROR : null);
    if (els.input.value !== state.draft) {
      els.input.value = state.draft;
    }
    els.input.setAttribute('aria-invalid', String(error !== null));
    els.input.classList.toggle('invalid', error !== null);
    els.error.textContent = error ?? '';
    els.error.hidden = error === null;
    els.counter.textContent = renameCounterLabel(state.draft);
    els.cancel.disabled = state.saving;
    els.save.disabled = state.saving || !validation.canSave;
    position();
  }

  function restoreRowFocus(sessionId: string): void {
    if (focusSessionRow(sessionId)) {
      options.onRowFocusRestored?.(sessionId);
    }
  }

  function close(): void {
    if (current === null || !renameDismissAllowed(current.saving)) {
      return;
    }
    const { sessionId } = current;
    removeEditor();
    restoreRowFocus(sessionId);
  }

  function restoreRowFocusAfterOutsideClick(sessionId: string): void {
    let timer: number | null = null;
    const restore = (): void => {
      document.removeEventListener('click', restore, true);
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (!isFocusKept(document.activeElement)) {
        restoreRowFocus(sessionId);
      }
    };
    timer = window.setTimeout(restore, 0);
    document.addEventListener('click', restore, true);
  }

  function cycleFocus(backward: boolean): void {
    const els = elements;
    if (els === null) {
      return;
    }
    const order: HTMLElement[] = [els.input];
    if (!els.cancel.disabled) {
      order.push(els.cancel);
    }
    if (!els.save.disabled) {
      order.push(els.save);
    }
    const activeIndex = order.findIndex((element) => element === document.activeElement);
    const offset = backward ? -1 : 1;
    const nextIndex =
      activeIndex === -1
        ? backward
          ? order.length - 1
          : 0
        : wrapIndex(activeIndex, order.length, offset);
    order[nextIndex]?.focus();
  }

  async function commit(): Promise<void> {
    const state = current;
    if (state === null || state.saving) {
      return;
    }
    const session = options.sessionById(state.sessionId);
    if (session === undefined) {
      removeEditor();
      return;
    }
    const submission = resolveRenameSubmission(state.draft, session.title);
    if (submission.kind === 'invalid') {
      applyState();
      elements?.input.focus({ preventScroll: true });
      return;
    }
    if (submission.kind === 'unchanged') {
      close();
      return;
    }
    state.saving = true;
    state.failed = false;
    applyState();
    let ok = false;
    try {
      ok = await options.renameSession(state.sessionId, submission.title);
    } catch {
      ok = false;
    }
    if (current !== state) {
      return;
    }
    state.saving = false;
    const outcome = resolveRenameSaveOutcome(
      ok,
      options.sessionById(state.sessionId) !== undefined,
    );
    if (outcome === 'close') {
      close();
      return;
    }
    if (outcome === 'discard') {
      removeEditor();
      return;
    }
    state.failed = true;
    applyState();
    elements?.input.focus({ preventScroll: true });
  }

  function buildElements(state: RenameEditorState, project: string): RenameEditorElements {
    const popover = document.createElement('div');
    popover.className = 'rename-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Rename session');

    const head = document.createElement('div');
    head.className = 'rename-popover-head';
    const title = document.createElement('span');
    title.className = 'rename-popover-title';
    title.textContent = 'Rename session';
    const subtitle = document.createElement('span');
    subtitle.className = 'rename-popover-sub';
    subtitle.textContent = projectName(project);
    subtitle.title = project;
    head.append(title, subtitle);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-popover-input';
    input.setAttribute('aria-label', 'Session name');
    input.maxLength = SESSION_TITLE_MAX_LENGTH;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.value = state.draft;
    input.addEventListener('input', () => {
      if (current === null) {
        return;
      }
      current.draft = input.value;
      current.failed = false;
      applyState();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        void commit();
      }
    });

    const foot = document.createElement('div');
    foot.className = 'rename-popover-foot';
    const error = document.createElement('span');
    error.className = 'rename-error';
    error.hidden = true;
    const counter = document.createElement('span');
    counter.className = 'rename-counter';
    foot.append(error, counter);

    const actions = document.createElement('div');
    actions.className = 'rename-popover-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => {
      close();
    });
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-primary';
    save.textContent = 'Save';
    save.addEventListener('click', () => {
      void commit();
    });
    actions.append(cancel, save);

    popover.append(head, input, foot, actions);
    return { popover, subtitle, input, error, counter, cancel, save };
  }

  function open(sessionId: string): void {
    if (current !== null && !renameDismissAllowed(current.saving)) {
      return;
    }
    const session = options.sessionById(sessionId);
    if (session === undefined) {
      return;
    }
    removeEditor();
    const state: RenameEditorState = {
      sessionId: session.id,
      draft: session.title,
      saving: false,
      failed: false,
    };
    const els = buildElements(state, session.project);
    current = state;
    elements = els;
    document.body.append(els.popover);
    applyState();
    els.input.focus({ preventScroll: true });
    els.input.select();
  }

  function render(): void {
    const state = current;
    if (state === null) {
      return;
    }
    const session = options.sessionById(state.sessionId);
    if (session === undefined || findSessionRow(state.sessionId) === null) {
      if (renameDismissAllowed(state.saving)) {
        removeEditor();
      }
      return;
    }
    if (elements !== null) {
      elements.subtitle.textContent = projectName(session.project);
      elements.subtitle.title = session.project;
    }
    position();
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (current === null || isInsidePopover(event.target)) {
        return;
      }
      if (!renameDismissAllowed(current.saving)) {
        return;
      }
      const { sessionId } = current;
      close();
      restoreRowFocusAfterOutsideClick(sessionId);
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (current === null) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        cycleFocus(event.shiftKey);
      }
    },
    true,
  );

  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);

  return {
    open,
    close,
    render,
    isOpen: () => current !== null,
  };
}
