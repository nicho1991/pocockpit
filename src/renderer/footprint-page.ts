import {
  FOOTPRINT_COPY,
  FOOTPRINT_GROUPS,
  footprintCopyLabel,
  footprintGroupConfirmCopy,
  footprintGroupDefinition,
  footprintGroupStats,
  footprintIsRefreshing,
  footprintItemsForGroup,
  footprintRefreshLabel,
  footprintReportTotals,
  footprintSafeItemsCountLabel,
  footprintScanStatusText,
  footprintSizeLabel,
  formatFootprintSize,
} from '../shared/footprint';
import type {
  FootprintGroupId,
  FootprintItem,
  FootprintReport,
  FootprintUiState,
} from '../shared/footprint';
import { createButton, createElement } from './dom';

export interface FootprintTabActions {
  readonly refresh: () => void;
  readonly selectGroup: (group: FootprintGroupId) => void;
  readonly copyCommand: (item: FootprintItem) => void;
  readonly requestRemove: (itemId: string) => void;
  readonly requestGroupRemove: (group: FootprintGroupId) => void;
  readonly cancelRemove: () => void;
  readonly confirmRemove: () => void;
}

export interface FootprintTabModel {
  readonly state: FootprintUiState;
  readonly actions: FootprintTabActions;
}

function buildScanningPlaceholder(): HTMLElement {
  const view = createElement('div', 'fp-scanning-view');
  view.setAttribute('role', 'status');
  const spinner = createElement('span', 'fp-spinner fp-spinner-lg');
  spinner.setAttribute('aria-hidden', 'true');
  view.append(
    spinner,
    createElement('div', '', FOOTPRINT_COPY.scanHeading),
    createElement('p', '', FOOTPRINT_COPY.scanHint),
  );
  return view;
}

function buildResultLine(text: string, error = false): HTMLElement {
  const result = createElement('div', error ? 'fp-result fp-result-error' : 'fp-result');
  result.setAttribute('role', 'status');
  const mark = createElement('span', '', error ? '!' : '✓');
  mark.setAttribute('aria-hidden', 'true');
  result.append(mark, createElement('span', '', text));
  return result;
}

function buildRefreshControl(state: FootprintUiState, refresh: () => void): HTMLElement {
  const wrap = createElement('div', 'fp-refresh');
  const status = createElement('span', 'fp-scan-status', footprintScanStatusText(state));
  status.setAttribute('aria-live', 'polite');
  const button = createButton(footprintRefreshLabel(state), 'btn btn-secondary btn-small');
  button.id = 'footprint-refresh';
  button.dataset['action'] = 'refresh';
  if (state.scanning) {
    button.disabled = true;
    const spinner = createElement('span', 'fp-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    button.prepend(spinner);
  }
  button.addEventListener('click', () => {
    if (!state.scanning) {
      refresh();
    }
  });
  wrap.append(status, button);
  return wrap;
}

function buildIndex(
  state: FootprintUiState,
  report: FootprintReport | null,
  selectGroup: (group: FootprintGroupId) => void,
): HTMLElement {
  const totals = footprintReportTotals(report);
  const aside = createElement('aside', 'fp-b-index');
  aside.setAttribute('aria-label', 'Footprint groups');
  aside.append(createElement('div', 'fp-b-index-title', FOOTPRINT_COPY.indexTitle));
  const totalLine = createElement('div', 'fp-b-totals');
  totalLine.append(
    createElement('span', '', `${String(totals.count)} ${FOOTPRINT_COPY.itemsReported}`),
    createElement('strong', '', formatFootprintSize(totals.bytes)),
  );
  aside.append(totalLine);

  const list = createElement('nav', 'fp-b-index-list');
  for (const group of FOOTPRINT_GROUPS) {
    const stats = footprintGroupStats(report, group.id);
    const selected = state.selectedGroup === group.id;
    const button = createElement('button', 'fp-b-group-btn');
    button.type = 'button';
    button.id = `footprint-group-${group.id}`;
    button.dataset['action'] = 'select-group';
    button.dataset['group'] = group.id;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
    const top = createElement('span', 'fp-b-group-top');
    top.append(
      createElement('span', 'fp-b-group-name', group.title),
      createElement('span', 'fp-size mono', formatFootprintSize(stats.bytes)),
    );
    const meta = createElement('span', 'fp-b-group-meta');
    meta.append(createElement('span', '', `${String(stats.count)} ${FOOTPRINT_COPY.itemsUnit}`));
    if (stats.safeCount > 0) {
      meta.append(
        createElement(
          'span',
          'fp-b-safe-tag',
          `${String(stats.safeCount)} ${FOOTPRINT_COPY.safeTagSuffix}`,
        ),
      );
    } else {
      meta.append(
        createElement(
          'span',
          '',
          stats.reportBytes > 0 ? FOOTPRINT_COPY.reportOnlyTag : FOOTPRINT_COPY.keptTag,
        ),
      );
    }
    button.append(top, meta);
    button.addEventListener('click', () => {
      selectGroup(group.id);
    });
    list.append(button);
  }
  aside.append(list);
  return aside;
}

function isConfirmingItem(state: FootprintUiState, itemId: string): boolean {
  return state.pendingConfirm?.kind === 'item' && state.pendingConfirm.id === itemId;
}

function isConfirmingGroup(state: FootprintUiState, group: FootprintGroupId): boolean {
  return state.pendingConfirm?.kind === 'group' && state.pendingConfirm.group === group;
}

function buildConfirmControls(
  text: string,
  targetKey: 'item' | 'group',
  targetId: string,
  actions: FootprintTabActions,
): HTMLElement {
  const suffix = targetKey === 'item' ? 'remove' : 'group-remove';
  const confirm = createElement('div', 'fp-confirm');
  confirm.setAttribute('role', 'group');
  confirm.setAttribute('aria-label', 'Confirm remove');
  confirm.append(createElement('span', 'fp-confirm-text', text));
  const confirmButton = createButton(FOOTPRINT_COPY.confirmRemove, 'btn btn-danger btn-small');
  confirmButton.id = `footprint-confirm-${suffix}`;
  confirmButton.dataset['action'] = 'confirm-remove';
  confirmButton.dataset[targetKey] = targetId;
  confirmButton.addEventListener('click', () => {
    actions.confirmRemove();
  });
  const cancelButton = createButton(FOOTPRINT_COPY.cancel, 'btn btn-secondary btn-small');
  cancelButton.id = `footprint-cancel-${suffix}`;
  cancelButton.dataset['action'] = 'cancel-remove';
  cancelButton.dataset[targetKey] = targetId;
  cancelButton.addEventListener('click', () => {
    actions.cancelRemove();
  });
  confirm.append(confirmButton, cancelButton);
  return confirm;
}

function buildGroupCleanControl(
  state: FootprintUiState,
  report: FootprintReport | null,
  group: FootprintGroupId,
  actions: FootprintTabActions,
): HTMLElement | null {
  const stats = footprintGroupStats(report, group);
  if (stats.safeCount === 0) {
    return null;
  }
  const wrap = createElement('div', 'fp-b-clean');
  if (isConfirmingGroup(state, group)) {
    wrap.append(
      buildConfirmControls(footprintGroupConfirmCopy(report, group), 'group', group, actions),
    );
    return wrap;
  }
  const button = createButton(FOOTPRINT_COPY.cleanSafeItems, 'btn btn-secondary btn-small');
  button.id = 'footprint-clean-safe-items';
  button.dataset['action'] = 'clean-safe-items';
  button.dataset['group'] = group;
  button.addEventListener('click', () => {
    actions.requestGroupRemove(group);
  });
  const pill = createElement('span', 'fp-count-pill', String(stats.safeCount));
  pill.title = footprintSafeItemsCountLabel(stats.safeCount);
  wrap.append(button, pill);
  return wrap;
}

function buildRow(
  state: FootprintUiState,
  item: FootprintItem,
  actions: FootprintTabActions,
): HTMLElement {
  const confirming = isConfirmingItem(state, item.id);
  const row = createElement('li', 'fp-row fp-row-table');
  row.dataset['item'] = item.id;
  const main = createElement('div', 'fp-cell-main');
  main.append(
    createElement('div', 'fp-row-path mono', item.path),
    createElement('div', 'fp-row-meta', item.meta),
  );
  const size = createElement('div', 'fp-cell-size', footprintSizeLabel(item.size));
  const status = createElement('div', 'fp-cell-status');
  status.append(createElement('span', `fp-pill fp-pill-${item.status}`, item.statusLabel));
  const action = createElement('div', 'fp-cell-action');
  if (item.status === 'safe' && !confirming) {
    const remove = createButton(FOOTPRINT_COPY.remove, 'btn btn-secondary btn-small');
    remove.dataset['action'] = 'remove';
    remove.dataset['item'] = item.id;
    remove.addEventListener('click', () => {
      actions.requestRemove(item.id);
    });
    action.append(remove);
  }
  row.append(main, size, status, action);
  if (item.status === 'report' && item.command !== undefined && item.command.length > 0) {
    const extra = createElement('div', 'fp-cell-cmd');
    const command = createElement('div', 'fp-cmd');
    const code = createElement('code', '', item.command);
    const copy = createButton(footprintCopyLabel(state, item.id), 'btn btn-secondary btn-small');
    copy.id = `footprint-copy-${item.id}`;
    copy.dataset['action'] = 'copy';
    copy.dataset['item'] = item.id;
    copy.addEventListener('click', () => {
      actions.copyCommand(item);
    });
    command.append(code, copy);
    extra.append(command);
    row.append(extra);
  } else if (confirming) {
    const extra = createElement('div', 'fp-cell-confirm');
    extra.append(buildConfirmControls(FOOTPRINT_COPY.itemConfirm, 'item', item.id, actions));
    row.append(extra);
  }
  return row;
}

function buildGroupRows(
  state: FootprintUiState,
  report: FootprintReport | null,
  group: FootprintGroupId,
  actions: FootprintTabActions,
): HTMLElement {
  if (report === null) {
    if (state.scanning) {
      return buildScanningPlaceholder();
    }
    const view = createElement('div', 'fp-scanning-view');
    view.setAttribute('role', 'status');
    view.append(createElement('div', '', state.scanError ?? FOOTPRINT_COPY.emptyGroup));
    return view;
  }
  const items = footprintItemsForGroup(report, group);
  if (items.length === 0) {
    return createElement('div', 'fp-lane-empty', FOOTPRINT_COPY.emptyGroup);
  }
  const rows = createElement('ul', 'fp-rows');
  for (const item of items) {
    rows.append(buildRow(state, item, actions));
  }
  return rows;
}

export function renderFootprintTab(container: HTMLElement, model: FootprintTabModel): void {
  const { state, actions } = model;
  const busy = footprintIsRefreshing(state);
  const wrapper = createElement('div', busy ? 'fp-busy' : '');
  if (busy) {
    wrapper.setAttribute('aria-busy', 'true');
  }
  const root = createElement('div', 'fp-b');
  root.append(buildIndex(state, state.report, actions.selectGroup));

  const detail = createElement('section', 'fp-b-detail');
  detail.setAttribute('aria-labelledby', 'fp-b-detail-title');
  const group = footprintGroupDefinition(state.selectedGroup);
  const head = createElement('header', 'fp-b-detail-head');
  const heading = createElement('div');
  const title = createElement('h3', '', group.title);
  title.id = 'fp-b-detail-title';
  heading.append(title, createElement('p', '', group.blurb));
  const actionsWrap = createElement('div', 'fp-b-detail-actions');
  actionsWrap.append(buildRefreshControl(state, actions.refresh));
  const cleanControl = buildGroupCleanControl(state, state.report, state.selectedGroup, actions);
  if (cleanControl !== null) {
    actionsWrap.append(cleanControl);
  }
  head.append(heading, actionsWrap);
  detail.append(head);

  const result = state.results[state.selectedGroup];
  if (result !== undefined) {
    const resultWrap = createElement('div', 'fp-b-detail-result');
    resultWrap.append(buildResultLine(result.text, result.error));
    detail.append(resultWrap);
  } else if (state.scanError !== null) {
    const resultWrap = createElement('div', 'fp-b-detail-result');
    resultWrap.append(buildResultLine(state.scanError, true));
    detail.append(resultWrap);
  }

  detail.append(buildGroupRows(state, state.report, state.selectedGroup, actions));
  root.append(detail);
  wrapper.append(root);
  container.append(wrapper);
}
