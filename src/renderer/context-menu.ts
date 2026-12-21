export interface ContextMenuSession {
  readonly id: string;
  readonly archived: boolean;
}

export interface ContextMenuOptions {
  readonly sessionById: (sessionId: string) => ContextMenuSession | undefined;
  readonly activate: (sessionId: string, archived: boolean) => void;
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
const CONTEXT_MENU_HEIGHT = 52;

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
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'context-item';
    item.setAttribute('role', 'menuitem');
    item.textContent = session.archived ? 'Unarchive' : 'Archive';
    item.addEventListener('click', () => {
      close();
      options.activate(session.id, session.archived);
    });
    menu.append(item);
    document.body.append(menu);
    element = menu;
    item.focus();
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
