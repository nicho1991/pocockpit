import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  settingsSectionFor,
} from '../shared/settings';
import type { SettingsSectionId } from '../shared/settings';
import { createElement, wrapIndex } from './dom';

export const SETTINGS_RAIL_BUTTON_ID = 'rail-settings';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface SettingsDialogController {
  toggle(): void;
  isOpen(): boolean;
}

export function applySettingsTriggerState(button: HTMLElement, open: boolean): void {
  const label = open ? 'Close settings' : 'Settings';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', String(open));
  button.classList.toggle('active', open);
}

export function createSettingsDialog(root: HTMLElement): SettingsDialogController {
  let open = false;
  let activeSection: SettingsSectionId = DEFAULT_SETTINGS_SECTION;

  const backdrop = createElement('div', 'modal-backdrop settings-backdrop');
  backdrop.hidden = true;
  const dialog = createElement('div', 'settings-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'settings-title');
  dialog.tabIndex = -1;

  const head = createElement('div', 'settings-head');
  const heading = createElement('h2', '', 'Settings');
  heading.id = 'settings-title';
  const closeButton = createElement('button', 'settings-close', '✕');
  closeButton.type = 'button';
  closeButton.title = 'Close settings (Esc)';
  closeButton.setAttribute('aria-label', 'Close settings');
  closeButton.addEventListener('click', () => {
    closeDialog();
  });
  head.append(heading, closeButton);

  const body = createElement('div', 'settings-dialog-body');
  const nav = createElement('nav', 'settings-nav');
  nav.setAttribute('aria-label', 'Settings sections');
  nav.append(createElement('div', 'settings-nav-label', 'Sections'));
  const sectionButtons = new Map<SettingsSectionId, HTMLButtonElement>();
  for (const section of SETTINGS_SECTIONS) {
    const button = createElement('button', 'settings-section-btn', section.label);
    button.type = 'button';
    button.dataset['section'] = section.id;
    button.addEventListener('click', () => {
      activeSection = section.id;
      renderContent();
    });
    sectionButtons.set(section.id, button);
    nav.append(button);
  }
  const content = createElement('div', 'settings-content');
  body.append(nav, content);
  dialog.append(head, body);
  backdrop.append(dialog);
  root.replaceChildren(backdrop);

  function renderContent(): void {
    for (const [id, button] of sectionButtons) {
      const selected = id === activeSection;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    const section = settingsSectionFor(activeSection);
    const card = createElement('div', 'settings-placeholder-card');
    const mark = createElement('div', 'settings-placeholder-mark', '∅');
    mark.setAttribute('aria-hidden', 'true');
    card.append(mark, createElement('h3', '', section.label), createElement('p', '', section.body));
    content.replaceChildren(card);
  }

  function triggerButton(): HTMLElement | null {
    return document.getElementById(SETTINGS_RAIL_BUTTON_ID);
  }

  function syncTrigger(): void {
    const button = triggerButton();
    if (button === null) {
      return;
    }
    applySettingsTriggerState(button, open);
  }

  function isInsideDialog(target: EventTarget | null): boolean {
    return target instanceof Node && dialog.contains(target);
  }

  function focusableElements(): HTMLElement[] {
    return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
  }

  function cycleFocus(backward: boolean): void {
    const order = focusableElements();
    if (order.length === 0) {
      return;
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

  function closeDialog(): void {
    if (!open) {
      return;
    }
    open = false;
    backdrop.hidden = true;
    syncTrigger();
    const button = triggerButton();
    if (button !== null) {
      button.focus({ preventScroll: true });
    }
  }

  function openDialog(): void {
    if (open) {
      return;
    }
    open = true;
    activeSection = DEFAULT_SETTINGS_SECTION;
    renderContent();
    backdrop.hidden = false;
    syncTrigger();
    // Keep focus off the close button so the opening Enter keyup cannot activate it.
    dialog.focus({ preventScroll: true });
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeDialog();
    }
  });

  document.addEventListener(
    'keydown',
    (event) => {
      if (!open) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeDialog();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        cycleFocus(event.shiftKey);
      }
    },
    true,
  );

  document.addEventListener(
    'focusin',
    (event) => {
      if (!open || isInsideDialog(event.target)) {
        return;
      }
      closeButton.focus({ preventScroll: true });
    },
    true,
  );

  renderContent();

  return {
    toggle: () => {
      if (open) {
        closeDialog();
      } else {
        openDialog();
      }
    },
    isOpen: () => open,
  };
}
