import './style.css';

import appIconUrl from '../../assets/pocockpit.svg';
import { EMPTY_CATALOG } from '../shared/bridge';
import type { CatalogSnapshot, WindowState } from '../shared/bridge';
import { projectSidebar, selectProjectInSidebar, toggleSidebar } from '../shared/sidebar';
import type { SidebarProjection, SidebarViewState } from '../shared/sidebar';
import { cssVariablesFor } from '../shared/theme';
import type { ThemeMode } from '../shared/theme';

function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`The ${id} element is missing from the page`);
  }
  return element;
}

function getButton(id: string): HTMLButtonElement {
  const element = getElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`The ${id} element is not a button`);
  }
  return element;
}

function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  root.dataset['theme'] = mode;
  root.style.setProperty('color-scheme', mode);
  for (const [name, value] of Object.entries(cssVariablesFor(mode))) {
    root.style.setProperty(name, value);
  }
}

const appIcon = getElement('app-icon');
if (appIcon instanceof HTMLImageElement) {
  appIcon.src = appIconUrl;
}

const titlebar = getElement('titlebar');
const minimizeButton = getButton('window-minimize');
const maximizeButton = getButton('window-maximize');
const closeButton = getButton('window-close');

minimizeButton.addEventListener('click', () => {
  window.pocockpit.minimizeWindow();
});

maximizeButton.addEventListener('click', () => {
  window.pocockpit.toggleMaximizeWindow();
});

closeButton.addEventListener('click', () => {
  window.pocockpit.closeWindow();
});

titlebar.addEventListener('dblclick', (event) => {
  if (event.target instanceof Element && event.target.closest('button') !== null) {
    return;
  }
  window.pocockpit.toggleMaximizeWindow();
});

function applyWindowState(state: WindowState | null): void {
  if (state === null) {
    return;
  }
  const label = state.maximized ? 'Restore' : 'Maximise';
  maximizeButton.setAttribute('aria-label', label);
  maximizeButton.title = label;
}

window.pocockpit.onWindowStateChanged(applyWindowState);
void window.pocockpit.getWindowState().then(applyWindowState);

window.pocockpit.onThemeChanged(applyTheme);
void window.pocockpit.getTheme().then(applyTheme);

const rail = getElement('project-rail');
const sessionList = getElement('session-list');

let catalog: CatalogSnapshot = EMPTY_CATALOG;
let view: SidebarViewState = {
  selectedProject: null,
  focusedSessionId: null,
  collapsed: false,
};

function createToggleButton(label: string, className: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(!view.collapsed));
  button.addEventListener('click', () => {
    view = toggleSidebar(view);
    render();
  });
  return button;
}

function renderRail(projection: SidebarProjection): void {
  const nodes: HTMLElement[] = [];
  for (const project of projection.projects) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `rail-btn${project.selected ? ' selected' : ''}`;
    button.dataset['project'] = project.path;
    button.title = `${project.name} — ${project.path}`;
    button.setAttribute('aria-label', project.name);
    if (project.selected) {
      button.setAttribute('aria-current', 'true');
    }
    const initial = document.createElement('span');
    initial.className = 'rail-initial';
    initial.textContent = project.initial;
    button.append(initial);
    button.addEventListener('click', () => {
      view = selectProjectInSidebar(view, project.path);
      window.pocockpit.selectProject(project.path);
      render();
    });
    nodes.push(button);
  }

  const foot = document.createElement('div');
  foot.className = 'rail-foot';
  const toggle = createToggleButton(projection.toggleLabel, 'rail-btn rail-toggle');
  const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chevron.setAttribute('viewBox', '0 0 16 16');
  chevron.setAttribute('width', '16');
  chevron.setAttribute('height', '16');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.setAttribute('focusable', 'false');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', projection.collapsed ? 'M6 3.5 10.5 8 6 12.5' : 'M10 3.5 5.5 8 10 12.5');
  chevron.append(path);
  toggle.append(chevron);
  foot.append(toggle);
  nodes.push(foot);

  rail.replaceChildren(...nodes);
}

function renderSessionList(projection: SidebarProjection): void {
  const model = projection.sessionList;
  if (model === null) {
    sessionList.hidden = true;
    sessionList.replaceChildren();
    return;
  }
  sessionList.hidden = false;
  const project = model.project;
  sessionList.setAttribute('aria-label', project ? `Sessions in ${project.name}` : 'Sessions');

  const head = document.createElement('div');
  head.className = 'session-list-head';
  const headTop = document.createElement('div');
  headTop.className = 'session-list-head-top';
  const headText = document.createElement('div');
  headText.className = 'session-head-text';
  const title = document.createElement('div');
  title.className = 'project-title';
  title.textContent = project ? project.name : 'No projects yet';
  const pathLabel = document.createElement('div');
  pathLabel.className = 'project-path';
  pathLabel.textContent = project ? project.path : 'Start a session to add one.';
  headText.append(title, pathLabel);
  const collapse = createToggleButton(projection.toggleLabel, 'mini-icon-btn');
  collapse.textContent = '‹';
  headTop.append(headText, collapse);
  head.append(headTop);

  const scroll = document.createElement('div');
  scroll.className = 'session-list-scroll';
  if (model.rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'list-empty';
    empty.textContent = model.emptyMessage;
    scroll.append(empty);
  }
  for (const row of model.rows) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `session-row${row.focused ? ' focused' : ''}`;
    button.dataset['sessionId'] = row.id;
    button.title = row.title;
    if (row.focused) {
      button.setAttribute('aria-current', 'true');
    }
    const glyph = document.createElement('span');
    glyph.className = 'row-glyph';
    const dot = document.createElement('span');
    dot.className = row.focused ? 'unread-dot' : 'plain-dot';
    glyph.append(dot);
    const main = document.createElement('span');
    main.className = 'row-main';
    const rowTitle = document.createElement('span');
    rowTitle.className = 'row-title';
    rowTitle.textContent = row.title;
    main.append(rowTitle);
    button.append(glyph, main);
    button.addEventListener('click', () => {
      const projectPath = model.project?.path ?? null;
      view = { ...view, focusedSessionId: row.id, selectedProject: projectPath };
      window.pocockpit.focusSession(row.id);
      render();
    });
    scroll.append(button);
  }

  sessionList.replaceChildren(head, scroll);
}

function render(): void {
  const projection = projectSidebar(catalog.sessions, view);
  renderRail(projection);
  renderSessionList(projection);
}

function applyCatalog(snapshot: CatalogSnapshot): void {
  catalog = snapshot;
  view = {
    ...view,
    selectedProject: snapshot.selectedProject,
    focusedSessionId: snapshot.focusedSessionId,
  };
  render();
}

window.pocockpit.onCatalogChanged(applyCatalog);
void window.pocockpit.getCatalog().then(applyCatalog);
