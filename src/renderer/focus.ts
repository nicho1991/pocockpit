export interface TerminalAutoFocusInput {
  readonly renameEditorOpen: boolean;
  readonly projectEditorOpen?: boolean;
  readonly deleteModalOpen?: boolean;
  readonly rowFocusRestoredSessionId: string | null;
}

export function shouldAutoFocusTerminal(input: TerminalAutoFocusInput): boolean {
  return (
    !input.renameEditorOpen &&
    input.projectEditorOpen !== true &&
    input.deleteModalOpen !== true &&
    input.rowFocusRestoredSessionId === null
  );
}

export interface FocusTargetInfo {
  readonly sessionId: string | null;
  readonly isSessionRow: boolean;
}

export function resolveRowFocusRestoreClaim(
  claim: string | null,
  target: FocusTargetInfo,
): string | null {
  if (claim === null) {
    return null;
  }
  if (target.isSessionRow && target.sessionId === claim) {
    return claim;
  }
  return null;
}
