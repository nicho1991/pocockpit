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
  it('declares Terminal, Artifacts and Sandboxes tabs in order with counts', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual(['tab-terminal', 'tab-artifacts', 'tab-sandboxes']);
    expect(tabButtonId('Artifacts')).toBe('tab-artifacts');
    expect(tabButtonId('Sandboxes')).toBe('tab-sandboxes');
    expect(html).toContain('id="artifact-count"');
    expect(html).toContain('id="sandbox-count"');
    expect(html).toContain('id="sandboxes-pane"');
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

  it('keeps lifecycle actions and removed metrics out of this read-only surface', () => {
    expect(sandboxesSource).not.toContain('projectSandboxActions');
    expect(sandboxesSource).not.toContain('Terminate');
    expect(sandboxesSource).not.toContain('Start Sandbox');
    expect(sandboxesSource).not.toContain('Retry start');
    expect(sandboxesSource).not.toContain('Started');
    expect(sandboxesSource).not.toContain('Uptime');
    expect(sandboxesSource).not.toContain('Sandbox Path');
  });

  it('disables filters when inventory is unreadable', () => {
    expect(sandboxesSource).toContain('filterButton.disabled = true;');
    expect(sandboxesSource).toContain('SANDBOX_COPY.noInventory');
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
