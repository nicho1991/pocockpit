import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const htmlSource = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  let depth = 0;
  let started = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (character === '{') {
      depth += 1;
      started = true;
    } else if (character === '}') {
      depth -= 1;
      if (started && depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  throw new Error(`unbalanced function ${name}`);
}

describe('Draft composer Sandbox opt-in', () => {
  it('keeps the tab bar hidden during a Draft and shows no Sandboxes page or return route', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    const draftBranch = sync.slice(0, sync.indexOf('draftPane.hidden = true;'));
    expect(draftBranch).toContain('mainTabs.hidden = true;');
    expect(draftBranch).toContain('hideSandboxesPane();');
    expect(rendererSource).not.toContain('Return to Draft');
    expect(rendererSource).not.toContain('Draft Session open');
    expect(htmlSource).not.toContain('Return to Draft');
    expect(styleSource).not.toContain('Return to Draft');
  });

  it('renders the accessible checkbox with the agreed title, sub-line and gating copy', () => {
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain("checkbox.type = 'checkbox';");
    expect(renderer).toContain("checkbox.id = 'draft-sandbox-optin';");
    expect(renderer).toContain('DRAFT_SANDBOX_OPT_IN_TITLE');
    expect(renderer).toContain('DRAFT_SANDBOX_OPT_IN_SUB');
    expect(renderer).toContain("checkbox.setAttribute('aria-label', DRAFT_SANDBOX_OPT_IN_TITLE);");
    expect(renderer).toContain('checkbox.disabled = gating.blocked;');
    expect(renderer).toContain("checkbox.setAttribute('aria-description', gating.reasonLine);");
    expect(renderer).toContain("'draft-sandbox-reason'");
    expect(renderer).toContain('sandbox-optin');
    expect(styleSource).toContain('.sandbox-optin');
    expect(styleSource).toContain('.draft-sandbox-reason');
  });

  it('shows inline status, building sub-line and Retry without an inline Terminate', () => {
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain('draftSandboxView');
    expect(renderer).toContain('draft-sandbox-status');
    expect(renderer).toContain("'draft-sandbox-sub'");
    expect(renderer).toContain('sandboxView.buildingLine');
    expect(renderer).toContain('sandboxView.retry');
    expect(renderer).toContain("createButton('Retry', 'btn draft-sandbox-retry')");
    expect(renderer).toContain('window.pocockpit');
    expect(renderer).toContain('.retryDraftSandbox(draftId)');
    expect(renderer).not.toContain('terminateSandbox');
    expect(renderer).not.toContain('Terminate');
  });

  it('wires validated start, retry and drop calls with an explicit Draft identity', () => {
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain(
      'startDraftSandbox({ draftId, directory: draftUi.draft?.directory ?? null })',
    );
    expect(renderer).toContain('dropDraftSandboxFor(draftId)');
    expect(rendererSource).toContain('window.pocockpit.dropDraftSandbox(draftId)');
    expect(rendererSource).toContain('draftId: draftUi.draftId');
    expect(rendererSource).toContain('draftUi.draftId = createDraftId()');
    expect(preloadSource).toContain('parseDraftSandboxStartRequest');
    expect(preloadSource).toContain('parseDraftSandboxRetryRequest');
    expect(preloadSource).toContain('parseDraftSandboxDropRequest');
    expect(preloadSource).toContain('parseDraftSandboxDropResult');
    expect(preloadSource).toContain('return parseDraftSandboxDropResult(payload);');
    expect(preloadSource).toContain('parseSandboxStartResult');
  });

  it('shows Cannot start only for disabled gating and Start failed for non-gating rejections', () => {
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain('const sandboxReasonLine = gating.reasonLine;');
    expect(renderer).toContain('const sandboxFailureLine =');
    expect(renderer).toContain('Start failed: ${draftUi.sandboxError}');
    expect(renderer).toContain(
      "createElement('div', 'draft-sandbox-status failed', sandboxFailureLine)",
    );
    expect(rendererSource).not.toContain('DRAFT_SANDBOX_REASON_PREFIX');
    expect(rendererSource).not.toContain('Sandbox link');
    expect(rendererSource).toContain('retryPending');
    expect(renderer).toContain('? window.pocockpit.retryDraftSandbox(draftId)');
    expect(renderer).toContain(': window.pocockpit.startDraftSandbox({');
  });

  it('preserves checkbox focus across composer rerenders', () => {
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain(
      "const checkboxFocused = document.activeElement?.id === 'draft-sandbox-optin';",
    );
    expect(renderer).toContain("querySelector<HTMLInputElement>('#draft-sandbox-optin')?.focus()");
  });

  it('updates the composer hint from the shared copy', () => {
    const update = functionBody(rendererSource, 'updateDraftSendState');
    expect(update).toContain('draftComposerHint({');
    expect(update).toContain('sending: draftUi.sending');
    expect(update).toContain('optIn: draftUi.draft !== null && draftUi.sandboxOptIn');
  });

  it('drops the pending Sandbox Attachment on discard, replace and Project change without stopping the Sandbox', () => {
    const clear = functionBody(rendererSource, 'clearDraft');
    expect(clear).toContain('dropDraftSandboxFor(draftId)');
    const choose = functionBody(rendererSource, 'chooseProjectForDraft');
    expect(choose).toContain('resetDraftSandboxForProjectChange()');
    const reset = functionBody(rendererSource, 'resetDraftSandboxForProjectChange');
    expect(reset).toContain('draftUi.sandboxOptIn = false;');
    expect(reset).toContain('draftUi.sandboxError = null;');
    expect(reset).toContain('dropDraftSandboxFor(draftId)');
    const renderer = functionBody(rendererSource, 'renderDraftPane');
    expect(renderer).toContain('resetDraftSandboxForProjectChange()');
    expect(rendererSource).not.toContain('stopSandbox');
    expect(rendererSource).not.toContain('terminateSandbox(draftId');
  });
});
