import { isUnlinkedSandbox } from './sandbox';
import type { SandboxRow } from './sandbox';

export const SANDBOX_TERMINATE_TIMEOUT_MS = 90_000;
export const SANDBOX_TERMINATE_CONFIRM_LABEL = 'Terminate Sandbox';
export const SANDBOX_TERMINATE_CANCEL_LABEL = 'Cancel';

export function sandboxTerminateArgs(name: string): readonly string[] {
  return ['stop', '--name', name];
}

export interface SandboxTerminateConfirmation {
  readonly title: string;
  readonly detail: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
}

function sessionTitle(row: SandboxRow): string {
  return row.sessionTitle ?? 'Unknown Session';
}

export function sandboxTerminateConfirmation(row: SandboxRow): SandboxTerminateConfirmation {
  const title = `Terminate Sandbox ${row.name}?`;
  const unlinked = isUnlinkedSandbox(row);
  const container = row.hasContainer;
  let detail: string;
  if (unlinked) {
    detail = container
      ? 'Stops the Sandbox container and removes its runtime state. Repo Mount and Outbox are kept. This cannot be undone.'
      : 'Removes the stale Sandbox link. No container exists to stop. This cannot be undone.';
  } else {
    detail = container
      ? `Stops the Sandbox and unlinks it from “${sessionTitle(row)}”. Repo Mount and Outbox are kept. This cannot be undone.`
      : `Removes the Sandbox link from “${sessionTitle(row)}”. No container exists to stop. This cannot be undone.`;
  }
  return {
    title,
    detail,
    confirmLabel: SANDBOX_TERMINATE_CONFIRM_LABEL,
    cancelLabel: SANDBOX_TERMINATE_CANCEL_LABEL,
  };
}
