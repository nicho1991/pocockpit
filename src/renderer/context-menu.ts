import { UNGROUPED_PROJECT_NAME } from '../shared/project';
import { wrapIndex } from './dom';

export interface ContextMenuSession {
  readonly id: string;
  readonly archived: boolean;
  readonly projectId: string | null;
  readonly workingDirectory: string;
}

export interface ContextMenuProject {
  readonly id: string;
  readonly name: string;
  readonly initial: string;
}

export interface ContextMenuSandboxStart {
  readonly enabled: boolean;
  readonly reason: string | null;
}

export interface ContextMenuOptions {
  readonly sessionById: (sessionId: string) => ContextMenuSession | undefined;
  readonly projects: (session: ContextMenuSession) => readonly ContextMenuProject[];
  readonly activate: (sessionId: string, archived: boolean) => void;
  readonly rename: (sessionId: string) => void;
  readonly move: (sessionId: string, projectId: string | null) => void;
  readonly sandboxStart: (sessionId: string) => ContextMenuSandboxStart | null;
  readonly openSandboxes: (sessionId: string) => void;
  readonly startSandbox: (sessionId: string) => void;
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

const CONTEXT_MENU_WIDTH = 198;
const CONTEXT_MENU_HEIGHT = 220;
const SUBMENU_FLIP_THRESHOLD = 380;

function createItem(label: string, onActivate: () => void): HTMLButtonElement {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'context-item menu-item';
  item.setAttribute('role', 'menuitem');
  item.textContent = label;
  item.addEventListener('click', onActivate);
  return item;
}

function createSubmenuOption(
  label: string,
  glyph: string,
  current: boolean,
  currentTitle: string,
  targetId: string,
  onSelect: () => void,
): HTMLButtonElement {
  const option = document.createElement('button');
  option.type = 'button';
  option.className = 'menu-item submenu-item';
  option.setAttribute('role', 'menuitemradio');
  option.setAttribute('aria-checked', String(current));
  option.dataset['target'] = targetId;
  if (current) {
    option.disabled = true;
    option.setAttribute('aria-current', 'true');
    option.title = currentTitle;
  }
  const glyphElement = document.createElement('span');
  glyphElement.className = `option-glyph${glyph === '∅' ? ' ungrouped-glyph' : ''}`;
  glyphElement.setAttribute('aria-hidden', 'true');
  glyphElement.textContent = glyph;
  const name = document.createElement('span');
  name.className = 'option-name';
  name.textContent = label;
  const check = document.createElement('span');
  check.className = 'menu-check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = current ? '✓' : '';
  option.append(glyphElement, name, check);
  option.addEventListener('click', () => {
    if (current) {
      return;
    }
    onSelect();
  });
  return option;
}

function focusMenuItem(menu: HTMLElement, offset: number): void {
  const items = [...menu.querySelectorAll<HTMLButtonElement>('.context-item:not(:disabled)')];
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
  let focusOnRender = false;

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
    menu.className = `context-menu menu${current.x > window.innerWidth - SUBMENU_FLIP_THRESHOLD ? ' submenu-left' : ''}`;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Session actions');
    menu.style.left = `${String(current.x)}px`;
    menu.style.top = `${String(current.y)}px`;

    const rename = createItem('Rename', () => {
      close();
      options.rename(session.id);
    });

    const projects = options.projects(session);
    const knownProjectIds = new Set(projects.map((project) => project.id));
    const moveWrap = document.createElement('div');
    moveWrap.className = 'menu-sub-wrap';
    const moveToggle = document.createElement('button');
    moveToggle.type = 'button';
    moveToggle.className = 'context-item menu-item has-submenu';
    moveToggle.setAttribute('role', 'menuitem');
    moveToggle.setAttribute('aria-haspopup', 'menu');
    moveToggle.setAttribute('aria-expanded', 'false');
    const moveLabel = document.createElement('span');
    moveLabel.textContent = 'Move to Project…';
    const arrow = document.createElement('span');
    arrow.className = 'sub-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';
    moveToggle.append(moveLabel, arrow);
    const submenu = document.createElement('div');
    submenu.className = 'submenu menu';
    submenu.setAttribute('role', 'menu');
    submenu.setAttribute('aria-label', 'Move to Project');
    for (const project of projects) {
      const isCurrent = session.projectId === project.id;
      submenu.append(
        createSubmenuOption(
          project.name,
          project.initial,
          isCurrent,
          'Current Project',
          project.id,
          () => {
            close();
            options.move(session.id, project.id);
          },
        ),
      );
    }
    const ungroupedCurrent = session.projectId === null || !knownProjectIds.has(session.projectId);
    submenu.append(
      createSubmenuOption(
        UNGROUPED_PROJECT_NAME,
        '∅',
        ungroupedCurrent,
        'Current group',
        '__ungrouped__',
        () => {
          close();
          options.move(session.id, null);
        },
      ),
    );
    const toggleSubmenu = (open: boolean): void => {
      moveWrap.classList.toggle('open', open);
      moveToggle.setAttribute('aria-expanded', String(open));
    };
    moveToggle.addEventListener('click', () => {
      const open = !moveWrap.classList.contains('open');
      toggleSubmenu(open);
      if (open) {
        submenu.querySelector<HTMLButtonElement>('.submenu-item:not(:disabled)')?.focus();
      }
    });
    moveWrap.append(moveToggle, submenu);

    const archive = createItem(session.archived ? 'Unarchive' : 'Archive', () => {
      close();
      options.activate(session.id, session.archived);
    });
    const openSandboxes = createItem('Open Sandboxes', () => {
      close();
      options.openSandboxes(session.id);
    });
    menu.append(rename, moveWrap, archive, openSandboxes);
    const sandboxStart = options.sandboxStart(session.id);
    if (sandboxStart !== null) {
      const start = createItem('Start Sandbox', () => {
        if (!sandboxStart.enabled) {
          return;
        }
        close();
        options.startSandbox(session.id);
      });
      if (!sandboxStart.enabled) {
        start.disabled = true;
        start.title = sandboxStart.reason ?? '';
        start.setAttribute('aria-description', sandboxStart.reason ?? '');
      }
      menu.append(start);
    }
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusMenuItem(menu, 1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        focusMenuItem(menu, -1);
      } else if (event.key === 'ArrowRight' && document.activeElement === moveToggle) {
        event.preventDefault();
        toggleSubmenu(true);
        submenu.querySelector<HTMLButtonElement>('.submenu-item:not(:disabled)')?.focus();
      } else if (event.key === 'ArrowLeft' && submenu.contains(document.activeElement)) {
        event.preventDefault();
        toggleSubmenu(false);
        moveToggle.focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    });
    document.body.append(menu);
    element = menu;
    if (focusOnRender) {
      focusOnRender = false;
      rename.focus();
    }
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
      focusOnRender = true;
      render();
    },
    close,
    render,
  };
}
