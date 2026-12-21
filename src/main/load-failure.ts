import { APP_CONFIG } from '../shared/app-config';

export interface LoadFailureDetails {
  readonly url: string;
  readonly errorCode: number;
  readonly errorDescription: string;
}

export interface RendererGoneDetails {
  readonly reason: string;
  readonly exitCode: number;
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

export function rendererGoneNotice(details: RendererGoneDetails): FailureNotice {
  const summary = `reason: ${details.reason}, exit code: ${String(details.exitCode)}`;
  return {
    logMessage: `[pocockpit] renderer process gone: ${summary}`,
    dialogTitle: APP_CONFIG.appName,
    dialogMessage: `${APP_CONFIG.appName}'s renderer process stopped (${summary}).`,
  };
}
