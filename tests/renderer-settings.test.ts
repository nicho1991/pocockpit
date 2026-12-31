import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const settingsPageSource = readFileSync(path.join(root, 'src/renderer/settings-page.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const settingsSource = readFileSync(path.join(root, 'src/shared/settings.ts'), 'utf8');

describe('Settings rail button and page mount', () => {
  it('mounts the Settings page as a main-pane section and removes the modal root', () => {
    expect(html).toContain('id="settings-pane"');
    expect(html).not.toContain('id="settings-root"');
    expect(html.indexOf('id="settings-pane"')).toBeGreaterThan(html.indexOf('id="main-pane"'));
    expect(html.indexOf('id="settings-pane"')).toBeLessThan(html.indexOf('id="terminal-views"'));
  });

  it('places the Settings gear in the rail foot under New Project', () => {
    expect(rendererSource).toContain('import {\n  SETTINGS_RAIL_BUTTON_ID,');
    expect(rendererSource).toContain('renderSettingsPage,');
    expect(rendererSource).toContain("const settingsPane = getElement('settings-pane');");
    expect(rendererSource).toContain("settings.className = 'rail-btn rail-settings'");
    expect(rendererSource).toContain('settings.id = SETTINGS_RAIL_BUTTON_ID;');
    expect(rendererSource).toContain('applySettingsTriggerState(settings, settingsPageOpen);');
    expect(rendererSource).toContain('foot.append(add, settings);');
  });

  it('opens and closes Settings from the rail gear', () => {
    const gearClick = rendererSource.slice(
      rendererSource.indexOf("settings.addEventListener('click', () => {"),
      rendererSource.indexOf('foot.append(add, settings);'),
    );
    expect(gearClick).toContain('if (settingsPageOpen) {');
    expect(gearClick).toContain('closeSettingsPage();');
    expect(gearClick).toContain('openSettingsPage();');
  });

  it('preserves focus on a rail button across rail re-renders', () => {
    const railRender = rendererSource.slice(
      rendererSource.indexOf('function renderRail'),
      rendererSource.indexOf('function renderSessionList'),
    );
    expect(railRender).toContain('const focusedRailId =');
    expect(railRender).toContain('rail.contains(activeElement)');
    expect(railRender).toContain('document.getElementById(focusedRailId)');
    expect(railRender).toContain('replacement.focus({ preventScroll: true });');
    expect(railRender.indexOf('focusedRailId')).toBeLessThan(
      railRender.indexOf('rail.replaceChildren(projectList, ungroupedRow, bottom);'),
    );
    expect(
      railRender.indexOf('rail.replaceChildren(projectList, ungroupedRow, bottom);'),
    ).toBeLessThan(railRender.indexOf('replacement.focus({ preventScroll: true });'));
    expect(railRender).not.toContain('toggleSidebar');
    expect(railRender).not.toContain('rail-toggle');
  });

  it('marks the rail gear open with pressed state and the rail tokens', () => {
    expect(settingsPageSource).toContain('button.title = SETTINGS_TITLE;');
    expect(settingsPageSource).toContain("button.setAttribute('aria-label', SETTINGS_TITLE);");
    expect(settingsPageSource).toContain("button.setAttribute('aria-pressed', String(open));");
    expect(settingsPageSource).toContain("button.classList.toggle('active', open);");
    expect(settingsPageSource).not.toContain('aria-haspopup');
    expect(styleSource).toContain('.rail-settings');
    expect(styleSource).toContain('.rail-settings svg');
    expect(styleSource).toContain('.rail-settings.active');
  });
});

describe('Settings full page', () => {
  it('renders the settled header with Settings, subtitle and Close', () => {
    expect(settingsPageSource).toContain("createElement('h2', 'create-title', SETTINGS_TITLE)");
    expect(settingsPageSource).toContain("createElement('p', 'create-sub', SETTINGS_SUBTITLE)");
    expect(settingsPageSource).toContain("createButton(SETTINGS_CLOSE_LABEL, 'btn btn-secondary')");
    expect(settingsPageSource).toContain("close.id = 'settings-close';");
    expect(settingsPageSource).toContain("close.addEventListener('click', model.actions.close);");
    expect(settingsPageSource).toContain("const header = createElement('div', 'create-top');");
    expect(settingsPageSource).toContain("createElement('div', 'create-head-text')");
  });

  it('renders a main-tab-style tab bar from the shared Settings model', () => {
    expect(settingsPageSource).toContain('SETTINGS_TABS');
    expect(settingsPageSource).toContain('settingsTabFor(model.activeTab)');
    expect(settingsPageSource).toContain(
      "const tabBar = createElement('div', 'settings-tab-bar');",
    );
    expect(settingsPageSource).toContain("tabBar.setAttribute('role', 'tablist');");
    expect(settingsPageSource).toContain("tabBar.setAttribute('aria-label', 'Settings tabs');");
    expect(settingsPageSource).toContain("createButton(tab.label, 'settings-tab')");
    expect(settingsPageSource).toContain("button.dataset['tab'] = tab.id;");
    expect(settingsPageSource).toContain("button.setAttribute('role', 'tab');");
    expect(settingsPageSource).toContain("button.setAttribute('aria-controls', 'settings-body');");
    expect(settingsPageSource).toContain("button.setAttribute('aria-selected', String(selected));");
    expect(settingsPageSource).toContain("button.classList.toggle('active', selected);");
    expect(settingsPageSource).toContain("body.setAttribute('role', 'tabpanel');");
    expect(settingsPageSource).toContain(
      "body.setAttribute('aria-labelledby', `settings-tab-${activeTab.id}`);",
    );
  });

  it('renders each tab placeholder body with the settled copy', () => {
    expect(settingsPageSource).toContain("createElement('h3', '', activeTab.label)");
    expect(settingsPageSource).toContain("createElement('p', '', activeTab.body)");
    expect(settingsPageSource).toContain("'placeholder-wrap'");
    expect(settingsPageSource).toContain("'placeholder-card'");
    expect(settingsPageSource).toContain("'placeholder-mark'");
    expect(settingsPageSource).not.toContain('innerHTML');
    expect(settingsPageSource.toLowerCase()).not.toContain('prototype');
    expect(settingsSource.toLowerCase()).not.toContain('prototype');
  });

  it('keeps no modal shell, dialog role, focus trap or shortcut suppression', () => {
    expect(settingsPageSource).not.toMatch(/dialog|modal|aria-modal/iu);
    expect(settingsPageSource).not.toContain('backdrop');
    expect(settingsPageSource).not.toContain('aria-haspopup');
    expect(settingsPageSource).not.toContain('aria-expanded');
    expect(settingsPageSource).not.toContain("event.key === 'Tab'");
    expect(settingsPageSource).not.toContain('cycleFocus');
    expect(settingsPageSource).not.toContain('wrapIndex');
    expect(settingsPageSource).not.toContain('focusin');
    expect(settingsPageSource).not.toContain('isInsideDialog');
    expect(settingsPageSource).not.toContain('stopPropagation');
    expect(existsSync(path.join(root, 'src/renderer/settings-dialog.ts'))).toBe(false);
    expect(rendererSource).not.toContain('settingsDialog');
    expect(rendererSource).not.toContain('settings-dialog');
  });
});

describe('Settings pane mode and navigation', () => {
  it('adds a highest-priority settings pane mode that hides main tabs and other panes', () => {
    const currentPane = functionBody(rendererSource, 'currentPaneMode');
    expect(currentPane).toContain('settingsOpen: settingsPageOpen,');

    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain("settingsOpen: paneMode === 'settings',");
    const settingsBranch = sync.slice(
      sync.indexOf("if (paneMode === 'settings') {"),
      sync.indexOf("if (paneMode === 'new-project') {"),
    );
    expect(settingsBranch).toContain('mainTabs.hidden = true;');
    expect(settingsBranch).toContain('hideFocusedContentPanes();');
    expect(settingsBranch).toContain('hideProjectPane();');
    expect(settingsBranch).toContain('archivePane.hidden = true;');
    expect(settingsBranch).toContain('draftPane.hidden = true;');
    expect(settingsBranch).toContain('newProjectPane.hidden = true;');
    expect(settingsBranch).not.toContain('activeMainTab =');
  });

  it('renders the page into the settings pane only while open and remembers the selected tab', () => {
    const pane = functionBody(rendererSource, 'renderSettingsPaneDom');
    expect(pane).toContain('if (!settingsPageOpen) {');
    expect(pane).toContain('settingsPane.hidden = true;');
    expect(pane).toContain('settingsPane.replaceChildren();');
    expect(pane).toContain('renderSettingsPage(settingsPane, {');
    expect(pane).toContain('activeTab: settingsActiveTab,');
    expect(pane).toContain('close: closeSettingsPage,');
    expect(pane).toContain('settingsActiveTab = tab;');
    expect(pane).toContain('renderSettingsPaneDom();');
    expect(rendererSource).toContain(
      'let settingsActiveTab: SettingsTabId = DEFAULT_SETTINGS_TAB;',
    );
    const open = functionBody(rendererSource, 'openSettingsPage');
    expect(open).toContain('settingsPageOpen = true;');
    expect(open).not.toContain('settingsActiveTab = DEFAULT_SETTINGS_TAB');
  });

  it('closes Settings from Close and Escape and restores focus to the rail gear', () => {
    const close = functionBody(rendererSource, 'closeSettingsPage');
    expect(close).toContain('settingsPageOpen = false;');
    expect(close).toContain('focusAfterRender(`#${SETTINGS_RAIL_BUTTON_ID}`);');
    expect(close).toContain('render(false);');

    const keydown = rendererSource.slice(
      rendererSource.indexOf("document.addEventListener(\n  'keydown',"),
      rendererSource.indexOf('emptyNewSessionButton.addEventListener'),
    );
    expect(keydown).toContain('if (settingsPageOpen) {');
    expect(keydown).toContain("if (event.key === 'Escape') {");
    expect(keydown).toContain('closeSettingsPage();');
  });

  it('leaves Settings when clicking a rail Project, a Session row or another page', () => {
    expect(functionBody(rendererSource, 'selectRailGroup')).toContain('settingsPageOpen = false;');
    expect(functionBody(rendererSource, 'renderSessionRow')).toContain('settingsPageOpen = false;');
    expect(functionBody(rendererSource, 'openNewSessionDraft')).toContain(
      'settingsPageOpen = false;',
    );
    expect(functionBody(rendererSource, 'openNewProjectPage')).toContain(
      'settingsPageOpen = false;',
    );
    expect(functionBody(rendererSource, 'switchMainTab')).toContain('settingsPageOpen = false;');
  });

  it('replaces the old Settings-dialog gates with the Settings-pane-open check', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('!settingsPageOpen &&');
    expect(rendererSource).not.toContain('settingsDialog.isOpen()');
    expect(rendererSource).toContain('if (settingsPageOpen) {');
  });
});

describe('Settings page styling', () => {
  it('styles the page header, tabs, body and placeholder cards with theme tokens', () => {
    for (const selector of [
      '.settings-pane',
      '.settings-page',
      '.settings-tab-bar',
      '.settings-tab',
      '.settings-tab:hover',
      '.settings-tab.active',
      '.settings-tab.active::after',
      '.settings-tab-body',
      '.placeholder-wrap',
      '.placeholder-card',
      '.placeholder-mark',
      '.placeholder-card h3',
      '.placeholder-card p',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(styleSource).toContain('var(--accent)');
    expect(styleSource).toContain('var(--border)');
    expect(styleSource).toContain('var(--surface)');
  });

  it('removes the old modal shell, overlay and section styles', () => {
    for (const selector of [
      '.settings-backdrop',
      '.settings-dialog',
      '.settings-head',
      '.settings-close',
      '.settings-nav',
      '.settings-section-btn',
      '.settings-content',
      '.settings-placeholder-card',
      '.settings-placeholder-mark',
    ]) {
      expect(styleSource).not.toContain(selector);
    }
    expect(settingsPageSource).not.toContain('settings-backdrop');
    expect(settingsPageSource).not.toContain('settings-dialog');
  });
});
