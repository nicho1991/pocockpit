import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const settingsPageSource = readFileSync(path.join(root, 'src/renderer/settings-page.ts'), 'utf8');
const skillsPageSource = readFileSync(path.join(root, 'src/renderer/skills-page.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const skillsSource = readFileSync(path.join(root, 'src/shared/skills.ts'), 'utf8');
const settingsSource = readFileSync(path.join(root, 'src/shared/settings.ts'), 'utf8');

describe('Skills tab page model', () => {
  it('uses the exact settled copy constants', () => {
    expect(skillsSource).toContain(
      "'Turning a skill off hides it globally by name from new Drafts and Sessions; already-running Sessions keep the skills they loaded.'",
    );
    expect(skillsSource).toContain("filterPlaceholder: 'Filter skills and commands…'");
    expect(skillsSource).toContain("filterLabel: 'Filter skills and commands'");
    expect(skillsSource).toContain("orderLabel: 'Show first'");
    expect(skillsSource).toContain("orderGroupLabel: 'Order of Skills and Commands'");
    expect(skillsSource).toContain("windowLabel: 'Invocations'");
    expect(skillsSource).toContain("windowGroupLabel: 'Invocation time window'");
    expect(skillsSource).toContain("last30: 'Last 30 days'");
    expect(skillsSource).toContain("allTime: 'All time'");
    expect(skillsSource).toContain("readOnly: 'Read-only'");
    expect(skillsSource).toContain("emptySkills: 'No matching skills'");
    expect(skillsSource).toContain("emptyCommands: 'No matching commands'");
  });

  it('removes the old Skills placeholder and renders the Skills tab through its own page', () => {
    expect(settingsSource).not.toContain('A Skills section would live here later.');
    expect(settingsPageSource).toContain("import { renderSkillsTab } from './skills-page';");
    expect(settingsPageSource).toContain('renderSkillsTab(body, model.skills);');
    expect(settingsPageSource).toContain("if (activeTab.id === 'skills') {");
    expect(settingsPageSource.indexOf("if (activeTab.id === 'skills') {")).toBeLessThan(
      settingsPageSource.indexOf("if (activeTab.id === 'footprint') {"),
    );
    expect(settingsPageSource).toContain('readonly skills: SkillsTabModel;');
  });
});

describe('Skills tab DOM rendering', () => {
  it('builds the Variant A layout with prototype classes and no innerHTML or modal shell', () => {
    for (const token of [
      "'skills-settings'",
      "'intro'",
      "'toolbar'",
      "'filter-input'",
      "'order-toggle'",
      "'window-toggle order-toggle'",
      "'order-label'",
      "`order-btn${option.active ? ' is-active' : ''}`",
      "'result-summary'",
      "'settings-section'",
      "'section-heading'",
      "'section-count'",
      "'readonly-cue'",
      "'dense-table'",
      "'skill-main'",
      "'skill-title-line'",
      "'skill-name'",
      "'source-chip'",
      "'off-badge'",
      "'skill-desc'",
      "'skill-metric'",
      "'metric-num'",
      "'metric-label'",
      "'metric-alt'",
      "'skill-switch-cell'",
      "'switch'",
      "'switch-thumb'",
      "'command-main'",
      "'command-title-line'",
      "'command-name'",
      "'arg-hint'",
      "'command-desc'",
      "'command-meta'",
      "'empty-state'",
    ]) {
      expect(skillsPageSource).toContain(token);
    }
    expect(skillsPageSource).toContain("`dense-row skill-row${row.off ? ' is-off' : ''}`");
    expect(skillsPageSource).toContain("createElement('div', 'dense-row command-row')");
    expect(skillsPageSource).toContain(
      "createElement('span', `type-badge ${row.commandType}`, row.typeBadge)",
    );
    expect(skillsPageSource).not.toContain('innerHTML');
    expect(skillsPageSource.toLowerCase()).not.toContain('prototype');
    expect(skillsPageSource).not.toMatch(/dialog|modal|aria-modal|backdrop/iu);
    expect(skillsPageSource).not.toContain('confirm(');
    expect(skillsPageSource).not.toContain('window.confirm');
  });

  it('renders the filter input, order and window controls and result summary', () => {
    const toolbar = functionBody(skillsPageSource, 'buildToolbar');
    expect(toolbar).toContain("filter.id = 'skills-filter';");
    expect(toolbar).toContain("filter.type = 'search';");
    expect(toolbar).toContain('filter.placeholder = view.filterPlaceholder;');
    expect(toolbar).toContain('actions.setFilter(filter.value);');
    expect(toolbar).toContain("createElement('span', 'result-summary', view.summary)");

    const segmented = skillsPageSource.slice(
      skillsPageSource.indexOf('function buildSegmentedControl'),
      skillsPageSource.indexOf('function buildMetric'),
    );
    expect(segmented).toContain("group.setAttribute('role', 'group');");
    expect(segmented).toContain("group.setAttribute('aria-label', control.groupLabel);");
    expect(segmented).toContain("createElement('span', 'order-label', control.label)");
    expect(segmented).toContain("button.setAttribute('aria-pressed', String(option.active));");
    expect(segmented).toContain('onSelect(option.value);');
    expect(skillsPageSource).toContain('buildSegmentedControl(view.orderControl,');
    expect(skillsPageSource).toContain('view.windowControl,');
  });

  it('renders skill rows with source, off state, metrics, tooltip and an immediate switch', () => {
    const row = functionBody(skillsPageSource, 'buildSkillRow');
    expect(row).toContain("createElement('span', 'skill-name', row.name)");
    expect(row).toContain("createElement('span', 'source-chip', row.sourceLabel)");
    expect(row).toContain("createElement('span', 'off-badge', 'Off')");
    expect(row).toContain("createElement('div', 'skill-desc', row.description)");
    expect(row).toContain("toggle.setAttribute('role', 'switch');");
    expect(row).toContain("toggle.setAttribute('aria-checked', String(!row.off));");
    expect(row).toContain("toggle.setAttribute('aria-label', `${row.name} skill`);");
    expect(row).toContain("`switch${row.off ? '' : ' is-on'}`");
    expect(row).toContain('actions.toggleSkill(row.name, row.off);');
    expect(row).not.toContain('confirm');

    const metric = functionBody(skillsPageSource, 'buildMetric');
    expect(metric).toContain('metric.title = row.metric.tooltip;');
    expect(metric).toContain("createElement('span', 'metric-num', String(row.metric.count))");
    expect(metric).toContain("createElement('span', 'metric-label', row.metric.label)");
    expect(metric).toContain("createElement('span', 'metric-alt', row.metric.secondary)");
  });

  it('renders read-only command rows with slash names, hints and type badges', () => {
    const row = functionBody(skillsPageSource, 'buildCommandRow');
    expect(row).toContain("createElement('span', 'command-name', row.slashName)");
    expect(row).toContain("createElement('span', 'arg-hint', row.argumentHint)");
    expect(row).toContain("createElement('span', 'readonly-cue', readOnlyLabel)");
    expect(row).not.toContain('switch');
    expect(row).not.toContain('toggleSkill');

    const section = functionBody(skillsPageSource, 'buildSection');
    expect(section).toContain('if (section.readOnly) {');
    expect(section).toContain("createElement('span', 'readonly-cue', readOnlyLabel)");
    expect(section).toContain('section.emptyState !== null');
    expect(section).toContain("section.id === 'skills'");
    expect(section).toContain('buildSkillRow(row, actions)');
    expect(section).toContain('buildCommandRow(row, readOnlyLabel)');
  });

  it('renders sections in the order supplied by the view model', () => {
    const tab = functionBody(skillsPageSource, 'renderSkillsTab');
    expect(tab).toContain('for (const section of model.view.sections) {');
    expect(tab).toContain(
      'content.append(buildSection(section, model.view.readOnlyLabel, model.actions));',
    );
  });
});

describe('Settings and renderer Skills wiring', () => {
  it('builds the pure view model from the live overview and filter state', () => {
    const pane = functionBody(rendererSource, 'renderSettingsPaneDom');
    expect(pane).toContain('view: buildSkillsView({');
    expect(pane).toContain('skills: skillsOverview.skills,');
    expect(pane).toContain('commands: skillsOverview.commands,');
    expect(pane).toContain('preferences: skillsOverview.preferences,');
    expect(pane).toContain('counts: skillsOverview.counts,');
    expect(pane).toContain('filter: skillsFilter,');
    expect(pane).toContain('setFilter: setSkillsFilter,');
    expect(pane).toContain('setOrder: setSkillsOrder,');
    expect(pane).toContain('setWindow: setSkillsWindow,');
    expect(pane).toContain('toggleSkill,');
    expect(rendererSource).toContain('let skillsOverview: SkillsOverview = EMPTY_SKILLS_OVERVIEW;');
    expect(rendererSource).toContain("let skillsFilter = '';");
  });

  it('fetches the overview on Settings open and Skills tab activation without a Footprint scan', () => {
    const refresh = functionBody(rendererSource, 'refreshSkillsOverview');
    expect(refresh).toContain('window.pocockpit.getSkillsOverview()');
    expect(refresh).toContain('skillsOverview = overview;');
    expect(refresh).toContain('renderSettingsPaneDom();');

    const activate = functionBody(rendererSource, 'activateSettingsTab');
    expect(activate).toContain("if (settingsState.activeTab === 'skills') {");
    expect(activate).toContain('refreshSkillsOverview();');
    expect(activate).toContain("if (settingsState.activeTab === 'footprint') {");
    const open = functionBody(rendererSource, 'openSettingsPage');
    expect(open).toContain('activateSettingsTab();');
    const pane = functionBody(rendererSource, 'renderSettingsPaneDom');
    expect(pane).toContain(
      "settingsState = settingsReduce(settingsState, { type: 'select-tab', tab });",
    );
    expect(pane).toContain('activateSettingsTab();');
    expect(rendererSource).toContain(
      "if (settingsPageOpen && settingsState.activeTab === 'footprint') {",
    );
    expect(rendererSource).not.toContain('footprintState.activeTab');
  });

  it('updates preferences optimistically through the preload bridge and reconciles responses', () => {
    const order = functionBody(rendererSource, 'setSkillsOrder');
    expect(order).toContain('preferences: { ...skillsOverview.preferences, order }');
    expect(order).toContain('renderSettingsPaneDom();');
    expect(order).toContain('applySkillsUpdate(window.pocockpit.setSkillsOrder(order));');

    const windowUpdate = functionBody(rendererSource, 'setSkillsWindow');
    expect(windowUpdate).toContain(
      'preferences: { ...skillsOverview.preferences, window: windowKey }',
    );
    expect(windowUpdate).toContain('window.pocockpit.setSkillsWindow(windowKey)');

    const toggle = functionBody(rendererSource, 'toggleSkill');
    expect(toggle).toContain(
      'const disabled = new Set(skillsOverview.preferences.disabledSkills);',
    );
    expect(toggle).toContain('disabled.add(name);');
    expect(toggle).toContain('disabled.delete(name);');
    expect(toggle).toContain('applySkillsUpdate(window.pocockpit.toggleSkill(name, enabled));');
    expect(toggle).not.toContain('confirm');

    const reconcile = functionBody(rendererSource, 'reconcileSkillsOverview');
    expect(reconcile).toContain('if (overview === null) {');
    expect(reconcile).toContain('refreshSkillsOverview();');
    expect(reconcile).toContain('skillsOverview = overview;');
    const apply = functionBody(rendererSource, 'applySkillsUpdate');
    expect(apply).toContain('void update.then(reconcileSkillsOverview');
  });

  it('applies live updates to Settings and the Draft menu and rolls back on failed updates', () => {
    const changed = functionBody(rendererSource, 'applySkillsChanged');
    expect(changed).toContain('skillsOverview = overview;');
    expect(changed).toContain('renderSettingsPaneDom();');
    expect(changed).toContain('updateSlashMenu();');
    expect(changed).toContain('refreshDraftCommandsForSkills();');

    const reconcile = functionBody(rendererSource, 'reconcileSkillsOverview');
    expect(reconcile).toContain('skillsOverview = overview;');
    expect(reconcile).toContain('renderSettingsPaneDom();');
    expect(reconcile).toContain('updateSlashMenu();');
    expect(reconcile).toContain('refreshDraftCommandsForSkills();');

    const refresh = functionBody(rendererSource, 'refreshSkillsOverview');
    expect(refresh).toContain('refreshDraftCommandsForSkills();');

    const toggle = functionBody(rendererSource, 'toggleSkill');
    expect(toggle).toContain('refreshDraftCommandsForSkills();');
    expect(toggle).not.toContain('confirm');
    expect(toggle).not.toContain('dialog');
    expect(toggle).not.toContain('modal');

    const apply = functionBody(rendererSource, 'applySkillsUpdate');
    expect(apply).toContain('refreshSkillsOverview()');
  });

  it('dims disabled rows, shows their switch off, and keeps preference changes modal-free', () => {
    const row = functionBody(skillsPageSource, 'buildSkillRow');
    expect(row).toContain("`dense-row skill-row${row.off ? ' is-off' : ''}`");
    expect(row).toContain("`switch${row.off ? '' : ' is-on'}`");
    expect(row).toContain("toggle.setAttribute('aria-checked', String(!row.off));");
    expect(row).toContain('actions.toggleSkill(row.name, row.off);');
    expect(skillsPageSource).not.toMatch(/dialog|modal|aria-modal|backdrop/iu);
    expect(rendererSource).not.toContain('window.confirm');
  });

  it('subscribes to live skillsChanged pushes and updates counts in place', () => {
    expect(rendererSource).toContain('window.pocockpit.onSkillsChanged(applySkillsChanged);');
    const changed = functionBody(rendererSource, 'applySkillsChanged');
    expect(changed).toContain('skillsOverview = overview;');
    expect(changed).toContain('renderSettingsPaneDom();');

    const filter = functionBody(rendererSource, 'setSkillsFilter');
    expect(filter).toContain('skillsFilter = filter;');
    expect(filter).toContain('renderSettingsPaneDom();');
  });

  it('preserves filter input focus and caret across re-renders', () => {
    expect(settingsPageSource).toContain('active instanceof HTMLInputElement && activeId !== null');
    expect(settingsPageSource).toContain('active.selectionStart');
    expect(settingsPageSource).toContain(
      'replacement.setSelectionRange(selection.start, selection.end);',
    );
    expect(skillsPageSource).toContain("filter.id = 'skills-filter';");
  });
});

describe('Skills tab styling', () => {
  it('ports the Variant A dense section styles with theme tokens', () => {
    for (const selector of [
      '.skills-settings',
      '.skills-settings .intro',
      '.skills-settings .toolbar',
      '.skills-settings .filter-input',
      '.skills-settings .result-summary',
      '.skills-settings .order-toggle',
      '.skills-settings .window-toggle',
      '.skills-settings .order-label',
      '.skills-settings .order-btn',
      '.skills-settings .order-btn.is-active',
      '.skills-settings .settings-section',
      '.skills-settings .section-heading',
      '.skills-settings .section-count',
      '.skills-settings .readonly-cue',
      '.skills-settings .dense-table',
      '.skills-settings .dense-row',
      '.skills-settings .dense-table .empty-state',
      '.skills-settings .skill-main',
      '.skills-settings .skill-title-line',
      '.skills-settings .skill-name',
      '.skills-settings .source-chip',
      '.skills-settings .off-badge',
      '.skills-settings .skill-desc',
      '.skills-settings .skill-row.is-off .skill-metric',
      '.skills-settings .skill-metric',
      '.skills-settings .metric-num',
      '.skills-settings .metric-label',
      '.skills-settings .metric-alt',
      '.skills-settings .skill-switch-cell',
      '.skills-settings .switch',
      '.skills-settings .switch .switch-thumb',
      '.skills-settings .switch.is-on',
      '.skills-settings .switch.is-on .switch-thumb',
      '.skills-settings .command-name',
      '.skills-settings .arg-hint',
      '.skills-settings .command-meta',
      '.skills-settings .type-badge',
      '.skills-settings .type-badge.builtin',
      '.skills-settings .type-badge.extension',
      '.skills-settings .type-badge.prompt',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(styleSource).toContain(
      '.skills-settings .switch.is-on .switch-thumb {\n  transform: translateX(14px);',
    );
    expect(styleSource).toContain('opacity: 0.5;');
  });
});
