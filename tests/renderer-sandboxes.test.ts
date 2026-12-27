import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const sandboxesSource = readFileSync(path.join(root, 'src/renderer/sandboxes.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

describe('Sandboxes main tab shell', () => {
  it('declares Terminal, Artifacts and Sandboxes tabs with counts', () => {
    expect(html).toContain('id="tab-terminal"');
    expect(html).toContain('id="tab-artifacts"');
    expect(html).toContain('id="tab-sandboxes"');
    expect(html).toMatch(/Artifacts <span id="artifact-count" class="tab-count">0<\/span>/u);
    expect(html).toMatch(/Sandboxes <span id="sandbox-count" class="tab-count">0<\/span>/u);
    expect(html).toContain('id="sandboxes-pane"');
  });

  it('keeps the tab bar visible outside a Draft even with no Focused Session', () => {
    expect(rendererSource).toContain('mainTabVisibility({');
    expect(rendererSource).toContain('artifactsTab.disabled = !visibility.artifactsEnabled;');
    expect(rendererSource).toContain('sandboxesTab.disabled = !visibility.sandboxesEnabled;');
    expect(rendererSource).toContain('mainTabs.hidden = false;');
  });

  it('renders the Sandboxes pane from the validated snapshot bridge', () => {
    expect(rendererSource).toContain('getSandboxSnapshot()');
    expect(rendererSource).toContain('onSandboxChanged(applySandboxSnapshot)');
    expect(rendererSource).toContain('createSandboxesPane(sandboxesPane)');
    expect(rendererSource).not.toContain('kde-harness');
  });

  it('shows no Sandbox status inside the Terminal pane', () => {
    expect(rendererSource).not.toContain('sbx-');
    expect(rendererSource).not.toContain('state-badge');
  });
});

describe('Sandboxes page surface', () => {
  it('renders the count line, This Session empty states and the All Sandboxes tray', () => {
    expect(sandboxesSource).toContain('sandboxCountLine');
    expect(sandboxesSource).toContain('sandboxSummaryLine');
    expect(sandboxesSource).toContain('sandboxAttentionWarning');
    expect(sandboxesSource).toContain('SANDBOX_COPY.thisSessionTitle');
    expect(sandboxesSource).toContain('SANDBOX_COPY.noFocusedSession');
    expect(sandboxesSource).toContain('SANDBOX_COPY.noLinkedSandbox');
    expect(sandboxesSource).toContain('All Sandboxes');
    expect(sandboxesSource).toContain('SANDBOX_COPY.unlinkedLine');
    expect(sandboxesSource).toContain('sbx-tray-bar');
    expect(sandboxesSource).toContain('sbx-tray-panel');
  });

  it('wires filters, sort, selection and folding without a separate Fold button', () => {
    expect(sandboxesSource).toContain('SANDBOX_FILTERS');
    expect(sandboxesSource).toContain('sortSandboxRows');
    expect(sandboxesSource).toContain('defaultSandboxSelection');
    expect(sandboxesSource).toContain('moveSandboxSelection');
    expect(sandboxesSource).toContain("event.key === 'Escape'");
    expect(sandboxesSource).toContain("'ArrowDown'");
    expect(sandboxesSource).toContain("'ArrowUp'");
    expect(sandboxesSource).not.toContain('Fold All Sandboxes</');
    expect(sandboxesSource).not.toMatch(/>\s*Fold\s*</u);
  });

  it('shows badges, host facts and no lifecycle action buttons', () => {
    expect(sandboxesSource).toContain('appendBadges');
    expect(sandboxesSource).toContain('appendFacts');
    expect(sandboxesSource).toContain('sandboxFacts');
    expect(sandboxesSource).not.toContain('Terminate');
    expect(sandboxesSource).not.toContain('Start Sandbox');
    expect(sandboxesSource).not.toContain('Retry start');
    expect(sandboxesSource).not.toContain('Started');
    expect(sandboxesSource).not.toContain('Uptime');
    expect(sandboxesSource).not.toContain('Sandbox Path');
  });

  it('disables filters and shows no inventory copy when inventory is unreadable', () => {
    expect(sandboxesSource).toContain('filterButton.disabled = true;');
    expect(sandboxesSource).toContain('SANDBOX_COPY.noInventory');
    expect(sandboxesSource).toContain('sandboxesUnavailableBanner');
    expect(sandboxesSource).toContain('sandboxesDrmBanner');
  });
});

describe('Sandboxes styles', () => {
  it('styles the pane, tray, badges and filter row', () => {
    expect(styleSource).toContain('.sandboxes-pane');
    expect(styleSource).toContain('.sbx-tray-bar');
    expect(styleSource).toContain('.state-badge');
    expect(styleSource).toContain('.sandbox-filters');
    expect(styleSource).toContain('.banner-unavailable');
    expect(styleSource).toContain('.banner-warning');
  });
});
