import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  SANDBOX_COPY,
  SANDBOX_FILTERS,
  SANDBOX_FILTER_LABELS,
  SANDBOX_STATE_LABELS,
  sandboxesDrmBanner,
  sandboxesUnavailableBanner,
} from '../src/shared/sandbox';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const sandboxesSource = readFileSync(path.join(root, 'src/renderer/sandboxes.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

function tabButtonId(label: string): string | null {
  const match = new RegExp(`id="([^"]+)"[^>]*>\\s*${label}`, 'u').exec(html);
  return match?.[1] ?? null;
}

describe('Sandboxes main tab shell', () => {
  it('declares Project, Conversation, Questions, Artifacts, Sandboxes and Terminal tabs in order with counts', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual([
      'tab-project',
      'tab-conversation',
      'tab-questions',
      'tab-artifacts',
      'tab-sandboxes',
      'tab-terminal',
    ]);
    expect(tabButtonId('Project')).toBe('tab-project');
    expect(tabButtonId('Conversation')).toBe('tab-conversation');
    expect(tabButtonId('Terminal')).toBe('tab-terminal');
    expect(tabButtonId('Questions')).toBe('tab-questions');
    expect(tabButtonId('Artifacts')).toBe('tab-artifacts');
    expect(tabButtonId('Sandboxes')).toBe('tab-sandboxes');
    expect(html).toContain('id="artifact-count"');
    expect(html).toContain('id="questionnaire-count"');
    expect(html).toContain('id="sandbox-count"');
    expect(html).toContain('id="questions-pane"');
    expect(html).toContain('id="sandboxes-pane"');
    expect(html).toContain('id="project-pane"');
    expect(html).not.toContain('id="notes-pane"');
  });

  it('wires the pane through the validated snapshot bridge and tab visibility rules', () => {
    expect(rendererSource).toContain('createSandboxesPane(sandboxesPane)');
    expect(rendererSource).toContain('mainTabVisibility(');
    expect(rendererSource).toContain('artifactsTab.disabled = !visibility.artifactsEnabled;');
    expect(rendererSource).toContain('getSandboxSnapshot()');
    expect(rendererSource).toContain('onSandboxChanged(applySandboxSnapshot)');
    expect(rendererSource).not.toContain('kde-harness');
  });

  it('keeps Sandbox status out of the Terminal pane code', () => {
    expect(rendererSource).not.toContain('sbx-');
    expect(rendererSource).not.toContain('state-badge');
  });
});

describe('Sandboxes page surface', () => {
  it('exposes the createSandboxesPane factory', async () => {
    const modulePath = ['..', 'src', 'renderer', 'sandboxes'].join('/');
    const loaded = (await import(/* @vite-ignore */ modulePath)) as Record<string, unknown>;
    expect(loaded['createSandboxesPane']).toBeTypeOf('function');
  });

  it('uses the shared copy and labels', () => {
    expect(SANDBOX_COPY.thisSessionTitle).toBe('This Session');
    expect(SANDBOX_COPY.noFocusedSessionMeta).toBe('No Session focused');
    expect(SANDBOX_COPY.noFocusedSession).toBe('No Session focused.');
    expect(SANDBOX_COPY.noLinkedSandbox).toBe('No Sandbox linked to this Session.');
    expect(SANDBOX_COPY.unlinkedLine).toBe('Unlinked — no Session references this Sandbox');
    expect(SANDBOX_COPY.allSandboxesTitle).toBe('All Sandboxes');
    expect(SANDBOX_FILTERS).toEqual(['all', 'live', 'linked', 'unlinked', 'failed']);
    expect(SANDBOX_FILTER_LABELS.failed).toBe('Start failed');
    expect(sandboxesUnavailableBanner('Podman is not installed.')).toBe(
      'Sandboxes unavailable — Podman is not installed.',
    );
    expect(sandboxesDrmBanner('DRM render node /dev/dri/renderD128 is missing')).toBe(
      'Cannot start Sandboxes — DRM render node /dev/dri/renderD128 is missing',
    );
    expect(sandboxesSource).toContain('SANDBOX_COPY.noFocusedSessionMeta');
    expect(sandboxesSource).toContain('SANDBOX_COPY.allSandboxesTitle');
    expect(sandboxesSource).toContain('SANDBOX_COPY.unlinkedLine');
    expect(sandboxesSource).toContain('sandboxesUnavailableBanner');
    expect(sandboxesSource).toContain('sandboxesDrmBanner');
  });

  it('renders badge labels for every state and an Unlinked badge', () => {
    expect(Object.values(SANDBOX_STATE_LABELS)).toEqual([
      'Live',
      'Starting',
      'Not ready',
      'Stopped',
      'Missing',
      'Start failed',
      'Terminating…',
      'Unavailable',
    ]);
    expect(sandboxesSource).toContain("'Unlinked'");
    expect(sandboxesSource).toContain('appendBadges');
    expect(sandboxesSource).toContain('sandboxFacts');
  });

  it('keys rows by Sandbox Name and marks the selected filter', () => {
    expect(sandboxesSource).toContain("dataset['sandboxName']");
    expect(sandboxesSource).not.toContain('sandboxId');
    expect(sandboxesSource).toContain("'choice-check'");
    expect(sandboxesSource).toContain("setAttribute('aria-pressed'");
  });

  it('handles keyboard selection and folding without a separate Fold button', () => {
    expect(sandboxesSource).toContain("event.key === 'Escape'");
    expect(sandboxesSource).toContain("'ArrowDown'");
    expect(sandboxesSource).toContain("'ArrowUp'");
    expect(sandboxesSource).toContain('moveSandboxSelection');
    expect(sandboxesSource).not.toMatch(/>\s*Fold\s*</u);
  });

  it('ships Start, Retry and Terminate without removed metrics', () => {
    expect(sandboxesSource).toContain('projectSandboxActions');
    expect(sandboxesSource).toContain('Start Sandbox');
    expect(sandboxesSource).toContain('requestTerminate');
    expect(sandboxesSource).not.toContain('Started');
    expect(sandboxesSource).not.toContain('Uptime');
    expect(sandboxesSource).not.toContain('Sandbox Path');
  });

  it('confirms every Terminate in a dialog with the shared phase copy', () => {
    const dialogSource = readFileSync(
      path.join(root, 'src/renderer/sandbox-terminate-dialog.ts'),
      'utf8',
    );
    expect(sandboxesSource).toContain('createSandboxTerminateDialog');
    expect(sandboxesSource).toContain('requestTerminate');
    expect(sandboxesSource).toContain('terminateSandbox({ sandboxName: row.name');
    expect(dialogSource).toContain('sandboxTerminateConfirmation');
    expect(dialogSource).toContain("'alertdialog'");
    expect(dialogSource).toContain('copy.cancelLabel');
    expect(dialogSource).toContain('copy.confirmLabel');
    expect(dialogSource).toContain('btn-danger');
    expect(dialogSource).not.toContain("'Start Sandbox'");
    expect(rendererSource).toContain('terminateSandboxForRow');
    expect(rendererSource).toContain('terminateSandbox(request)');
    expect(styleSource).toContain('.btn-danger');
  });

  it('moves focus into the confirmation dialog and restores it on close', () => {
    expect(sandboxesSource).toContain('focusCancelButton');
    expect(sandboxesSource).toContain('.sbx-confirm-cancel');
    expect(sandboxesSource).toContain('restoreTrayFocus');
    expect(sandboxesSource).toMatch(
      /requestTerminate\(row: SandboxRow\)[\s\S]*focusCancelButton\(\)/u,
    );
  });

  it('renders terminate errors only from the snapshot operation state', () => {
    expect(sandboxesSource).not.toContain('terminateErrors');
    expect(rendererSource).not.toContain('sandboxTerminateErrors');
    expect(sandboxesSource).toContain('appendStatus');
    expect(sandboxesSource).not.toContain('Terminate failed');
  });

  it('never resets the selected filter when an action empties it', () => {
    expect(sandboxesSource).toContain('state.filter = key;');
    expect(sandboxesSource).not.toMatch(/state\.filter\s*=\s*'all'[^;]*;[^\n]*\n\s*render\(\);/u);
    expect(sandboxesSource).toContain('SANDBOX_COPY.noMatches');
  });

  it('disables filters when inventory is unreadable', () => {
    expect(sandboxesSource).toContain('filterButton.disabled = true;');
    expect(sandboxesSource).toContain('SANDBOX_COPY.noInventory');
  });
});

describe('Session row and context menu affordances', () => {
  const contextMenuSource = readFileSync(path.join(root, 'src/renderer/context-menu.ts'), 'utf8');

  it('renders Session rows as containers with real buttons inside', () => {
    expect(rendererSource).toContain("document.createElement('div')");
    expect(rendererSource).toContain("createElement('button', 'session-row-main')");
    expect(rendererSource).toContain('container.append(main, chip);');
    expect(rendererSource).toContain('container.append(main, start);');
    expect(rendererSource).toContain('sessionSandboxAffordance(');
    expect(rendererSource).not.toContain("button.className = classes.join(' ');");
  });

  it('focuses the Session and opens the Sandboxes tab from the chip', () => {
    expect(rendererSource).toContain('openSandboxesForSession(row.id);');
    expect(rendererSource).toContain("pendingMainTab = 'sandboxes';");
    expect(rendererSource).toContain('window.pocockpit.startSandbox(sessionId)');
  });

  it('adds Open Sandboxes and Start Sandbox to the Session context menu', () => {
    expect(contextMenuSource).toContain("createItem('Open Sandboxes'");
    expect(contextMenuSource).toContain("createItem('Start Sandbox'");
    expect(contextMenuSource).toContain("createItem('Rename'");
    expect(contextMenuSource).toContain("session.archived ? 'Unarchive' : 'Archive'");
    expect(rendererSource).toContain('openSandboxes: (sessionId) => {');
    expect(rendererSource).toContain('startSandbox: (sessionId) => {');
  });

  it('styles the Session row chip and Sandbox action controls', () => {
    for (const selector of [
      '.session-row-main',
      '.session-row-chip',
      '.session-row-start',
      '.sbx-card',
      '.sbx-actions',
    ]) {
      expect(styleSource).toContain(selector);
    }
  });
});

describe('Session rename focus and start request validation', () => {
  const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');

  it('recognises the Session row container in the rename focus claim', () => {
    expect(rendererSource).toContain("closest<HTMLElement>('.session-row, .archived-row')");
    expect(rendererSource).not.toContain("target.classList.contains('session-row')");
  });

  it('validates the outbound Sandbox start request before invoking IPC', () => {
    expect(preloadSource).toContain('parseSandboxStartRequest({ sessionId })');
    expect(preloadSource).toContain(
      "throw new Error('Refused to send an invalid Sandbox start request');",
    );
    expect(preloadSource.indexOf('parseSandboxStartRequest')).toBeLessThan(
      preloadSource.indexOf('IPC_CHANNELS.sandboxStart, request'),
    );
  });

  it('uses Sandbox Attachment vocabulary in the snapshot contract', () => {
    const bridgeSource = readFileSync(path.join(root, 'src/shared/bridge.ts'), 'utf8');
    expect(bridgeSource).toContain('parseSandboxAttachments');
    expect(bridgeSource).not.toContain('parseSandboxLinks');
    expect(rendererSource).not.toContain('sandboxRowForSession');
  });
});

describe('Sandboxes styles', () => {
  it('styles the pane, tray, badges, filter row and banners', () => {
    for (const selector of [
      '.sandboxes-pane',
      '.sbx-tray-bar',
      '.state-badge',
      '.sandbox-filters',
      '.banner-unavailable',
      '.banner-warning',
      '.choice-check',
    ]) {
      expect(styleSource).toContain(selector);
    }
  });
});
