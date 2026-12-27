export const SVG_NS = 'http://www.w3.org/2000/svg';

export function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`The ${id} element is missing from the page`);
  }
  return element;
}

export function getButton(id: string): HTMLButtonElement {
  const element = getElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`The ${id} element is not a button`);
  }
  return element;
}

export function createElement<K extends keyof HTMLElementTagNameMap>(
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

export function createButton(label: string, className: string): HTMLButtonElement {
  const button = createElement('button', className);
  button.type = 'button';
  button.textContent = label;
  return button;
}

const SESSION_ROW_SELECTOR = '.session-row, .archived-row';

export function findSessionRow(sessionId: string): HTMLElement | null {
  for (const row of document.querySelectorAll<HTMLElement>(SESSION_ROW_SELECTOR)) {
    if (row.dataset['sessionId'] === sessionId) {
      return row;
    }
  }
  return null;
}

export function focusSessionRow(sessionId: string): boolean {
  const row = findSessionRow(sessionId);
  if (row === null) {
    return false;
  }
  const target = row.querySelector<HTMLElement>('.session-row-main') ?? row;
  target.focus({ preventScroll: true });
  return true;
}

export function focusedSessionRowId(): string | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }
  const row = active.closest<HTMLElement>('.session-row, .archived-row');
  return row?.dataset['sessionId'] ?? null;
}

export function wrapIndex(index: number, length: number, offset: number): number {
  return (index + offset + length) % length;
}
