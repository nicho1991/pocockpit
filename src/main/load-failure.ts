import { APP_CONFIG } from '../shared/app-config';

// Chromium reports a cancelled or superseded navigation as an aborted load.
const ERR_ABORTED = -3;

export interface LoadFailureDetails {
  readonly url: string;
  readonly errorCode: number;
  readonly errorDescription: string;
}

export interface LoadFailureEvent {
  readonly errorCode: number;
  readonly isMainFrame: boolean;
}

export interface LoadRejectionDetails {
  readonly url: string;
  readonly message: string;
}

export interface RendererGoneDetails {
  readonly reason: string;
  readonly exitCode: number;
}

export interface RendererGoneEvent {
  readonly reason: string;
  readonly windowDestroyed: boolean;
}

export interface FailureNotice {
  readonly logMessage: string;
  readonly dialogTitle: string;
  readonly dialogMessage: string;
}

export function loadFailureNotice(details: LoadFailureDetails): FailureNotice {
  const summary = `${details.url} (error ${String(details.errorCode)}: ${details.errorDescription})`;
  return {
    logMessage: `[pocockpit] renderer load failed: ${summary}`,
    dialogTitle: APP_CONFIG.appName,
    dialogMessage: `${APP_CONFIG.appName} could not load its interface from ${summary}.`,
  };
}

export function loadRejectionNotice(details: LoadRejectionDetails): FailureNotice {
  const summary = `${details.url} (${details.message})`;
  return {
    logMessage: `[pocockpit] renderer load rejected: ${summary}`,
    dialogTitle: APP_CONFIG.appName,
    dialogMessage: `${APP_CONFIG.appName} could not load its interface from ${summary}.`,
  };
}

export function rendererGoneNotice(details: RendererGoneDetails): FailureNotice {
  const summary = `reason: ${details.reason}, exit code: ${String(details.exitCode)}`;
  return {
    logMessage: `[pocockpit] renderer process gone: ${summary}`,
    dialogTitle: APP_CONFIG.appName,
    dialogMessage: `${APP_CONFIG.appName}'s renderer process stopped (${summary}).`,
  };
}

export function shouldReportLoadFailure(event: LoadFailureEvent): boolean {
  return event.isMainFrame && event.errorCode !== ERR_ABORTED;
}

export function shouldReportRendererGone(event: RendererGoneEvent): boolean {
  return !event.windowDestroyed && event.reason !== 'clean-exit';
}
