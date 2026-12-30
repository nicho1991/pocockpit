import {
  SANDBOX_DRM_MISSING_REASON,
  SANDBOX_HARNESS_UNAVAILABLE_REASON,
  sandboxRuntimeSpaceReason,
} from './sandbox';
import type { SandboxSnapshot } from './sandbox';

export const DRAFT_SANDBOX_OPT_IN_TITLE = 'Start a Sandbox now';
export const DRAFT_SANDBOX_OPT_IN_SUB =
  'Starts a Harness Sandbox immediately and links it when you send.';
export const DRAFT_SANDBOX_NO_SANDBOX_HINT =
  'No Sandbox — you can start one later from a running Session.';
export const DRAFT_SANDBOX_REASON_PREFIX = 'Cannot start a Sandbox: ';

export const DRAFT_SANDBOX_STATES = ['starting', 'live', 'failed'] as const;
export type DraftSandboxState = (typeof DRAFT_SANDBOX_STATES)[number];

export interface DraftSandboxStatus {
  readonly draftId: string;
  readonly workingDirectory: string;
  readonly sandboxName: string;
  readonly state: DraftSandboxState;
  readonly building: boolean;
  readonly error: string | null;
}

export function isDraftSandboxState(value: unknown): value is DraftSandboxState {
  return DRAFT_SANDBOX_STATES.some((state) => state === value);
}

export interface DraftSandboxGating {
  readonly blocked: boolean;
  readonly reason: string | null;
  readonly reasonLine: string | null;
}

export function draftSandboxBlockReason(snapshot: SandboxSnapshot): string | null {
  if (!snapshot.harnessAvailable) {
    return SANDBOX_HARNESS_UNAVAILABLE_REASON;
  }
  if (!snapshot.inventory.available) {
    return snapshot.inventory.reason;
  }
  if (!snapshot.drmAvailable) {
    return snapshot.drmReason ?? SANDBOX_DRM_MISSING_REASON;
  }
  const runtimeSpaceReason = sandboxRuntimeSpaceReason(snapshot.runtimeFreeBytes);
  if (runtimeSpaceReason !== null) {
    return runtimeSpaceReason;
  }
  return null;
}

export function draftSandboxGating(snapshot: SandboxSnapshot): DraftSandboxGating {
  const reason = draftSandboxBlockReason(snapshot);
  return {
    blocked: reason !== null,
    reason,
    reasonLine: reason === null ? null : `${DRAFT_SANDBOX_REASON_PREFIX}${reason}`,
  };
}

export interface DraftSandboxView {
  readonly tone: DraftSandboxState | null;
  readonly statusLine: string | null;
  readonly buildingLine: string | null;
  readonly retry: boolean;
}

const EMPTY_DRAFT_SANDBOX_VIEW: DraftSandboxView = {
  tone: null,
  statusLine: null,
  buildingLine: null,
  retry: false,
};

const DRAFT_SANDBOX_START_FALLBACK_ERROR = 'The Sandbox could not be started.';

export function draftSandboxView(status: DraftSandboxStatus | null): DraftSandboxView {
  if (status === null) {
    return EMPTY_DRAFT_SANDBOX_VIEW;
  }
  if (status.state === 'live') {
    return {
      tone: 'live',
      statusLine: `Sandbox ${status.sandboxName} is Live — links on send.`,
      buildingLine: null,
      retry: false,
    };
  }
  if (status.state === 'failed') {
    return {
      tone: 'failed',
      statusLine: `Start failed: ${status.error ?? DRAFT_SANDBOX_START_FALLBACK_ERROR}`,
      buildingLine: null,
      retry: true,
    };
  }
  return {
    tone: 'starting',
    statusLine: `Starting Sandbox ${status.sandboxName}…`,
    buildingLine: status.building ? 'Building image…' : null,
    retry: false,
  };
}

export function draftSandboxStatusFor(
  snapshot: SandboxSnapshot,
  draftId: string | null,
): DraftSandboxStatus | null {
  if (draftId === null) {
    return null;
  }
  return snapshot.draftSandboxes.find((status) => status.draftId === draftId) ?? null;
}

export const NORMAL_DRAFT_HINT = 'Choose a Working Directory and write a prompt to send.';
export const SENDING_DRAFT_HINT = 'Starting the Session…';

export function draftComposerHint(input: {
  readonly sending: boolean;
  readonly optIn: boolean;
}): string {
  const normal = input.sending ? SENDING_DRAFT_HINT : NORMAL_DRAFT_HINT;
  return input.optIn ? normal : `${normal} ${DRAFT_SANDBOX_NO_SANDBOX_HINT}`;
}
