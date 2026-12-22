import { wrapIndex } from './dom';

export interface ContextMenuSession {
  readonly id: string;
  readonly archived: boolean;
}

export interface ContextMenuOptions {
  readonly sessionById: (sessionId: string) => ContextMenuSession | undefined;
  readonly activate: (sessionId: string, archived: boolean) => void;
  readonly rename: (sessionId: string) => void;
}

export interface ContextMenuController {
  open(sessionId: string, x: number, y: number): void;
  close(): void;
  render(): void;
}

interface ContextMenuState {
  readonly sessionId: string;
  readonly x: number;
  readonly y: number;
}

const CONTEXT_MENU_WIDTH = 158;
const CONTEXT_MENU_HEIGHT = 84;

function createItem(label: string, onActivate: () => void): HTMLButtonElement {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'context-item';
  item.setAttribute('role', 'menuitem');
  item.textContent = label;
  item.addEventListener('click', onActivate);
  return item;
}

function focusMenuItem(menu: HTMLElement, offset: number): void {
  const items = [...menu.querySelectorAll<HTMLButtonElement>('.context-item')];
  if (items.length === 0) {
    return;
  }
  const activeIndex = items.findIndex((item) => item === document.activeElement);
  const nextIndex = activeIndex === -1 ? 0 : wrapIndex(activeIndex, items.length, offset);
  items[nextIndex]?.focus();
}

export function createContextMenu(options: ContextMenuOptions): ContextMenuController {
  let current: ContextMenuState | null = null;
  let element: HTMLElement | null = null;

  function render(): void {
    element?.remove();
    element = null;
    if (current === null) {
      return;
    }
    const session = options.sessionById(current.sessionId);
    if (session === undefined) {
      current = null;
      return;
    }
    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Session actions');
    menu.style.left = `${String(current.x)}px`;
    menu.style.top = `${String(current.y)}px`;
    const rename = createItem('Rename', () => {
      close();
      options.rename(session.id);
    });
    const archive = createItem(session.archived ? 'Unarchive' : 'Archive', () => {
      close();
      options.activate(session.id, session.archived);
    });
    menu.append(rename, archive);
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusMenuItem(menu, 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        focusMenuItem(menu, -1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    });
    document.body.append(menu);
    element = menu;
    rename.focus();
  }

  function close(): void {
    current = null;
    render();
  }

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (current === null) {
        return;
      }
      if (event.target instanceof Element && event.target.closest('.context-menu') !== null) {
        return;
      }
      close();
    },
    true,
  );

  window.addEventListener('blur', close);

  return {
    open(sessionId: string, x: number, y: number): void {
      if (options.sessionById(sessionId) === undefined) {
        return;
      }
      const maxX = Math.max(8, window.innerWidth - CONTEXT_MENU_WIDTH);
      const maxY = Math.max(8, window.innerHeight - CONTEXT_MENU_HEIGHT);
      current = {
        sessionId,
        x: Math.min(Math.max(8, x), maxX),
        y: Math.min(Math.max(8, y), maxY),
      };
      render();
    },
    close,
    render,
  };
}
