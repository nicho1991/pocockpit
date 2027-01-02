import {
  SETTINGS_CLOSE_LABEL,
  SETTINGS_SUBTITLE,
  SETTINGS_TABS,
  SETTINGS_TITLE,
  settingsTabFor,
} from '../shared/settings';
import type { SettingsTabId } from '../shared/settings';
import { createButton, createElement } from './dom';
import { renderFootprintTab } from './footprint-page';
import type { FootprintTabModel } from './footprint-page';
import { renderSkillsTab } from './skills-page';
import type { SkillsTabModel } from './skills-page';

export const SETTINGS_RAIL_BUTTON_ID = 'rail-settings';

export interface SettingsPageActions {
  readonly close: () => void;
  readonly selectTab: (tab: SettingsTabId) => void;
}

export interface SettingsPageModel {
  readonly activeTab: SettingsTabId;
  readonly footprint: FootprintTabModel;
  readonly skills: SkillsTabModel;
  readonly actions: SettingsPageActions;
}

export function applySettingsTriggerState(button: HTMLElement, open: boolean): void {
  button.title = SETTINGS_TITLE;
  button.setAttribute('aria-label', SETTINGS_TITLE);
  button.setAttribute('aria-pressed', String(open));
  button.classList.toggle('active', open);
}

export function renderSettingsPage(container: HTMLElement, model: SettingsPageModel): void {
  const active = document.activeElement;
  const activeId = active instanceof HTMLElement && container.contains(active) ? active.id : null;
  const selection =
    active instanceof HTMLInputElement && activeId !== null
      ? { start: active.selectionStart, end: active.selectionEnd }
      : null;

  const page = createElement('div', 'settings-page');
  const header = createElement('div', 'create-top');
  const headText = createElement('div', 'create-head-text');
  headText.append(
    createElement('h2', 'create-title', SETTINGS_TITLE),
    createElement('p', 'create-sub', SETTINGS_SUBTITLE),
  );
  const close = createButton(SETTINGS_CLOSE_LABEL, 'btn btn-secondary');
  close.id = 'settings-close';
  close.addEventListener('click', model.actions.close);
  header.append(headText, close);

  const tabBar = createElement('div', 'settings-tab-bar');
  tabBar.id = 'settings-tab-bar';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Settings tabs');
  const activeTab = settingsTabFor(model.activeTab);
  for (const tab of SETTINGS_TABS) {
    const button = createButton(tab.label, 'settings-tab');
    button.id = `settings-tab-${tab.id}`;
    button.setAttribute('role', 'tab');
    button.dataset['tab'] = tab.id;
    button.setAttribute('aria-controls', 'settings-body');
    const selected = tab.id === activeTab.id;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    button.addEventListener('click', () => {
      model.actions.selectTab(tab.id);
    });
    tabBar.append(button);
  }

  const body = createElement('div', 'settings-tab-body');
  body.id = 'settings-body';
  body.setAttribute('role', 'tabpanel');
  body.setAttribute('aria-labelledby', `settings-tab-${activeTab.id}`);

  if (activeTab.id === 'skills') {
    renderSkillsTab(body, model.skills);
  } else if (activeTab.id === 'footprint') {
    renderFootprintTab(body, model.footprint);
  } else {
    const wrap = createElement('div', 'placeholder-wrap');
    const card = createElement('div', 'placeholder-card');
    const mark = createElement('span', 'placeholder-mark', activeTab.label.charAt(0));
    mark.setAttribute('aria-hidden', 'true');
    card.append(
      mark,
      createElement('h3', '', activeTab.label),
      createElement('p', '', activeTab.body),
    );
    wrap.append(card);
    body.append(wrap);
  }

  page.append(header, tabBar, body);
  container.replaceChildren(page);

  if (activeId !== null) {
    const replacement = document.getElementById(activeId);
    if (replacement !== null && container.contains(replacement)) {
      replacement.focus({ preventScroll: true });
      if (replacement instanceof HTMLInputElement && selection !== null) {
        if (selection.start !== null && selection.end !== null) {
          replacement.setSelectionRange(selection.start, selection.end);
        }
      }
    }
  }
}
