import {
  EMPTY_SANDBOX_SNAPSHOT,
  SANDBOX_COPY,
  SANDBOX_FILTERS,
  SANDBOX_FILTER_LABELS,
  SANDBOX_STATE_LABELS,
  defaultSandboxSelection,
  matchesSandboxFilter,
  moveSandboxSelection,
  projectSandboxActions,
  projectSandboxRows,
  sandboxActionContext,
  sandboxAttentionWarning,
  sandboxCountLine,
  sandboxCounts,
  sandboxEmptyListCopy,
  sandboxFacts,
  sandboxRowForSession,
  sandboxRowStatusLine,
  sandboxStartBlockReason,
  sandboxesDrmBanner,
  sandboxesUnavailableBanner,
  sandboxSummaryLine,
  sortSandboxRows,
} from '../shared/sandbox';
import type {
  SandboxActionContext,
  SandboxFilter,
  SandboxRow,
  SandboxSnapshot,
} from '../shared/sandbox';
import type { SandboxTerminateRequest } from '../shared/bridge';
import { createSandboxTerminateDialog } from './sandbox-terminate-dialog';

export interface SandboxesModel {
  readonly snapshot: SandboxSnapshot;
  readonly focusedSessionId: string | null;
  readonly focusedSessionTitle: string | null;
  readonly focusedSessionRunning: boolean;
  readonly focusedStartError: string | null;
  readonly startSandbox: (sessionId: string) => void;
  readonly terminateSandbox: (request: SandboxTerminateRequest) => void;
  readonly focusSession: (sessionId: string) => void;
}

interface SandboxesUiState {
  trayOpen: boolean;
  filter: SandboxFilter;
  selectedName: string | null;
  pendingTerminateName: string | null;
}

const STATE_GLYPHS: Readonly<Record<string, string>> = {
  live: '▶',
  starting: '…',
  'not-ready': '◐',
  stopped: '■',
  missing: '?',
  failed: '!',
  terminating: '…',
  unavailable: '×',
};

function el<K extends keyof HTMLElementTagNameMap>(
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

function button(className: string, text?: string): HTMLButtonElement {
  const element = el('button', className, text);
  element.type = 'button';
  return element;
}

function appendBadges(parent: HTMLElement, row: SandboxRow): void {
  parent.append(el('span', `state-badge ${row.state}`, SANDBOX_STATE_LABELS[row.state]));
  if (row.sessionId === null) {
    parent.append(el('span', 'state-badge unlinked', 'Unlinked'));
  }
}

function appendStatus(parent: HTMLElement, row: SandboxRow): void {
  const line = sandboxRowStatusLine(row);
  if (line === null) {
    return;
  }
  const status = el('div', 'sbx-status', line);
  status.setAttribute('role', 'status');
  parent.append(status);
}

function renderActions(
  row: SandboxRow,
  context: SandboxActionContext,
  handlers: {
    readonly startSandbox: (sessionId: string) => void;
    readonly requestTerminate: (row: SandboxRow) => void;
  },
): HTMLElement | null {
  const actions = projectSandboxActions(row, context);
  if (actions.length === 0) {
    return null;
  }
  const wrap = el('div', 'sbx-actions');
  for (const action of actions) {
    const actionButton = button(
      action.kind === 'terminate' ? 'sbx-action sbx-terminate' : 'sbx-action',
      action.label,
    );
    actionButton.dataset['action'] = action.kind;
    if (!action.enabled) {
      actionButton.disabled = true;
      actionButton.title = action.reason ?? '';
      actionButton.setAttribute('aria-description', action.reason ?? '');
    }
    actionButton.addEventListener('click', () => {
      if (!action.enabled) {
        return;
      }
      if (action.kind === 'terminate') {
        handlers.requestTerminate(row);
        return;
      }
      if (row.sessionId !== null) {
        handlers.startSandbox(row.sessionId);
      }
    });
    wrap.append(actionButton);
  }
  return wrap;
}

function appendFacts(parent: HTMLElement, row: SandboxRow): void {
  for (const fact of sandboxFacts(row)) {
    const line = el('div', 'fact');
    const valueClass = fact.mono && fact.value !== '—' ? 'fact-v mono' : 'fact-v';
    line.append(el('dt', 'fact-k', fact.label), el('dd', valueClass, fact.value));
    parent.append(line);
  }
}

export interface SandboxesPane {
  render(model: SandboxesModel): void;
  handleKeydown(event: KeyboardEvent): boolean;
  isOpen(): boolean;
}

export function createSandboxesPane(pane: HTMLElement): SandboxesPane {
  const state: SandboxesUiState = {
    trayOpen: false,
    filter: 'all',
    selectedName: null,
    pendingTerminateName: null,
  };
  let lastModel: SandboxesModel | null = null;
  let barElement: HTMLButtonElement | null = null;

  function currentRows(): readonly SandboxRow[] {
    const snapshot = lastModel?.snapshot;
    if (snapshot?.inventory.available !== true) {
      return [];
    }
    return sortSandboxRows(projectSandboxRows(snapshot));
  }

  function actionContext(row: SandboxRow): SandboxActionContext {
    const snapshot = lastModel?.snapshot ?? EMPTY_SANDBOX_SNAPSHOT;
    return sandboxActionContext(snapshot, row.sessionRunning);
  }

  function visibleRows(): readonly SandboxRow[] {
    return currentRows().filter((row) => matchesSandboxFilter(row, state.filter));
  }

  function focusCancelButton(): void {
    pane.querySelector<HTMLElement>('.sbx-confirm-cancel')?.focus();
  }

  function focusSelectedRow(): void {
    const row = pane.querySelector<HTMLElement>('.sbx-row.selected');
    if (row !== null) {
      row.focus();
      return;
    }
    barElement?.focus();
  }

  function restoreTrayFocus(): void {
    if (!state.trayOpen) {
      barElement?.focus();
      return;
    }
    focusSelectedRow();
  }

  function requestTerminate(row: SandboxRow): void {
    state.pendingTerminateName = row.name;
    render();
    focusCancelButton();
  }

  function cancelTerminate(): void {
    state.pendingTerminateName = null;
    render();
    restoreTrayFocus();
  }

  function confirmTerminate(row: SandboxRow): void {
    state.pendingTerminateName = null;
    render();
    restoreTrayFocus();
    lastModel?.terminateSandbox({ sandboxName: row.name, sessionId: row.sessionId });
  }

  function renderTerminateDialog(): HTMLElement | null {
    const name = state.pendingTerminateName;
    if (name === null) {
      return null;
    }
    const row = currentRows().find((entry) => entry.name === name) ?? null;
    if (row === null) {
      state.pendingTerminateName = null;
      return null;
    }
    return createSandboxTerminateDialog(row, {
      onCancel: () => {
        cancelTerminate();
      },
      onConfirm: () => {
        confirmTerminate(row);
      },
    });
  }

  function renderBar(counts: ReturnType<typeof sandboxCounts>): HTMLButtonElement {
    const bar = button('sbx-tray-bar');
    bar.id = 'sbx-tray-toggle';
    bar.setAttribute('aria-expanded', String(state.trayOpen));
    bar.setAttribute('aria-controls', 'sbx-tray-panel');
    bar.title = state.trayOpen
      ? 'Fold All Sandboxes back into the bar'
      : 'Open All Sandboxes — every Harness-managed Sandbox on this machine';
    const chevron = el('span', 'sbx-tray-chevron', '▴');
    chevron.setAttribute('aria-hidden', 'true');
    bar.append(
      chevron,
      el('span', 'sbx-tray-title', SANDBOX_COPY.allSandboxesTitle),
      el('span', 'sbx-tray-count', String(counts.total)),
      el('span', 'sbx-tray-summary', sandboxSummaryLine(counts)),
    );
    const warning = sandboxAttentionWarning(counts);
    if (warning !== null) {
      const alert = el('span', 'sbx-tray-alert', warning);
      alert.title = `${String(counts.unlinked)} unlinked · ${String(counts.startFailed)} start failed — open All Sandboxes to review`;
      bar.append(alert);
    }
    if (!state.trayOpen) {
      bar.append(el('span', 'sbx-tray-hint', SANDBOX_COPY.trayHint));
    }
    bar.addEventListener('click', () => {
      state.trayOpen = !state.trayOpen;
      render();
      if (state.trayOpen) {
        focusSelectedRow();
      } else {
        barElement?.focus();
      }
    });
    barElement = bar;
    return bar;
  }

  function renderFilters(
    counts: ReturnType<typeof sandboxCounts>,
    disabledReason: string | null,
  ): HTMLElement {
    const filters = el('div', 'sandbox-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filter Sandboxes');
    for (const key of SANDBOX_FILTERS) {
      const selected = state.filter === key;
      const filterButton = button(`quick-pick${selected ? ' selected' : ''}`);
      filterButton.dataset['filter'] = key;
      filterButton.setAttribute('aria-pressed', String(selected));
      filterButton.append(
        el('span', 'quick-pick-name', SANDBOX_FILTER_LABELS[key]),
        el('span', 'filter-count', String(counts.filters[key])),
      );
      if (selected) {
        filterButton.append(el('span', 'choice-check', '✓'));
      }
      if (disabledReason !== null) {
        filterButton.disabled = true;
        filterButton.title = disabledReason;
        filterButton.setAttribute('aria-description', disabledReason);
      }
      filterButton.addEventListener('click', () => {
        if (disabledReason !== null) {
          return;
        }
        state.filter = key;
        state.trayOpen = true;
        render();
      });
      filters.append(filterButton);
    }
    return filters;
  }

  function renderRow(row: SandboxRow, selected: boolean): HTMLButtonElement {
    const name = row.name;
    const unlinked = row.sessionId === null;
    const rowButton = button(`sbx-row${selected ? ' selected' : ''}${unlinked ? ' unlinked' : ''}`);
    rowButton.dataset['sandboxName'] = name;
    rowButton.dataset['state'] = row.state;
    rowButton.setAttribute('role', 'option');
    rowButton.setAttribute('aria-selected', String(selected));
    rowButton.tabIndex = selected ? 0 : -1;
    rowButton.title = `${name} — ${SANDBOX_STATE_LABELS[row.state]}${unlinked ? ' · Unlinked' : ''}`;
    const glyph = el(
      'span',
      `sbx-row-glyph sbx-glyph ${row.state}`,
      STATE_GLYPHS[row.state] ?? '■',
    );
    glyph.setAttribute('aria-hidden', 'true');
    const body = el('span', 'sbx-row-body');
    body.append(el('span', 'sbx-row-name', name));
    const meta = el('span', 'sbx-row-meta');
    appendBadges(meta, row);
    if (row.sessionTitle !== null) {
      meta.append(el('span', 'sbx-row-session', row.sessionTitle));
    }
    body.append(meta);
    rowButton.append(glyph, body);
    rowButton.addEventListener('click', () => {
      state.selectedName = name;
      render();
    });
    return rowButton;
  }

  function renderDetail(row: SandboxRow | null, emptyCopy: string | null): HTMLElement {
    const detail = el('div', 'sbx-detail');
    detail.setAttribute('aria-live', 'polite');
    if (row === null) {
      detail.append(el('div', 'sbx-detail-empty', emptyCopy ?? ''));
      return detail;
    }
    const head = el('div', 'sbx-detail-head');
    const glyph = el(
      'span',
      `artifact-glyph sbx-glyph ${row.state}`,
      STATE_GLYPHS[row.state] ?? '■',
    );
    glyph.setAttribute('aria-hidden', 'true');
    head.append(glyph, el('span', 'sbx-name', row.name));
    const badges = el('span', 'sbx-badges');
    appendBadges(badges, row);
    head.append(badges);
    detail.append(head);
    const sessionLine = el('div', 'sbx-session-line');
    if (row.sessionId !== null && row.sessionTitle !== null) {
      const sessionButton = button('sbx-session-prefix', `Session: ${row.sessionTitle}`);
      sessionButton.addEventListener('click', () => {
        if (row.sessionId !== null) {
          lastModel?.focusSession(row.sessionId);
        }
      });
      sessionLine.append(sessionButton);
    } else {
      sessionLine.append(el('span', 'sbx-unlinked-warn', SANDBOX_COPY.unlinkedLine));
    }
    detail.append(sessionLine);
    const facts = el('dl', 'sbx-facts');
    appendFacts(facts, row);
    detail.append(facts);
    appendStatus(detail, row);
    const actions = renderActions(row, actionContext(row), {
      startSandbox: (sessionId) => lastModel?.startSandbox(sessionId),
      requestTerminate: (target) => {
        requestTerminate(target);
      },
    });
    if (actions !== null) {
      detail.append(actions);
    }
    return detail;
  }

  function renderPanel(
    snapshot: SandboxSnapshot,
    rows: readonly SandboxRow[],
    counts: ReturnType<typeof sandboxCounts>,
  ): HTMLElement {
    const panel = el('div', 'sbx-tray-panel');
    panel.id = 'sbx-tray-panel';
    const head = el('div', 'sbx-tray-panel-head');
    const disabledReason = snapshot.inventory.available
      ? null
      : sandboxesUnavailableBanner(snapshot.inventory.reason);
    head.append(renderFilters(counts, disabledReason));
    panel.append(head);
    const body = el('div', 'sbx-tray-body');
    const list = el('div', 'sbx-list');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', SANDBOX_COPY.allSandboxesTitle);
    const inventoryAvailable = snapshot.inventory.available;
    const emptyCopy = sandboxEmptyListCopy(inventoryAvailable, rows.length);
    if (!inventoryAvailable) {
      list.append(el('div', 'list-empty', SANDBOX_COPY.noInventory));
      body.append(list, renderDetail(null, SANDBOX_COPY.noInventory));
      panel.append(body);
      return panel;
    }
    const filtered = visibleRows();
    const selectedName = defaultSandboxSelection(filtered, state.selectedName);
    state.selectedName = selectedName;
    const selected = filtered.find((row) => row.name === selectedName) ?? null;
    if (filtered.length === 0) {
      list.append(el('div', 'list-empty', emptyCopy ?? SANDBOX_COPY.noMatches));
    } else {
      for (const row of filtered) {
        list.append(renderRow(row, row.name === selectedName));
      }
    }
    body.append(list, renderDetail(selected, emptyCopy));
    panel.append(body);
    return panel;
  }

  function renderThisSessionCard(row: SandboxRow, model: SandboxesModel): HTMLElement {
    const card = el('div', 'sbx-card');
    card.dataset['sandboxName'] = row.name;
    const head = el('div', 'sbx-detail-head');
    const glyph = el(
      'span',
      `artifact-glyph sbx-glyph ${row.state}`,
      STATE_GLYPHS[row.state] ?? '■',
    );
    glyph.setAttribute('aria-hidden', 'true');
    head.append(glyph, el('span', 'sbx-name', row.name));
    const badges = el('span', 'sbx-badges');
    appendBadges(badges, row);
    head.append(badges);
    card.append(head);
    const facts = el('dl', 'sbx-facts');
    appendFacts(facts, row);
    card.append(facts);
    appendStatus(card, row);
    const actions = renderActions(row, sandboxActionContext(model.snapshot, row.sessionRunning), {
      startSandbox: (sessionId) => {
        model.startSandbox(sessionId);
      },
      requestTerminate: (target) => {
        requestTerminate(target);
      },
    });
    if (actions !== null) {
      card.append(actions);
    }
    return card;
  }

  function renderThisSession(model: SandboxesModel): HTMLElement {
    const section = el('section', 'sandbox-section');
    section.setAttribute('aria-label', 'This Session');
    const head = el('div', 'section-head');
    head.append(
      el('h3', 'section-title', SANDBOX_COPY.thisSessionTitle),
      el(
        'span',
        'section-meta',
        model.focusedSessionId === null || model.focusedSessionTitle === null
          ? SANDBOX_COPY.noFocusedSessionMeta
          : `Focused Session: ${model.focusedSessionTitle}`,
      ),
    );
    section.append(head);
    const focusedSessionId = model.focusedSessionId;
    if (focusedSessionId === null) {
      const empty = el('div', 'artifacts-empty sandbox-empty');
      empty.append(el('div', '', SANDBOX_COPY.noFocusedSession));
      section.append(empty);
      return section;
    }
    const row = sandboxRowForSession(model.snapshot, focusedSessionId);
    if (row !== null) {
      section.append(renderThisSessionCard(row, model));
      return section;
    }
    const empty = el('div', 'artifacts-empty sandbox-empty');
    empty.append(el('div', '', SANDBOX_COPY.noLinkedSandbox));
    if (model.focusedStartError !== null) {
      const line = el('div', 'sbx-status', `Cannot start Sandbox — ${model.focusedStartError}`);
      line.setAttribute('role', 'status');
      empty.append(line);
    }
    if (model.focusedSessionRunning) {
      const reason = sandboxStartBlockReason(sandboxActionContext(model.snapshot, true));
      const start = button('sbx-action sbx-start', 'Start Sandbox');
      start.dataset['action'] = 'start-session';
      if (reason !== null) {
        start.disabled = true;
        start.title = reason;
        start.setAttribute('aria-description', reason);
      }
      start.addEventListener('click', () => {
        if (reason === null) {
          model.startSandbox(focusedSessionId);
        }
      });
      empty.append(start);
    }
    section.append(empty);
    return section;
  }

  function render(model: SandboxesModel | null = lastModel): void {
    if (model === null) {
      return;
    }
    lastModel = model;
    const { snapshot } = model;
    const rows = currentRows();
    const counts = sandboxCounts(rows);

    const page = el('div', 'sandboxes-page');
    const inner = el('div', 'artifacts-page-inner sandboxes-page-inner');
    inner.append(
      el(
        'div',
        'sandboxes-page-sub',
        sandboxCountLine(snapshot.inventory.available ? snapshot.inventory.sandboxes.length : 0),
      ),
    );
    if (!snapshot.inventory.available) {
      const banner = el(
        'div',
        'banner banner-unavailable',
        sandboxesUnavailableBanner(snapshot.inventory.reason),
      );
      banner.setAttribute('role', 'status');
      inner.append(banner);
    } else if (!snapshot.drmAvailable) {
      const banner = el('div', 'banner banner-warning', sandboxesDrmBanner(snapshot.drmReason));
      banner.setAttribute('role', 'status');
      inner.append(banner);
    }
    inner.append(renderThisSession(model));
    page.append(inner);

    const tray = el('section', `sbx-tray${state.trayOpen ? ' open' : ''}`);
    tray.setAttribute('aria-label', SANDBOX_COPY.allSandboxesTitle);
    tray.append(renderBar(counts));
    if (state.trayOpen) {
      tray.append(renderPanel(snapshot, rows, counts));
    }
    const dialog = renderTerminateDialog();
    if (dialog === null) {
      pane.replaceChildren(page, tray);
    } else {
      pane.replaceChildren(page, tray, dialog);
    }
  }

  function handleKeydown(event: KeyboardEvent): boolean {
    if (lastModel === null) {
      return false;
    }
    if (event.key === 'Escape' && state.pendingTerminateName !== null) {
      cancelTerminate();
      return true;
    }
    if (event.key === 'Escape') {
      if (!state.trayOpen) {
        return false;
      }
      state.trayOpen = false;
      render();
      barElement?.focus();
      return true;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return false;
    }
    if (!state.trayOpen) {
      return false;
    }
    const rows = visibleRows();
    if (rows.length === 0) {
      return false;
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    state.selectedName = moveSandboxSelection(rows, state.selectedName, delta);
    render();
    focusSelectedRow();
    return true;
  }

  return { render, handleKeydown, isOpen: () => state.trayOpen };
}
