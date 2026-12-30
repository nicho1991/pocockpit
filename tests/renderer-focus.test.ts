import { describe, expect, it } from 'vitest';

import { resolveRowFocusRestoreClaim, shouldAutoFocusTerminal } from '../src/renderer/focus';

describe('shouldAutoFocusTerminal', () => {
  it('focuses the terminal when no rename focus state blocks it', () => {
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: false,
        rowFocusRestoredSessionId: null,
      }),
    ).toBe(true);
  });

  it('does not steal focus while the rename editor is open', () => {
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: true,
        rowFocusRestoredSessionId: null,
      }),
    ).toBe(false);
  });

  it('does not steal focus after a rename close restored session row focus', () => {
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: false,
        rowFocusRestoredSessionId: 'session-1',
      }),
    ).toBe(false);
  });

  it('does not steal focus while a Project inline editor or delete modal is open', () => {
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: false,
        projectEditorOpen: true,
        rowFocusRestoredSessionId: null,
      }),
    ).toBe(false);
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: false,
        deleteModalOpen: true,
        rowFocusRestoredSessionId: null,
      }),
    ).toBe(false);
    expect(
      shouldAutoFocusTerminal({
        renameEditorOpen: false,
        projectEditorOpen: false,
        deleteModalOpen: false,
        rowFocusRestoredSessionId: null,
      }),
    ).toBe(true);
  });
});

describe('resolveRowFocusRestoreClaim', () => {
  it('leaves an absent claim absent', () => {
    expect(
      resolveRowFocusRestoreClaim(null, { sessionId: 'session-1', isSessionRow: true }),
    ).toBeNull();
  });

  it('keeps the claim while focus stays on the renamed session row', () => {
    expect(
      resolveRowFocusRestoreClaim('session-1', { sessionId: 'session-1', isSessionRow: true }),
    ).toBe('session-1');
  });

  it('drops the claim when focus moves to the terminal or another control', () => {
    expect(
      resolveRowFocusRestoreClaim('session-1', { sessionId: null, isSessionRow: false }),
    ).toBeNull();
  });

  it('drops the claim when focus moves to a different session row', () => {
    expect(
      resolveRowFocusRestoreClaim('session-1', { sessionId: 'session-2', isSessionRow: true }),
    ).toBeNull();
  });
});
