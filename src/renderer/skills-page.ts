import { createButton, createElement } from './dom';
import type {
  CommandRowView,
  SkillRowView,
  SkillsControlView,
  SkillsSectionView,
  SkillsView,
} from '../shared/skills-view';
import type { SkillOrder, SkillWindowKey } from '../shared/skills';

export interface SkillsTabActions {
  readonly setFilter: (filter: string) => void;
  readonly setOrder: (order: SkillOrder) => void;
  readonly setWindow: (window: SkillWindowKey) => void;
  readonly toggleSkill: (name: string, enabled: boolean) => void;
}

export interface SkillsTabModel {
  readonly view: SkillsView;
  readonly actions: SkillsTabActions;
}

function buildSegmentedControl<Value extends string>(
  control: SkillsControlView<Value>,
  className: string,
  idPrefix: string,
  onSelect: (value: Value) => void,
): HTMLElement {
  const group = createElement('div', className);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', control.groupLabel);
  group.append(createElement('span', 'order-label', control.label));
  for (const option of control.options) {
    const button = createButton(option.label, `order-btn${option.active ? ' is-active' : ''}`);
    button.id = `${idPrefix}-${option.value}`;
    button.setAttribute('aria-pressed', String(option.active));
    button.addEventListener('click', () => {
      onSelect(option.value);
    });
    group.append(button);
  }
  return group;
}

function buildMetric(row: SkillRowView): HTMLElement {
  const metric = createElement('div', 'skill-metric');
  metric.title = row.metric.tooltip;
  metric.append(
    createElement('span', 'metric-num', String(row.metric.count)),
    createElement('span', 'metric-label', row.metric.label),
    createElement('span', 'metric-alt', row.metric.secondary),
  );
  return metric;
}

function buildSkillRow(row: SkillRowView, actions: SkillsTabActions): HTMLElement {
  const element = createElement('div', `dense-row skill-row${row.off ? ' is-off' : ''}`);
  element.dataset['skill'] = row.name;
  const main = createElement('div', 'skill-main');
  const titleLine = createElement('div', 'skill-title-line');
  titleLine.append(
    createElement('span', 'skill-name', row.name),
    createElement('span', 'source-chip', row.sourceLabel),
  );
  if (row.off) {
    titleLine.append(createElement('span', 'off-badge', 'Off'));
  }
  main.append(titleLine, createElement('div', 'skill-desc', row.description));

  const switchCell = createElement('div', 'skill-switch-cell');
  const toggle = createButton('', `switch${row.off ? '' : ' is-on'}`);
  toggle.id = `skill-switch-${row.name}`;
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(!row.off));
  toggle.setAttribute('aria-label', `${row.name} skill`);
  toggle.dataset['skill'] = row.name;
  const thumb = createElement('span', 'switch-thumb');
  thumb.setAttribute('aria-hidden', 'true');
  toggle.append(thumb);
  toggle.addEventListener('click', () => {
    actions.toggleSkill(row.name, row.off);
  });
  switchCell.append(toggle);
  element.append(main, buildMetric(row), switchCell);
  return element;
}

function buildCommandRow(row: CommandRowView, readOnlyLabel: string): HTMLElement {
  const element = createElement('div', 'dense-row command-row');
  element.dataset['command'] = row.name;
  const main = createElement('div', 'command-main');
  const titleLine = createElement('div', 'command-title-line');
  titleLine.append(createElement('span', 'command-name', row.slashName));
  if (row.argumentHint !== null) {
    titleLine.append(createElement('span', 'arg-hint', row.argumentHint));
  }
  main.append(titleLine, createElement('div', 'command-desc', row.description));
  const meta = createElement('div', 'command-meta');
  meta.append(
    createElement('span', `type-badge ${row.commandType}`, row.typeBadge),
    createElement('span', 'readonly-cue', readOnlyLabel),
  );
  element.append(main, meta);
  return element;
}

function buildSection(
  section: SkillsSectionView,
  readOnlyLabel: string,
  actions: SkillsTabActions,
): HTMLElement {
  const element = createElement('section', 'settings-section');
  element.setAttribute('aria-labelledby', `${section.id}-heading`);
  const heading = createElement('div', 'section-heading');
  const title = createElement('h3', '', section.title);
  title.id = `${section.id}-heading`;
  heading.append(title, createElement('span', 'section-count', String(section.count)));
  if (section.readOnly) {
    heading.append(createElement('span', 'readonly-cue', readOnlyLabel));
  }
  const table = createElement('div', 'dense-table');
  if (section.emptyState !== null) {
    table.append(createElement('div', 'empty-state', section.emptyState));
  } else if (section.id === 'skills') {
    for (const row of section.skills) {
      table.append(buildSkillRow(row, actions));
    }
  } else {
    for (const row of section.commands) {
      table.append(buildCommandRow(row, readOnlyLabel));
    }
  }
  element.append(heading, table);
  return element;
}

function buildToolbar(model: SkillsTabModel): HTMLElement {
  const { view, actions } = model;
  const toolbar = createElement('div', 'toolbar');

  const filter = createElement('input', 'filter-input');
  filter.id = 'skills-filter';
  filter.type = 'search';
  filter.placeholder = view.filterPlaceholder;
  filter.setAttribute('aria-label', view.filterLabel);
  filter.autocomplete = 'off';
  filter.spellcheck = false;
  filter.value = view.filter;
  filter.addEventListener('input', () => {
    actions.setFilter(filter.value);
  });

  toolbar.append(
    filter,
    buildSegmentedControl(view.orderControl, 'order-toggle', 'skills-order', actions.setOrder),
    buildSegmentedControl(
      view.windowControl,
      'window-toggle order-toggle',
      'skills-window',
      actions.setWindow,
    ),
    createElement('span', 'result-summary', view.summary),
  );
  return toolbar;
}

export function renderSkillsTab(container: HTMLElement, model: SkillsTabModel): void {
  const content = createElement('div', 'skills-settings');
  content.append(createElement('p', 'intro', model.view.intro), buildToolbar(model));
  for (const section of model.view.sections) {
    content.append(buildSection(section, model.view.readOnlyLabel, model.actions));
  }
  container.replaceChildren(content);
}
