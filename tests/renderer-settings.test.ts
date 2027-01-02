import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const settingsPageSource = readFileSync(path.join(root, 'src/renderer/settings-page.ts'), 'utf8');
const footprintPageSource = readFileSync(path.join(root, 'src/renderer/footprint-page.ts'), 'utf8');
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
    expect(pane).toContain('activeTab: settingsState.activeTab,');
    expect(pane).toContain('state: footprintState,');
    expect(pane).toContain('refresh: refreshFootprint,');
    expect(pane).toContain('selectGroup: selectFootprintGroup,');
    expect(pane).toContain('copyCommand: copyFootprintCommand,');
    expect(pane).toContain('close: closeSettingsPage,');
    expect(pane).toContain(
      "settingsState = settingsReduce(settingsState, { type: 'select-tab', tab });",
    );
    expect(pane).toContain('renderSettingsPaneDom();');
    expect(pane).toContain('activateSettingsTab();');
    expect(rendererSource).toContain(
      'let footprintState: FootprintUiState = initialFootprintState();',
    );
    expect(rendererSource).toContain(
      'let settingsState: SettingsUiState = initialSettingsUiState();',
    );
    expect(rendererSource).not.toContain('footprintState.activeTab');
    const open = functionBody(rendererSource, 'openSettingsPage');
    expect(open).toContain('settingsPageOpen = true;');
    expect(open).toContain('activateSettingsTab();');
    expect(open).not.toContain('footprintState = initialFootprintState()');

    const activate = functionBody(rendererSource, 'activateSettingsTab');
    expect(activate).toContain("if (settingsState.activeTab === 'footprint') {");
    expect(activate).toContain(
      "footprintState = footprintReduce(footprintState, { type: 'start-scan' });",
    );
    expect(activate).toContain('maybeStartFootprintScan();');
    expect(activate).toContain("if (settingsState.activeTab === 'skills') {");
    expect(activate).toContain('refreshSkillsOverview();');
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

describe('Footprint tab renderer', () => {
  it('renders the Footprint tab body through the shared model', () => {
    expect(settingsPageSource).toContain("if (activeTab.id === 'footprint') {");
    expect(settingsPageSource).toContain('renderFootprintTab(body, model.footprint);');
    expect(settingsPageSource).toContain('renderFootprintTab');
    expect(footprintPageSource).toContain('FOOTPRINT_GROUPS');
    expect(footprintPageSource).toContain('footprintGroupStats');
    expect(footprintPageSource).toContain('footprintReportTotals');
    expect(footprintPageSource).toContain("createElement('aside', 'fp-b-index')");
    expect(footprintPageSource).toContain("createElement('section', 'fp-b-detail')");
    expect(footprintPageSource).toContain("createElement('div', 'fp-b-totals')");
    expect(footprintPageSource).toContain("'fp-b-safe-tag'");
    expect(footprintPageSource).toContain("createElement('li', 'fp-row fp-row-table')");
    expect(footprintPageSource).toContain("createElement('span', `fp-pill fp-pill-${item.status}`");
    expect(footprintPageSource).toContain("createElement('div', 'fp-cmd')");
    expect(footprintPageSource).toContain('footprintCopyLabel(state, item.id)');
  });

  it('scans on first open and refreshes explicitly without polling or persistence', () => {
    expect(rendererSource).toContain('window.pocockpit.scanFootprint()');
    expect(rendererSource).toContain('maybeStartFootprintScan');
    expect(rendererSource).toContain('footprintScanInFlight');
    expect(rendererSource).toContain("type: 'scan-succeeded'");
    expect(rendererSource).toContain("type: 'scan-failed'");
    expect(rendererSource).toContain('FOOTPRINT_SCAN_FAILED_ERROR');
    expect(rendererSource).not.toContain('setInterval');
    expect(rendererSource).not.toContain('localStorage');
    expect(rendererSource).not.toContain('sessionStorage');

    const refresh = functionBody(rendererSource, 'refreshFootprint');
    expect(refresh).toContain("type: 'refresh-requested'");
    expect(refresh).toContain('renderSettingsPaneDom();');
    expect(refresh).toContain('maybeStartFootprintScan();');
    const scan = functionBody(rendererSource, 'maybeStartFootprintScan');
    expect(scan).toContain('if (footprintScanInFlight || !footprintState.scanning) {');
    expect(scan).toContain('window.pocockpit.scanFootprint()');
    expect(scan).toContain("type: 'scan-succeeded'");
    expect(scan).toContain('result.report');
  });

  it('copies report commands through the existing clipboard bridge and resets Copied', () => {
    const copy = functionBody(rendererSource, 'copyFootprintCommand');
    expect(copy).toContain('window.pocockpit.writeClipboardText(item.command);');
    expect(copy).toContain("type: 'copy-command'");
    expect(copy).toContain("type: 'clear-copied'");
    expect(copy).toContain('FOOTPRINT_COPY_FEEDBACK_MS');
    expect(copy).toContain('renderFootprintIfVisible();');
    expect(rendererSource).toContain("type: 'copy-command'");
    expect(footprintPageSource).toContain("copy.dataset['action'] = 'copy';");
    expect(footprintPageSource).toContain("copy.addEventListener('click', () => {");
    expect(footprintPageSource).not.toContain('writeClipboardText');
  });

  it('renders report commands for App data and Temp groups through the shared row renderer', () => {
    expect(footprintPageSource).toContain(
      "if (item.status === 'report' && item.command !== undefined && item.command.length > 0) {",
    );
    expect(footprintPageSource).toContain('copy.id = `footprint-copy-${item.id}`;');
    expect(footprintPageSource).not.toContain('pi-sessions');
    expect(footprintPageSource).not.toContain('pocockpit-agent');
    expect(footprintPageSource).not.toContain('tmp-subagents');
    expect(rendererSource).toContain('window.pocockpit.writeClipboardText(item.command);');
  });

  it('selects groups and clears open confirmations on tab/group switches and Escape', () => {
    const selectGroup = functionBody(rendererSource, 'selectFootprintGroup');
    expect(selectGroup).toContain("type: 'select-group'");
    expect(selectGroup).toContain('renderSettingsPaneDom();');
    expect(footprintPageSource).toContain("button.dataset['action'] = 'select-group';");
    expect(footprintPageSource).toContain("button.dataset['action'] = 'refresh';");
    const keydown = rendererSource.slice(
      rendererSource.indexOf("document.addEventListener(\n  'keydown',"),
      rendererSource.indexOf('emptyNewSessionButton.addEventListener'),
    );
    expect(keydown).toContain('if (footprintState.pendingConfirm !== null) {');
    expect(keydown).toContain('cancelFootprintRemove();');
    expect(functionBody(rendererSource, 'cancelFootprintRemove')).toContain(
      "type: 'cancel-confirm'",
    );
    expect(functionBody(rendererSource, 'closeSettingsPage')).toContain("type: 'cancel-confirm'");
  });

  it('offers Remove with an inline Confirm remove/Cancel prompt only for safe rows', () => {
    expect(footprintPageSource).toContain("if (item.status === 'safe' && !confirming) {");
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.remove');
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.itemConfirm');
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.confirmRemove');
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.cancel');
    expect(footprintPageSource).toContain("confirm.setAttribute('role', 'group');");
    expect(footprintPageSource).toContain("confirm.setAttribute('aria-label', 'Confirm remove');");
    expect(footprintPageSource).toContain("createElement('span', 'fp-confirm-text', text)");
    expect(footprintPageSource).toContain(
      "buildConfirmControls(FOOTPRINT_COPY.itemConfirm, 'item', item.id, actions)",
    );
    expect(footprintPageSource).toContain("confirmButton.dataset['action'] = 'confirm-remove';");
    expect(footprintPageSource).toContain("cancelButton.dataset['action'] = 'cancel-remove';");
    expect(footprintPageSource).toContain("remove.dataset['action'] = 'remove';");
    expect(footprintPageSource).toContain("const extra = createElement('div', 'fp-cell-confirm');");
    expect(footprintPageSource).toContain('isConfirmingItem(state, item.id)');
    expect(footprintPageSource).not.toMatch(/dialog|modal|aria-modal|backdrop/iu);
    expect(footprintPageSource).not.toContain('innerHTML');
  });

  it('wires single-item cleanup through the preload bridge and shared state transitions', () => {
    expect(functionBody(rendererSource, 'requestFootprintRemove')).toContain(
      "type: 'request-item-confirm'",
    );
    expect(functionBody(rendererSource, 'cancelFootprintRemove')).toContain(
      "type: 'cancel-confirm'",
    );
    const confirm = functionBody(rendererSource, 'confirmFootprintRemove');
    expect(confirm).toContain('window.pocockpit.cleanupFootprint(request)');
    expect(confirm).toContain("type: 'cleanup-started'");
    expect(confirm).toContain("type: 'cleanup-completed'");
    expect(confirm).toContain('renderFootprintIfVisible();');
    expect(confirm).toContain('footprintCleanupInFlight');
    expect(confirm).toContain('FOOTPRINT_CLEANUP_FAILED_ERROR');
    expect(rendererSource).toContain('let footprintCleanupInFlight = false;');
    expect(rendererSource).toContain('FOOTPRINT_CLEANUP_FAILED_ERROR');
    const pane = functionBody(rendererSource, 'renderSettingsPaneDom');
    expect(pane).toContain('requestRemove: requestFootprintRemove,');
    expect(pane).toContain('cancelRemove: cancelFootprintRemove,');
    expect(pane).toContain('confirmRemove: confirmFootprintRemove,');
    expect(rendererSource).not.toContain('setInterval');
  });

  it('offers Clean safe items with a count pill only when the group has safe items', () => {
    expect(footprintPageSource).toContain('buildGroupCleanControl');
    expect(footprintPageSource).toContain('footprintGroupStats');
    expect(footprintPageSource).toContain('if (stats.safeCount === 0) {');
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.cleanSafeItems');
    expect(footprintPageSource).toContain("button.id = 'footprint-clean-safe-items';");
    expect(footprintPageSource).toContain("button.dataset['action'] = 'clean-safe-items';");
    expect(footprintPageSource).toContain("button.dataset['group'] = group;");
    expect(footprintPageSource).toContain(
      "createElement('span', 'fp-count-pill', String(stats.safeCount))",
    );
    expect(footprintPageSource).toContain('footprintSafeItemsCountLabel(stats.safeCount)');
    expect(footprintPageSource).toContain('actions.requestGroupRemove(group)');
    expect(footprintPageSource).toContain("createElement('div', 'fp-b-clean')");
    const detailHead = footprintPageSource.slice(
      footprintPageSource.indexOf(
        "const actionsWrap = createElement('div', 'fp-b-detail-actions');",
      ),
      footprintPageSource.indexOf('detail.append(head);'),
    );
    expect(detailHead).toContain('buildRefreshControl(state, actions.refresh)');
    expect(detailHead).toContain('buildGroupCleanControl(');
    expect(detailHead).toContain('actionsWrap.append(cleanControl);');
  });

  it('confirms group cleanup inline with the settled copy and no modal shell', () => {
    expect(footprintPageSource).toContain('footprintGroupConfirmCopy(report, group)');
    expect(footprintPageSource).toContain('isConfirmingGroup(state, group)');
    expect(footprintPageSource).toContain(
      "const suffix = targetKey === 'item' ? 'remove' : 'group-remove';",
    );
    expect(footprintPageSource).toContain('confirmButton.id = `footprint-confirm-${suffix}`;');
    expect(footprintPageSource).toContain('cancelButton.id = `footprint-cancel-${suffix}`;');
    expect(footprintPageSource).toContain("confirm.setAttribute('role', 'group');");
    expect(footprintPageSource).toContain("confirm.setAttribute('aria-label', 'Confirm remove');");
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.confirmRemove');
    expect(footprintPageSource).toContain('FOOTPRINT_COPY.cancel');
    expect(footprintPageSource).toContain("confirmButton.dataset['action'] = 'confirm-remove';");
    expect(footprintPageSource).toContain("cancelButton.dataset['action'] = 'cancel-remove';");
    expect(footprintPageSource).not.toMatch(/dialog|modal|aria-modal|backdrop/iu);
    expect(footprintPageSource).not.toContain('innerHTML');
  });

  it('wires group cleanup through the preload bridge and shared state transitions', () => {
    const requestGroup = functionBody(rendererSource, 'requestFootprintGroupRemove');
    expect(requestGroup).toContain("type: 'request-group-confirm'");
    expect(requestGroup).toContain('renderSettingsPaneDom();');
    expect(requestGroup).toContain("document.getElementById('footprint-confirm-group-remove')");
    expect(requestGroup).toContain('?.focus({ preventScroll: true })');

    const confirm = functionBody(rendererSource, 'confirmFootprintRemove');
    expect(confirm).toContain('window.pocockpit.cleanupFootprint(request)');
    expect(confirm).toContain('pending === null || request === null');
    expect(confirm).not.toContain("pending?.kind !== 'item'");
    expect(confirm).toContain("type: 'cleanup-completed'");

    const cancel = functionBody(rendererSource, 'cancelFootprintRemove');
    expect(cancel).toContain("document.getElementById('footprint-clean-safe-items')");

    const pane = functionBody(rendererSource, 'renderSettingsPaneDom');
    expect(pane).toContain('requestGroupRemove: requestFootprintGroupRemove,');

    const keydown = rendererSource.slice(
      rendererSource.indexOf("document.addEventListener(\n  'keydown',"),
      rendererSource.indexOf('emptyNewSessionButton.addEventListener'),
    );
    expect(keydown).toContain('if (footprintState.pendingConfirm !== null) {');
    expect(keydown).toContain('cancelFootprintRemove();');
    expect(keydown).toContain('closeSettingsPage();');
    const settingsEscape = keydown.slice(keydown.indexOf('if (settingsPageOpen) {'));
    expect(settingsEscape.indexOf('cancelFootprintRemove();')).toBeLessThan(
      settingsEscape.indexOf('closeSettingsPage();'),
    );
  });

  it('re-renders immediately when cleanup starts and restores focus when Escape cancels', () => {
    const confirm = functionBody(rendererSource, 'confirmFootprintRemove');
    const startedIndex = confirm.indexOf("type: 'cleanup-started'");
    const renderIndex = confirm.indexOf('renderSettingsPaneDom();');
    const requestIndex = confirm.indexOf('window.pocockpit.cleanupFootprint(request)');
    expect(startedIndex).toBeGreaterThan(-1);
    expect(renderIndex).toBeGreaterThan(startedIndex);
    expect(requestIndex).toBeGreaterThan(renderIndex);
    expect(confirm).toContain('if (footprintCleanupInFlight) {');

    const cancel = functionBody(rendererSource, 'cancelFootprintRemove');
    expect(cancel).toContain("type: 'cancel-confirm'");
    expect(cancel).toContain('renderSettingsPaneDom();');
    expect(cancel).toContain('document.querySelectorAll<HTMLElement>(\'[data-action="remove"]\')');
    expect(cancel).toContain("element.dataset['item'] === pending.id");
    expect(cancel).toContain('target?.focus({ preventScroll: true });');
    expect(cancel).toContain(
      "document.getElementById('footprint-clean-safe-items')?.focus({ preventScroll: true });",
    );

    const keydown = rendererSource.slice(
      rendererSource.indexOf("document.addEventListener(\n  'keydown',"),
      rendererSource.indexOf('emptyNewSessionButton.addEventListener'),
    );
    const settingsEscape = keydown.slice(keydown.indexOf('if (settingsPageOpen) {'));
    expect(settingsEscape).toContain('cancelFootprintRemove();');
    expect(settingsEscape).not.toContain('renderFootprintIfVisible();');
  });

  it('renders inline results below the detail header and reports failures inline', () => {
    const resultIndex = footprintPageSource.indexOf(
      'const result = state.results[state.selectedGroup];',
    );
    expect(resultIndex).toBeGreaterThan(footprintPageSource.indexOf('detail.append(head);'));
    expect(resultIndex).toBeLessThan(
      footprintPageSource.indexOf(
        'detail.append(buildGroupRows(state, state.report, state.selectedGroup, actions));',
      ),
    );
    expect(footprintPageSource).toContain('buildResultLine(result.text, result.error)');
    expect(footprintPageSource).toContain('fp-result-error');
    expect(footprintPageSource).toContain("result.setAttribute('role', 'status');");
  });

  it('renders scanning, refreshing and busy states from the shared state model', () => {
    expect(footprintPageSource).toContain('buildScanningPlaceholder');
    expect(footprintPageSource).toContain("createElement('span', 'fp-spinner fp-spinner-lg')");
    expect(footprintPageSource).toContain("createElement('span', 'fp-spinner')");
    expect(footprintPageSource).toContain('footprintRefreshLabel(state)');
    expect(footprintPageSource).toContain('footprintScanStatusText(state)');
    expect(footprintPageSource).toContain('footprintIsRefreshing(state)');
    expect(footprintPageSource).toContain("wrapper.setAttribute('aria-busy', 'true');");
    expect(footprintPageSource).toContain('button.disabled = true;');
    expect(footprintPageSource).toContain('fp-busy');
    expect(footprintPageSource).not.toContain('innerHTML');
    expect(footprintPageSource.toLowerCase()).not.toContain('prototype');
    expect(footprintPageSource).not.toMatch(/dialog|modal|aria-modal/iu);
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
      '.fp-b',
      '.fp-b-index',
      '.fp-b-detail',
      '.fp-b-detail-head',
      '.fp-b-safe-tag',
      '.fp-pill-safe',
      '.fp-pill-report',
      '.fp-pill-info',
      '.fp-cmd',
      '.fp-rows',
      '.fp-row-table',
      '.fp-spinner',
      '.fp-scan-status',
      '.fp-scanning-view',
      '.fp-busy > .fp-b',
      '.fp-result',
      '.fp-result-error',
      '.fp-confirm',
      '.fp-confirm-text',
      '.fp-cell-confirm',
      '.fp-b-clean',
      '.fp-count-pill',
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
