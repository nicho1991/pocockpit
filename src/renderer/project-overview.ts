import { PROJECT_OVERVIEW_REPOSITORIES_LOADING } from '../shared/project-overview';
import type {
  ProjectOverviewCard,
  ProjectOverviewPullRequestCard,
  ProjectOverviewView,
} from '../shared/project-overview';
import type { ProjectRecord } from '../shared/project';
import { createButton, createElement } from './dom';
import { createProjectNoteAutosave } from './project-notes';

export interface ProjectOverviewActions {
  readonly copyBranch: (branch: string) => void;
  readonly openLink: (url: string) => void;
  readonly setDirectory: () => void;
}

export interface ProjectOverviewModel {
  readonly project: ProjectRecord;
  readonly view: ProjectOverviewView;
  readonly copied: boolean;
  readonly actions: ProjectOverviewActions;
}

export interface ProjectOverviewPaneOptions {
  readonly save: (projectId: string, notes: string) => Promise<boolean>;
}

export interface ProjectOverviewPane {
  render(model: ProjectOverviewModel): void;
  flushPending(): Promise<void>;
  forgetProject(projectId: string): void;
  clear(): void;
}

interface OverviewElements {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly branchLine: HTMLElement;
  readonly branchPill: HTMLElement;
  readonly copyButton: HTMLButtonElement;
  readonly conflictBadge: HTMLElement;
  readonly dirLine: HTMLElement;
  readonly dirLabel: HTMLElement;
  readonly dirPath: HTMLElement;
  readonly legacyAction: HTMLButtonElement;
  readonly tldrHeading: HTMLElement;
  readonly tldrContent: HTMLElement;
  readonly noteSection: HTMLElement;
  readonly noteHeading: HTMLElement;
  readonly noteMeta: HTMLElement;
  readonly noteStatus: HTMLElement;
  readonly noteEditor: HTMLTextAreaElement;
  readonly reposSection: HTMLElement;
  readonly reposHeading: HTMLElement;
  readonly reposMeta: HTMLElement;
  readonly reposBody: HTMLElement;
}

function buildPullRequestCard(
  card: ProjectOverviewPullRequestCard,
  openLink: (url: string) => void,
): HTMLElement {
  const element = createElement('article', `pr-card${card.muted ? ' is-merged' : ''}`);
  element.dataset['cardKind'] = card.kind;
  element.dataset['repo'] = card.repoName;
  const top = createElement('div', 'pr-top');
  top.append(
    createElement('span', 'repo-name', card.repoName),
    createElement('span', `badge badge-${card.status}`, card.badgeLabel),
  );
  const titleRow = createElement('div', 'pr-title-row');
  titleRow.append(
    createElement('span', 'pr-title', card.title),
    createElement('span', 'pr-num', card.numberLabel),
  );
  const branches = createElement('div', 'pr-branches');
  branches.append(
    createElement('span', 'pr-branch', card.branchHead),
    createElement('span', 'pr-arrow', card.branchArrow),
    createElement('span', 'pr-branch', card.branchBase),
  );
  const foot = createElement('div', 'pr-foot');
  const link = createButton(card.linkLabel, 'pr-link');
  link.title = card.url;
  link.addEventListener('click', () => {
    openLink(card.url);
  });
  foot.append(createElement('span', 'pr-updated', card.updatedLabel), link);
  element.append(top, titleRow, branches, foot);
  return element;
}

function buildConflictCard(
  card: Extract<ProjectOverviewCard, { readonly kind: 'conflict' }>,
): HTMLElement {
  const element = createElement('article', 'pr-card is-conflict');
  element.dataset['cardKind'] = card.kind;
  element.dataset['repo'] = card.repoName;
  const top = createElement('div', 'pr-top');
  top.append(
    createElement('span', 'repo-name', card.repoName),
    createElement('span', 'badge badge-conflict', card.badgeLabel),
  );
  element.append(
    top,
    createElement('p', 'conflict-title', card.title),
    createElement('p', 'conflict-body', card.body),
  );
  return element;
}

function buildNoPullRequestCard(
  card: Extract<ProjectOverviewCard, { readonly kind: 'no-pull-request' }>,
): HTMLElement {
  const element = createElement('article', 'pr-card is-empty');
  element.dataset['cardKind'] = card.kind;
  element.dataset['repo'] = card.repoName;
  element.append(
    createElement('span', 'repo-name', card.repoName),
    createElement('p', 'pr-nopr', card.message),
  );
  return element;
}

function buildCard(card: ProjectOverviewCard, openLink: (url: string) => void): HTMLElement {
  if (card.kind === 'pull-request') {
    return buildPullRequestCard(card, openLink);
  }
  if (card.kind === 'conflict') {
    return buildConflictCard(card);
  }
  return buildNoPullRequestCard(card);
}

interface TldrSectionElements {
  readonly section: HTMLElement;
  readonly heading: HTMLElement;
  readonly content: HTMLElement;
}

function buildTldrSection(): TldrSectionElements {
  const section = createElement('section', 'doc-section tldr-section');
  section.dataset['projectTldrSection'] = 'true';
  section.setAttribute('aria-labelledby', 'project-tldr-heading');
  const head = createElement('div', 'sec-head');
  const heading = createElement('h2', 'sec-title');
  heading.id = 'project-tldr-heading';
  head.append(heading);
  const content = createElement('div', 'tldr-content');
  section.append(head, content);
  return { section, heading, content };
}

function buildTldrStatusNote(status: 'updating' | 'failed', label: string): HTMLElement {
  const note = createElement('span', `tldr-note tldr-note-${status}`);
  note.dataset['tldrStatus'] = status;
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  const dot = createElement('span', 'tldr-dot');
  dot.setAttribute('aria-hidden', 'true');
  note.append(dot, document.createTextNode(label));
  return note;
}

function syncTldr(elements: OverviewElements | null, tldr: ProjectOverviewView['tldr']): void {
  if (elements === null) {
    return;
  }
  elements.tldrHeading.textContent = tldr.heading;
  const nodes: HTMLElement[] = [];
  if (tldr.showBand) {
    const band = createElement('div', 'tldr-band');
    if (tldr.paragraph !== null) {
      band.append(createElement('p', 'tldr-body', tldr.paragraph));
    } else if (tldr.placeholder !== null) {
      band.append(createElement('p', 'tldr-placeholder', tldr.placeholder));
    }
    if (tldr.status !== null && tldr.statusLabel !== null) {
      const foot = createElement('div', 'tldr-band-foot');
      foot.append(buildTldrStatusNote(tldr.status, tldr.statusLabel));
      band.append(foot);
    }
    nodes.push(band);
  } else if (tldr.status !== null && tldr.statusLabel !== null) {
    nodes.push(buildTldrStatusNote(tldr.status, tldr.statusLabel));
  }
  elements.tldrContent.replaceChildren(...nodes);
}

export function createProjectOverviewPane(
  container: HTMLElement,
  options: ProjectOverviewPaneOptions,
): ProjectOverviewPane {
  const autosave = createProjectNoteAutosave(options);
  let renderedProjectId: string | null = null;
  let elements: OverviewElements | null = null;
  let currentModel: ProjectOverviewModel | null = null;

  function build(project: ProjectRecord): OverviewElements {
    const root = createElement('div', 'overview-doc');
    const header = createElement('header', 'doc-top');
    const title = createElement('h1', 'doc-title', project.name);
    title.id = 'project-overview-title';
    const headerActions = createElement('div', 'doc-top-actions');
    const legacyAction = createButton('', 'btn btn-secondary btn-small');
    legacyAction.id = 'project-overview-set-directory';
    legacyAction.hidden = true;
    legacyAction.addEventListener('click', () => {
      currentModel?.actions.setDirectory();
    });
    headerActions.append(legacyAction);
    const branchLine = createElement('div', 'branch-line');
    const branchPill = createElement('span', 'branch-pill mono');
    branchPill.id = 'project-overview-branch';
    const copyButton = createButton('', 'copy-btn');
    copyButton.id = 'project-overview-copy-branch';
    copyButton.addEventListener('click', () => {
      const branch = currentModel?.view.identity.branch ?? null;
      if (branch !== null) {
        currentModel?.actions.copyBranch(branch);
      }
    });
    const conflictBadge = createElement('span', 'badge badge-conflict');
    conflictBadge.id = 'project-overview-conflict-badge';
    conflictBadge.hidden = true;
    branchLine.append(branchPill, copyButton, conflictBadge);
    const dirLine = createElement('div', 'dir-line');
    const dirLabel = createElement('span', 'dir-label');
    const dirPath = createElement('span', 'dir-path mono');
    dirLine.append(dirLabel, dirPath);
    header.append(title, headerActions, branchLine, dirLine);

    const tldrSection = buildTldrSection();

    const noteSection = createElement('section', 'doc-section note-section');
    const noteHead = createElement('div', 'sec-head');
    const noteHeading = createElement('h2', 'sec-title');
    const noteSide = createElement('div', 'sec-side');
    const noteMeta = createElement('span', 'sec-meta');
    const noteStatus = createElement('span', 'project-note-status');
    noteStatus.dataset['projectNoteStatus'] = 'true';
    noteStatus.setAttribute('role', 'status');
    noteStatus.setAttribute('aria-live', 'polite');
    noteSide.append(noteMeta, noteStatus);
    noteHead.append(noteHeading, noteSide);
    const noteEditor = createElement('textarea', 'note-area');
    noteEditor.id = 'project-note-editor';
    noteEditor.dataset['projectNoteEditor'] = 'true';
    noteEditor.spellcheck = true;
    noteSection.append(noteHead, noteEditor);

    const reposSection = createElement('section', 'doc-section repos-section');
    const reposHead = createElement('div', 'sec-head');
    const reposHeading = createElement('h2', 'sec-title');
    const reposMeta = createElement('span', 'sec-meta');
    reposHead.append(reposHeading, reposMeta);
    const reposBody = createElement('div', 'repos-body');
    reposSection.append(reposHead, reposBody);

    root.append(header, tldrSection.section, noteSection, reposSection);
    container.replaceChildren(root);
    return {
      root,
      title,
      branchLine,
      branchPill,
      copyButton,
      conflictBadge,
      dirLine,
      dirLabel,
      dirPath,
      legacyAction,
      tldrHeading: tldrSection.heading,
      tldrContent: tldrSection.content,
      noteSection,
      noteHeading,
      noteMeta,
      noteStatus,
      noteEditor,
      reposSection,
      reposHeading,
      reposMeta,
      reposBody,
    };
  }

  function syncRepositories(model: ProjectOverviewModel): void {
    if (elements === null) {
      return;
    }
    const repositories = model.view.repositories;
    if (repositories === null) {
      elements.reposSection.hidden = true;
      elements.reposBody.replaceChildren();
      return;
    }
    elements.reposSection.hidden = false;
    elements.reposHeading.textContent = repositories.heading;
    elements.reposMeta.textContent = repositories.meta;
    const nodes: HTMLElement[] = [];
    if (repositories.loading) {
      const loading = createElement('div', 'repos-loading', PROJECT_OVERVIEW_REPOSITORIES_LOADING);
      loading.setAttribute('role', 'status');
      nodes.push(loading);
    }
    if (repositories.unavailableMessage !== null) {
      const unavailable = createElement(
        'div',
        'repos-unavailable',
        repositories.unavailableMessage,
      );
      unavailable.setAttribute('role', 'status');
      nodes.push(unavailable);
    }
    if (repositories.emptyMessage !== null) {
      nodes.push(createElement('div', 'repos-empty', repositories.emptyMessage));
    }
    if (repositories.cards.length > 0) {
      const stack = createElement('div', 'pr-stack');
      const openLink = (url: string): void => {
        currentModel?.actions.openLink(url);
      };
      for (const card of repositories.cards) {
        stack.append(buildCard(card, openLink));
      }
      nodes.push(stack);
    }
    elements.reposBody.replaceChildren(...nodes);
  }

  function syncIdentity(model: ProjectOverviewModel): void {
    if (elements === null) {
      return;
    }
    const identity = model.view.identity;
    if (elements.title.textContent !== identity.name) {
      elements.title.textContent = identity.name;
    }
    const hasBranch = identity.branch !== null;
    elements.branchLine.hidden = !hasBranch;
    elements.branchPill.textContent = identity.branch ?? '';
    elements.copyButton.textContent = model.copied ? identity.copiedLabel : identity.copyLabel;
    elements.copyButton.title = identity.copyTitle;
    elements.copyButton.setAttribute(
      'aria-label',
      `${identity.copyTitle} ${identity.branch ?? ''}`.trim(),
    );
    elements.conflictBadge.hidden = identity.conflictBadge === null;
    elements.conflictBadge.textContent = identity.conflictBadge ?? '';
    const hasDirectory = identity.directory !== null;
    elements.dirLine.hidden = !hasDirectory;
    elements.dirLabel.textContent = identity.directoryLabel;
    elements.dirPath.textContent = identity.directory ?? '';
    elements.dirPath.title = identity.directory ?? '';
    const setDirectoryAction = identity.setDirectoryAction;
    elements.legacyAction.hidden = setDirectoryAction === null;
    elements.legacyAction.textContent = setDirectoryAction ?? '';
  }

  function syncNote(model: ProjectOverviewModel): void {
    if (elements === null) {
      return;
    }
    elements.noteHeading.textContent = model.view.note.heading;
    elements.noteMeta.textContent = model.view.note.meta;
    autosave.sync({
      projectId: model.project.id,
      notes: model.project.notes,
      placeholder: model.view.note.placeholder,
      ariaLabel: model.view.note.ariaLabel,
      editor: elements.noteEditor,
      status: elements.noteStatus,
    });
  }

  return {
    render(model: ProjectOverviewModel): void {
      currentModel = model;
      container.hidden = false;
      if (renderedProjectId !== model.project.id || elements === null) {
        renderedProjectId = model.project.id;
        elements = build(model.project);
      }
      syncIdentity(model);
      syncTldr(elements, model.view.tldr);
      syncNote(model);
      syncRepositories(model);
    },
    flushPending(): Promise<void> {
      return autosave.flushPending();
    },
    forgetProject(projectId: string): void {
      autosave.forgetProject(projectId);
      if (renderedProjectId === projectId) {
        renderedProjectId = null;
        elements = null;
        currentModel = null;
        container.replaceChildren();
      }
    },
    clear(): void {
      autosave.detach();
      renderedProjectId = null;
      elements = null;
      currentModel = null;
      container.replaceChildren();
    },
  };
}
