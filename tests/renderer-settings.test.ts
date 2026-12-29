import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const settingsDialogSource = readFileSync(
  path.join(root, 'src/renderer/settings-dialog.ts'),
  'utf8',
);
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const settingsSource = readFileSync(path.join(root, 'src/shared/settings.ts'), 'utf8');

describe('Settings rail button', () => {
  it('mounts a dedicated settings root next to the confirm root', () => {
    expect(html).toContain('id="confirm-root"');
    expect(html).toContain('id="settings-root"');
    expect(html.indexOf('id="settings-root"')).toBeGreaterThan(html.indexOf('id="confirm-root"'));
  });

  it('places the Settings button directly under the new-session button in the rail foot', () => {
    expect(rendererSource).toContain('createSettingsDialog(settingsRoot)');
    expect(rendererSource).toContain('SETTINGS_RAIL_BUTTON_ID');
    expect(rendererSource).toContain(
      'applySettingsTriggerState(settings, settingsDialog.isOpen())',
    );
    expect(rendererSource).toContain('foot.append(add, settings);');
    expect(rendererSource).toContain("settings.className = 'rail-btn rail-settings'");
    expect(rendererSource).toContain('settingsDialog.toggle()');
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

  it('toggles the trigger label between Settings and Close settings with expanded state', () => {
    expect(settingsDialogSource).toContain("const label = open ? 'Close settings' : 'Settings';");
    expect(settingsDialogSource).toContain('button.title = label;');
    expect(settingsDialogSource).toContain("button.setAttribute('aria-label', label);");
    expect(settingsDialogSource).toContain("button.setAttribute('aria-haspopup', 'dialog');");
    expect(settingsDialogSource).toContain("button.setAttribute('aria-expanded', String(open));");
    expect(settingsDialogSource).toContain("button.classList.toggle('active', open);");
    expect(settingsDialogSource).not.toContain('open: openDialog');
    expect(settingsDialogSource).not.toContain('close: closeDialog');
  });

  it('styles the gear button and its open state with the rail tokens', () => {
    expect(styleSource).toContain('.rail-settings');
    expect(styleSource).toContain('.rail-settings svg');
    expect(styleSource).toContain('.rail-settings.active');
  });
});

describe('Settings overlay dialog', () => {
  it('declares modal dialog semantics labelled by the visible Settings heading', () => {
    expect(settingsDialogSource).toContain("dialog.setAttribute('role', 'dialog');");
    expect(settingsDialogSource).toContain("dialog.setAttribute('aria-modal', 'true');");
    expect(settingsDialogSource).toContain(
      "dialog.setAttribute('aria-labelledby', 'settings-title');",
    );
    expect(settingsDialogSource).toContain("heading.id = 'settings-title';");
    expect(settingsDialogSource).toContain("createElement('h2', '', 'Settings')");
    expect(settingsDialogSource).toContain(
      "closeButton.setAttribute('aria-label', 'Close settings');",
    );
    expect(settingsDialogSource).toContain('settings-backdrop');
    expect(settingsDialogSource).toContain('settings-dialog');
  });

  it('renders the section list from the shared model and defaults to General', () => {
    expect(settingsDialogSource).toContain('SETTINGS_SECTIONS');
    expect(settingsDialogSource).toContain('DEFAULT_SETTINGS_SECTION');
    expect(settingsDialogSource).toContain('activeSection = DEFAULT_SETTINGS_SECTION;');
    expect(settingsDialogSource).toContain('settingsSectionFor(activeSection)');
    expect(settingsDialogSource).toContain("button.dataset['section'] = section.id;");
    expect(settingsDialogSource).toContain(
      "button.setAttribute('aria-pressed', String(selected));",
    );
    expect(settingsDialogSource).toContain("button.classList.toggle('active', selected);");
    expect(settingsDialogSource).toContain('settings-section-btn');
    expect(settingsDialogSource).toContain('settings-placeholder-card');
  });

  it('keeps prototype wording out of the shell', () => {
    expect(settingsDialogSource.toLowerCase()).not.toContain('prototype');
    expect(settingsSource.toLowerCase()).not.toContain('prototype');
  });

  it('closes from the close button, the backdrop and Escape', () => {
    expect(settingsDialogSource).toContain("closeButton.addEventListener('click'");
    expect(settingsDialogSource).toContain('event.target === backdrop');
    expect(settingsDialogSource).toContain("event.key === 'Escape'");
    expect(settingsDialogSource).toContain('event.preventDefault();');
    expect(settingsDialogSource).toContain('event.stopPropagation();');
  });

  it('moves focus into the dialog container, traps Tab and restores focus to the rail button', () => {
    expect(settingsDialogSource).toContain("event.key === 'Tab'");
    expect(settingsDialogSource).toContain('cycleFocus(event.shiftKey)');
    expect(settingsDialogSource).toContain('wrapIndex');
    expect(settingsDialogSource).toContain('focusin');
    expect(settingsDialogSource).toContain('isInsideDialog');
    expect(settingsDialogSource).toContain('dialog.focus({ preventScroll: true });');
    expect(settingsDialogSource).toContain('closeButton.focus({ preventScroll: true })');
    expect(settingsDialogSource).toMatch(
      /function openDialog\(\)[\s\S]*?dialog\.focus\(\{ preventScroll: true \}\);[\s\S]*?\n {2}\}/u,
    );
    expect(settingsDialogSource).toContain('SETTINGS_RAIL_BUTTON_ID');
    expect(settingsDialogSource).toContain('aria-expanded');
    expect(settingsDialogSource).toContain('aria-haspopup');
  });

  it('stops terminal autofocus and terminal shortcuts while the dialog is open', () => {
    expect(rendererSource).toContain('!settingsDialog.isOpen()');
    expect(rendererSource).toContain('if (settingsDialog.isOpen()) {');
  });

  it('styles the overlay, sections and placeholder card with theme tokens', () => {
    for (const selector of [
      '.settings-backdrop',
      '.settings-dialog',
      '.settings-head',
      '.settings-close',
      '.settings-nav',
      '.settings-section-btn',
      '.settings-section-btn.active',
      '.settings-content',
      '.settings-placeholder-card',
      '.settings-placeholder-mark',
    ]) {
      expect(styleSource).toContain(selector);
    }
    expect(styleSource).toContain('var(--scrim)');
    expect(styleSource).toContain('var(--shadow)');
    expect(styleSource.match(/--scrim:/gu)?.length ?? 0).toBe(2);
    expect(styleSource.match(/--shadow:/gu)?.length ?? 0).toBe(2);
    expect(settingsDialogSource).toContain('modal-backdrop settings-backdrop');
  });
});
